import fetchWithAuth, { apiErrorMessage } from './fetchWithAuth'
import { xhrUpload } from './xhrUpload'

const API = '/api/containers/'

export async function authorizeTerminal(
  containerId: string,
  password: string,
): Promise<{ ticket?: string; error?: string }> {
  const res = await fetchWithAuth(API + 'terminal/authorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ containerId, password }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) return { error: apiErrorMessage(data, 'Authorization failed.') }
  return { ticket: data.ticket }
}

interface UploadResult {
  success: boolean
  filename?: string
  remotePath?: string
  path?: string
  error?: string
}

async function postMultipart(
  url: string,
  formData: FormData,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<UploadResult> {
  let response
  try {
    response = await xhrUpload(url, formData, { onProgress, signal })
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : 'Upload failed' }
  }
  try {
    const data = JSON.parse(response.text)
    if (response.status >= 200 && response.status < 300) {
      return { success: true, filename: data.filename, remotePath: data.remotePath, path: data.path }
    }
    return { success: false, error: apiErrorMessage(data, 'Upload failed') }
  } catch {
    return { success: false, error: 'Upload failed' }
  }
}

export function uploadFileToContainer(
  containerId: string,
  file: File,
  remotePath: string,
  password: string,
  onProgress?: (percent: number) => void,
): Promise<UploadResult> {
  const formData = new FormData()
  formData.append('file', file)
  formData.append('remotePath', remotePath)
  formData.append('password', password)
  return postMultipart(API + encodeURIComponent(containerId) + '/upload', formData, onProgress)
}

/**
 * Uploads a pasted/dropped image as a terminal attachment. The server picks the destination
 * directory and filename and returns the full path inside the container in `path`.
 */
export function uploadImageToContainer(
  containerId: string,
  image: Blob,
  password: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<UploadResult> {
  const formData = new FormData()
  formData.append('file', image, 'image')
  formData.append('password', password)
  return postMultipart(API + encodeURIComponent(containerId) + '/upload/image', formData, onProgress, signal)
}

/**
 * Uploads any pasted/dropped/picked file as a terminal attachment. The server stores it in the
 * attachments directory under the file's own name (sanitized, plus a unique suffix) and
 * returns the full path inside the container in `path`.
 */
export function uploadAttachmentToContainer(
  containerId: string,
  file: File,
  password: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<UploadResult> {
  const formData = new FormData()
  formData.append('file', file, file.name || 'file')
  formData.append('password', password)
  return postMultipart(API + encodeURIComponent(containerId) + '/upload/attachment', formData, onProgress, signal)
}

export interface TerminalConnection {
  sendInput(data: string): void
  sendResize(cols: number, rows: number): void
  close(): void
}

const CONNECTION_TIMEOUT_MS = 10_000

export function connectTerminal(
  ticket: string,
  onConnected: () => void,
  onOutput: (data: Uint8Array) => void,
  onExit: (code: number, message?: string) => void,
  onError: (message: string) => void,
  onDisconnect: () => void,
): TerminalConnection {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const url = `${protocol}//${location.host}/api/containers/terminal/${encodeURIComponent(ticket)}`

  const ws = new WebSocket(url)
  let closed = false
  let resizeTimer: ReturnType<typeof setTimeout> | null = null

  const connectionTimeout = setTimeout(() => {
    if (!closed && ws.readyState !== WebSocket.OPEN) {
      closed = true
      ws.close()
      onError('Connection timeout.')
    }
  }, CONNECTION_TIMEOUT_MS)

  function clearTimers() {
    clearTimeout(connectionTimeout)
    if (resizeTimer) {
      clearTimeout(resizeTimer)
      resizeTimer = null
    }
  }

  ws.onmessage = (e) => {
    if (closed) return
    try {
      const msg = JSON.parse(e.data)
      switch (msg.type) {
        case 'connected':
          clearTimeout(connectionTimeout)
          onConnected()
          break
        case 'output': {
          const raw = atob(msg.data)
          const bytes = new Uint8Array(raw.length)
          for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
          onOutput(bytes)
          break
        }
        case 'exit':
          onExit(msg.code ?? 0, msg.message)
          break
        case 'error':
          onError(msg.message || 'Unknown error.')
          break
        case 'pong':
          break
      }
    } catch {
      // ignore malformed messages
    }
  }

  ws.onerror = () => {
    if (closed) return
    clearTimers()
    onError('Connection error.')
  }

  ws.onclose = () => {
    if (closed) return
    closed = true
    clearTimers()
    onDisconnect()
  }

  return {
    sendInput(data: string) {
      if (!closed && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }))
      }
    },

    sendResize(cols: number, rows: number) {
      if (resizeTimer) clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => {
        if (!closed && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols, rows }))
        }
      }, 200)
    },

    close() {
      if (closed) return
      closed = true
      clearTimers()
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close()
      }
    },
  }
}

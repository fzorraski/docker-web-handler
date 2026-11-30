import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  getScriptRepositories, listScripts, readScript, createScript, updateScript, deleteScript, moveScript,
  linkScripts, unlinkScripts, isScriptFilename, decodeScript, ScriptApiError,
} from '../services/postRestoreScriptService'

const mockFetch = vi.fn()
global.fetch = mockFetch

function response(data: unknown, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    statusText: 'Status ' + status,
    json: () => Promise.resolve(data),
  } as Response)
}

beforeEach(() => {
  mockFetch.mockReset()
})

describe('isScriptFilename', () => {
  it('accepts what the backend accepts', () => {
    expect(isScriptFilename('01-cleanup.sql')).toBe(true)
    expect(isScriptFilename('create_user.sql')).toBe(true)
  })

  it('requires a lower-case extension, the only one restores discover', () => {
    expect(isScriptFilename('create_user.SQL')).toBe(false)
  })

  it('rejects traversal, separators, other extensions and odd characters', () => {
    for (const name of ['', '../x.sql', 'dir/x.sql', 'x.sh', '.hidden.sql', 'with space.sql', 'x..sql', 'x.sql.tmp']) {
      expect(isScriptFilename(name), name).toBe(false)
    }
  })
})

describe('decodeScript', () => {
  it('decodes UTF-8 and refuses other encodings instead of mangling them', () => {
    const utf8 = new TextEncoder().encode("SET nome = 'ação';")
    expect(decodeScript(utf8.buffer as ArrayBuffer)).toBe("SET nome = 'ação';")

    // "ação" in Windows-1252
    const latin1 = new Uint8Array([0x61, 0xe7, 0xe3, 0x6f])
    expect(decodeScript(latin1.buffer as ArrayBuffer)).toBeNull()
  })
})

describe('postRestoreScriptService', () => {
  it('reports the feature as unavailable instead of throwing', async () => {
    mockFetch.mockReturnValue(response({ code: 'NOT_FOUND', message: 'RBAC is not enabled.' }, 404))
    expect(await getScriptRepositories()).toEqual({ enabled: false, repositories: [] })

    mockFetch.mockRejectedValue(new Error('network'))
    expect(await getScriptRepositories()).toEqual({ enabled: false, repositories: [] })
  })

  it('lists repositories and scripts', async () => {
    mockFetch.mockReturnValue(response({ enabled: true, repositories: ['org/app'] }))
    expect(await getScriptRepositories()).toEqual({ enabled: true, repositories: ['org/app'] })

    const listing = { mandatory: [], optional: [], mandatoryConfigured: true, optionalConfigured: true, sharedWith: [] }
    mockFetch.mockReturnValue(response(listing))
    expect(await listScripts('org/app')).toEqual(listing)
    expect(mockFetch).toHaveBeenLastCalledWith('/api/database/post-restore-scripts?repository=org%2Fapp')
  })

  it('reads a script from the right set', async () => {
    mockFetch.mockReturnValue(response({ filename: 'a.sql', content: 'SELECT 1;' }))
    await readScript('org/app', 'optional', 'a.sql')
    expect(mockFetch).toHaveBeenCalledWith('/api/database/post-restore-scripts/optional/a.sql?repository=org%2Fapp')
  })

  it('creates with the filename in the body', async () => {
    mockFetch.mockReturnValue(response({ filename: 'a.sql' }, 201))
    await createScript('app', 'mandatory', 'a.sql', 'SELECT 1;')
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/database/post-restore-scripts/mandatory?repository=app')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ filename: 'a.sql', content: 'SELECT 1;' })
  })

  it('sends lastModified on update so stale edits can be refused', async () => {
    mockFetch.mockReturnValue(response({ filename: 'a.sql' }))
    await updateScript('app', 'mandatory', 'a.sql', 'SELECT 2;', 123)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/database/post-restore-scripts/mandatory/a.sql?repository=app')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body)).toEqual({ content: 'SELECT 2;', lastModified: 123 })
  })

  it('exposes the backend error code', async () => {
    mockFetch.mockReturnValue(response({ code: 'STALE_EDIT', message: 'changed by someone else' }, 409))
    const error = await updateScript('app', 'mandatory', 'a.sql', 'x', 1).catch(e => e)
    expect(error).toBeInstanceOf(ScriptApiError)
    expect(error.code).toBe('STALE_EDIT')
    expect(error.message).toBe('changed by someone else')
  })

  it('links and unlinks a repository', async () => {
    mockFetch.mockReturnValue(response(undefined, 204))
    await linkScripts('org/app-qa', 'org/app')
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/database/post-restore-scripts/link?repository=org%2Fapp-qa')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body)).toEqual({ source: 'org/app' })

    await unlinkScripts('org/app-qa')
    expect(mockFetch.mock.calls[1][0]).toBe('/api/database/post-restore-scripts/link?repository=org%2Fapp-qa')
    expect(mockFetch.mock.calls[1][1].method).toBe('DELETE')
  })

  it('deletes and moves without expecting a body back', async () => {
    mockFetch.mockReturnValue(response(undefined, 204))
    await expect(deleteScript('app', 'optional', 'a.sql')).resolves.toBeUndefined()
    expect(mockFetch.mock.calls[0][1].method).toBe('DELETE')

    await moveScript('app', 'optional', 'a.sql', { type: 'mandatory', filename: '05-a.sql' })
    const [url, init] = mockFetch.mock.calls[1]
    expect(url).toBe('/api/database/post-restore-scripts/optional/a.sql/move?repository=app')
    expect(JSON.parse(init.body)).toEqual({ type: 'mandatory', filename: '05-a.sql' })
  })
})

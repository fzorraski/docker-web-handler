/**
 * Copy text to clipboard with fallback for non-secure contexts (HTTP).
 * navigator.clipboard.writeText requires HTTPS or localhost;
 * when unavailable, falls back to a temporary textarea + execCommand('copy').
 *
 * Resolves to whether the text reached the clipboard: the fallback can be
 * refused by the browser without throwing.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Clipboard API failed (e.g. non-secure context), try fallback
    }
  }

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.style.position = 'fixed'
  textarea.style.left = '-9999px'
  textarea.style.opacity = '0'
  // Append inside the active dialog/modal to stay within its focus trap
  const container = document.activeElement?.closest('[role="presentation"]') ?? document.body
  const previousFocus = document.activeElement
  container.appendChild(textarea)
  textarea.focus()
  textarea.select()
  try {
    return document.execCommand('copy')
  } finally {
    container.removeChild(textarea)
    if (previousFocus instanceof HTMLElement) previousFocus.focus()
  }
}

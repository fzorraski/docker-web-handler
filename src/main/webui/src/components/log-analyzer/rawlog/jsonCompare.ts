/** Largest message looked into for JSON; beyond it the browser would stall parsing and diffing. */
const MAX_JSON_SIZE = 2_000_000

const KEY = '\u0001'
const INDEX = '\u0002'

/** Marks a number kept as its source text because a double cannot hold it exactly. */
const EXACT = '\u0000#'
/** Digits a double holds for sure; a Java long id has up to 19. */
const SAFE_DIGITS = 15
const NUMBER = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y

/**
 * Rewrites numbers with more digits than a double keeps as marked strings, so parsing does not
 * round them: 1234567890123456789 and ...790 must not compare as equal, nor be shown as ...800.
 */
function keepExactNumbers(json: string): string {
  let out = ''
  let i = 0
  let copied = 0
  while (i < json.length) {
    const c = json[i]
    if (c === '"') {
      i++
      while (i < json.length && json[i] !== '"') i += json[i] === '\\' ? 2 : 1
      i++
    } else if (c === '-' || (c >= '0' && c <= '9')) {
      NUMBER.lastIndex = i
      const token = NUMBER.exec(json)?.[0]
      if (!token) { i++; continue }
      if (token.replace(/[eE].*$/, '').replace(/\D/g, '').length > SAFE_DIGITS) {
        out += json.substring(copied, i) + JSON.stringify(EXACT + token)
        copied = i + token.length
      }
      i += token.length
    } else {
      i++
    }
  }
  return copied === 0 ? json : out + json.substring(copied)
}

/** A scalar as JSON text; a number kept exact goes back to its own digits. */
function scalarText(v: JsonValue): string {
  return typeof v === 'string' && v.startsWith(EXACT) ? v.substring(EXACT.length) : JSON.stringify(v)
}

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export interface EmbeddedJson {
  /** Text of the message before the JSON ("Request ="). */
  before: string
  value: JsonValue
  after: string
}

/** Finds the object or array a log message carries after some text. */
export function extractEmbeddedJson(message: string): EmbeddedJson | null {
  if (message.length > MAX_JSON_SIZE) return null
  const starts = [message.indexOf('{'), message.indexOf('[')].filter(i => i >= 0).sort((a, b) => a - b)
  for (const start of starts) {
    const end = message.lastIndexOf(message[start] === '{' ? '}' : ']')
    if (end <= start) continue
    try {
      const value = JSON.parse(keepExactNumbers(message.substring(start, end + 1))) as JsonValue
      return { before: message.substring(0, start).trimEnd(), value, after: message.substring(end + 1).trim() }
    } catch { /* not JSON from this bracket — try the next one */ }
  }
  return null
}

function isObject(v: JsonValue): v is { [key: string]: JsonValue } {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

/**
 * Paths where two JSON values differ. Key order does not matter, array order does. A key or an
 * item that exists on one side only is reported once, at its own path, not for everything inside it.
 */
export function diffJson(a: JsonValue, b: JsonValue, path = '', out: string[] = []): string[] {
  if (Array.isArray(a) && Array.isArray(b)) {
    const length = Math.max(a.length, b.length)
    for (let i = 0; i < length; i++) {
      const child = `${path}${INDEX}${i}`
      if (i >= a.length || i >= b.length) out.push(child)
      else diffJson(a[i], b[i], child, out)
    }
  } else if (isObject(a) && isObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const key of keys) {
      const child = `${path}${KEY}${key}`
      if (!(key in a) || !(key in b)) out.push(child)
      else diffJson(a[key], b[key], child, out)
    }
  } else if (a !== b) {
    out.push(path)
  }
  return out
}

/** "logsList[0].userId" for a path produced by diffJson; "(root)" for the value itself. */
export function displayPath(path: string): string {
  if (path === '') return '(root)'
  let text = ''
  for (const part of path.split(/(?=[\u0001\u0002])/)) {
    text += part[0] === INDEX ? `[${part.substring(1)}]` : `${text ? '.' : ''}${part.substring(1)}`
  }
  return text
}

export interface JsonLine {
  text: string
  /** The line belongs to a value that differs from the one it is compared with. */
  changed: boolean
}

/** Pretty-prints a value one line per entry, flagging the lines under any of the given paths. */
export function renderJsonLines(value: JsonValue, changedPaths: ReadonlySet<string>): JsonLine[] {
  const lines: JsonLine[] = []
  const walk = (v: JsonValue, path: string, indent: string, label: string, comma: string, inherited: boolean) => {
    const changed = inherited || changedPaths.has(path)
    const isArray = Array.isArray(v)
    if (isArray || isObject(v)) {
      const entries: [string, JsonValue, string][] = isArray
        ? v.map((item, i) => ['', item, `${path}${INDEX}${i}`])
        : Object.entries(v).map(([k, item]) => [`${JSON.stringify(k)}: `, item, `${path}${KEY}${k}`])
      const [open, close] = isArray ? ['[', ']'] : ['{', '}']
      if (entries.length === 0) {
        lines.push({ text: `${indent}${label}${open}${close}${comma}`, changed })
        return
      }
      lines.push({ text: `${indent}${label}${open}`, changed })
      entries.forEach(([childLabel, item, childPath], i) =>
        walk(item, childPath, indent + '  ', childLabel, i < entries.length - 1 ? ',' : '', changed))
      lines.push({ text: `${indent}${close}${comma}`, changed })
    } else {
      lines.push({ text: `${indent}${label}${scalarText(v)}${comma}`, changed })
    }
  }
  walk(value, '', '', '', '', false)
  return lines
}

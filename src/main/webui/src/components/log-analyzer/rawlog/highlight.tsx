import type { ReactNode } from 'react'

export interface Highlighter {
  re: RegExp
  color: string
}

const MAX_RANGES_PER_LINE = 200

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Builds the expression used to paint occurrences of a search term. The server does the real
 * matching with Java's regex engine; a pattern JavaScript cannot compile simply is not painted.
 */
export function buildHighlightRegex(term: string, options: { regex?: boolean; caseSensitive?: boolean } = {}): RegExp | null {
  if (!term) return null
  try {
    return new RegExp(options.regex ? term : escapeRegExp(term), options.caseSensitive ? 'g' : 'gi')
  } catch {
    return null
  }
}

interface Range { start: number; end: number; color: string }

/** Occurrences of every highlighter, earlier highlighters winning where two overlap. */
export function findHighlightRanges(text: string, highlighters: Highlighter[]): Range[] {
  const ranges: Range[] = []
  for (const { re, color } of highlighters) {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    let found = 0
    while ((m = re.exec(text)) !== null && found < MAX_RANGES_PER_LINE) {
      if (m[0].length === 0) { re.lastIndex++; continue }
      const start = m.index
      const end = start + m[0].length
      if (!ranges.some(r => start < r.end && end > r.start)) ranges.push({ start, end, color })
      found++
    }
  }
  return ranges.sort((a, b) => a.start - b.start)
}

export function HighlightedText({ text, highlighters }: { text: string; highlighters: Highlighter[] }) {
  if (highlighters.length === 0 || !text) return <>{text}</>
  const ranges = findHighlightRanges(text, highlighters)
  if (ranges.length === 0) return <>{text}</>
  const parts: ReactNode[] = []
  let cursor = 0
  for (const r of ranges) {
    if (r.start > cursor) parts.push(text.substring(cursor, r.start))
    parts.push(
      <mark key={r.start} style={{ backgroundColor: r.color, color: 'inherit', borderRadius: 2, padding: '0 1px' }}>
        {text.substring(r.start, r.end)}
      </mark>,
    )
    cursor = r.end
  }
  if (cursor < text.length) parts.push(text.substring(cursor))
  return <>{parts}</>
}

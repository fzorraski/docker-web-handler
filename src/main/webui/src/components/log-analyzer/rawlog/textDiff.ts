export interface TextSegment {
  text: string
  /** Not present, at this place, in the text it is compared with. */
  changed: boolean
}

export interface TextDiff {
  a: TextSegment[]
  b: TextSegment[]
  /** Stretches that differ, counted on the side that has more of them. */
  differences: number
}

/** Beyond this many token pairs the comparison would stall the browser. */
const MAX_CELLS = 4_000_000

function tokenize(text: string, byLine: boolean): string[] {
  if (byLine) return text.split(/(?<=\n)/)
  return text.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? []
}

function toSegments(tokens: string[], changed: boolean[]): TextSegment[] {
  const segments: TextSegment[] = []
  tokens.forEach((token, i) => {
    const last = segments[segments.length - 1]
    if (last && last.changed === changed[i]) last.text += token
    else segments.push({ text: token, changed: changed[i] })
  })
  return segments
}

/**
 * Compares two texts: line by line when either has several lines, word by word otherwise.
 * Whatever is not part of their longest common sequence is flagged on its own side.
 */
export function diffText(a: string, b: string): TextDiff {
  const byLine = a.includes('\n') || b.includes('\n')
  const ta = tokenize(a, byLine)
  const tb = tokenize(b, byLine)
  const ca = new Array<boolean>(ta.length).fill(true)
  const cb = new Array<boolean>(tb.length).fill(true)

  if (a === b) {
    ca.fill(false)
    cb.fill(false)
  } else if (ta.length * tb.length <= MAX_CELLS) {
    const width = tb.length + 1
    const lcs = new Uint32Array((ta.length + 1) * width)
    for (let i = ta.length - 1; i >= 0; i--) {
      for (let j = tb.length - 1; j >= 0; j--) {
        lcs[i * width + j] = ta[i] === tb[j]
          ? lcs[(i + 1) * width + j + 1] + 1
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < ta.length && j < tb.length) {
      if (ta[i] === tb[j]) { ca[i++] = false; cb[j++] = false }
      else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) i++
      else j++
    }
  }

  const sa = toSegments(ta, ca)
  const sb = toSegments(tb, cb)
  const count = (segments: TextSegment[]) => segments.filter(s => s.changed).length
  return { a: sa, b: sb, differences: Math.max(count(sa), count(sb)) }
}

import type { LogLine } from '../../../services/logAnalyzerService'

/** Fewer continuation lines than this are not worth a fold. */
export const MIN_FOLD_SIZE = 2

export interface FoldInfo {
  /** Continuation lines that belong to this line. */
  count: number
  expanded: boolean
}

export interface FoldedRows {
  /** Lines to draw, in order. */
  rows: LogLine[]
  /** By position of the line that owns a fold. */
  folds: Map<number, FoldInfo>
  /** Position of a continuation line → position of its owner. */
  owners: Map<number, number>
}

/** A line the log pattern did not recognise: a stack trace frame or the rest of a multi-line message. */
export function isContinuation(line: LogLine): boolean {
  return line.level == null && line.timestamp == null
}

/**
 * Groups continuation lines under the parsed line right before them in the log and leaves out the
 * ones whose owner is collapsed. Only lines that follow their owner without a gap are grouped: a
 * stack trace line a search found on its own, whose owner the filters dropped, is a result in
 * itself and must not hide under whatever line happens to precede it in the list.
 */
export function foldLines(lines: LogLine[], enabled: boolean, expanded: ReadonlySet<number>): FoldedRows {
  const folds = new Map<number, FoldInfo>()
  const owners = new Map<number, number>()
  if (!enabled) return { rows: lines, folds, owners }

  const rows: LogLine[] = []
  let i = 0
  while (i < lines.length) {
    const head = lines[i]
    rows.push(head)
    i++
    if (isContinuation(head)) continue
    const start = i
    while (i < lines.length && isContinuation(lines[i]) && lines[i].position === lines[i - 1].position + 1) i++
    const count = i - start
    if (count < MIN_FOLD_SIZE) {
      for (let j = start; j < i; j++) rows.push(lines[j])
      continue
    }
    const isExpanded = expanded.has(head.position)
    folds.set(head.position, { count, expanded: isExpanded })
    for (let j = start; j < i; j++) {
      owners.set(lines[j].position, head.position)
      if (isExpanded) rows.push(lines[j])
    }
  }
  return { rows, folds, owners }
}

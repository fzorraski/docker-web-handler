import { describe, it, expect, beforeEach, vi } from 'vitest'
import { buildHighlightRegex, findHighlightRanges } from '../components/log-analyzer/rawlog/highlight'
import { formatLineTime, shortLogger, lineBackground } from '../components/log-analyzer/rawlog/LogRow'
import { formatEmbeddedJson, splitWindow } from '../components/log-analyzer/rawlog/LineDetailPanel'
import { diffJson, displayPath, extractEmbeddedJson, renderJsonLines, type JsonValue } from '../components/log-analyzer/rawlog/jsonCompare'
import { comparePanes } from '../components/log-analyzer/rawlog/LineDetailPanel'
import { foldLines } from '../components/log-analyzer/rawlog/folding'
import type { LogLine } from '../services/logAnalyzerService'
import { computeDeltas, formatDelta, formatLineForCopy } from '../components/log-analyzer/rawlog/lineFormat'
import { diffText } from '../components/log-analyzer/rawlog/textDiff'
import {
  buildLineLink, deleteSavedFilter, hasFilterValues, loadBookmarks, loadSavedFilters, parseLineLink,
  sanitizeFilterValues, saveBookmarks, saveFilter,
} from '../components/log-analyzer/rawlog/savedFilters'
import { DEFAULT_VIEW_PREFS, loadViewPrefs, saveViewPrefs } from '../components/log-analyzer/rawlog/viewPrefs'

describe('buildHighlightRegex', () => {
  it('treats plain text literally and ignores case by default', () => {
    const re = buildHighlightRegex('a.b')!
    expect(findHighlightRanges('xA.Bx aXb', [{ re, color: 'c' }])).toEqual([{ start: 1, end: 4, color: 'c' }])
  })

  it('honours case sensitivity', () => {
    const re = buildHighlightRegex('Job', { caseSensitive: true })!
    expect(findHighlightRanges('job Job', [{ re, color: 'c' }])).toEqual([{ start: 4, end: 7, color: 'c' }])
  })

  it('compiles regular expressions', () => {
    const re = buildHighlightRegex('\\d+', { regex: true })!
    expect(findHighlightRanges('a 12 b 345', [{ re, color: 'c' }]).map(r => [r.start, r.end])).toEqual([[2, 4], [7, 10]])
  })

  it('returns null for an empty term or a pattern JavaScript rejects', () => {
    expect(buildHighlightRegex('')).toBeNull()
    expect(buildHighlightRegex('(unclosed', { regex: true })).toBeNull()
  })
})

describe('findHighlightRanges', () => {
  it('does not loop on patterns that match the empty string', () => {
    const re = buildHighlightRegex('x*', { regex: true })!
    expect(findHighlightRanges('axxb', [{ re, color: 'c' }])).toEqual([{ start: 1, end: 3, color: 'c' }])
  })

  it('lets the first highlighter win where two overlap', () => {
    const search = buildHighlightRegex('order ending')!
    const word = buildHighlightRegex('ending')!
    const ranges = findHighlightRanges('Customer Order Ending, ending', [{ re: search, color: 's' }, { re: word, color: 'w' }])
    expect(ranges).toEqual([{ start: 9, end: 21, color: 's' }, { start: 23, end: 29, color: 'w' }])
  })
})

describe('row helpers', () => {
  it('formats the time of day and pads the fraction', () => {
    expect(formatLineTime('2026-03-30T10:00:00.49')).toBe('10:00:00.490')
    expect(formatLineTime('2026-03-30 10:00:00,123')).toBe('10:00:00,123')
    expect(formatLineTime(null)).toBe('')
  })

  it('shortens dotted logger names', () => {
    expect(shortLogger('com.example.OrderService')).toBe('OrderService')
    expect(shortLogger('stdout')).toBe('stdout')
    expect(shortLogger(null)).toBe('')
  })

  it('picks the strongest background for a line', () => {
    const state = { highlightLine: 5, flashLine: 5, selectedLine: 5, markedLines: new Set([5, 6]), highlightRange: null }
    expect(lineBackground(5, state, true)).toContain('255, 109, 0')
    expect(lineBackground(6, state, true)).toContain('0, 188, 212')
    expect(lineBackground(7, state, true)).toBeUndefined()
  })
})

describe('formatEmbeddedJson', () => {
  it('formats JSON that follows some text', () => {
    expect(formatEmbeddedJson('Environment Status Request = {"cpuUsage":1,"jobsState":"OK"}'))
      .toBe('Environment Status Request =\n{\n  "cpuUsage": 1,\n  "jobsState": "OK"\n}')
  })

  it('skips brackets that are not JSON and still finds the object after them', () => {
    expect(formatEmbeddedJson('Job [Start Order.Jobs_WMS] sent {"a":1}')).toBe('Job [Start Order.Jobs_WMS] sent\n{\n  "a": 1\n}')
  })

  it('returns null when nothing parses', () => {
    expect(formatEmbeddedJson('Job [Start Order.Jobs_WMS] executou em 16/12/2026')).toBeNull()
    expect(formatEmbeddedJson('plain text')).toBeNull()
  })
})

describe('view preferences', () => {
  // a plain in-memory store: the runtime's own localStorage global is not a full Storage here
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
      removeItem: (k: string) => { store.delete(k) },
    })
  })

  it('falls back to the defaults', () => {
    expect(loadViewPrefs()).toEqual(DEFAULT_VIEW_PREFS)
    localStorage.setItem('logAnalyzer.rawLog.view', 'not json')
    expect(loadViewPrefs()).toEqual(DEFAULT_VIEW_PREFS)
  })

  it('round-trips a saved choice and ignores unknown values', () => {
    saveViewPrefs({ wrap: true, fold: false, detailHeight: 400, detailSplit: true, columns: { time: false, delta: true, level: true, thread: true, logger: false, file: false } })
    expect(loadViewPrefs()).toEqual({ wrap: true, fold: false, detailHeight: 400, detailSplit: true, columns: { time: false, delta: true, level: true, thread: true, logger: false, file: false } })
    localStorage.setItem('logAnalyzer.rawLog.view', JSON.stringify({ wrap: 'yes', columns: { time: 1, thread: true } }))
    expect(loadViewPrefs()).toEqual({ wrap: false, fold: true, detailHeight: 260, detailSplit: false, columns: { ...DEFAULT_VIEW_PREFS.columns, thread: true } })
  })
})

describe('foldLines', () => {
  const mk = (lineNumber: number, parsed: boolean): LogLine => ({
    lineNumber, position: lineNumber, level: parsed ? 'INFO' : null, timestamp: parsed ? '2026-12-16T00:00:00' : null,
    logger: null, thread: null, message: `m${lineNumber}`, sourceFile: 'f', messageTruncated: false, messageSize: 2,
  })
  // 1 and 2 are leftovers of a trace from the page before; 3 owns 4-6; 7 owns only 8
  const lines = [mk(1, false), mk(2, false), mk(3, true), mk(4, false), mk(5, false), mk(6, false), mk(7, true), mk(8, false), mk(9, true)]
  const numbers = (rows: LogLine[]) => rows.map(l => l.lineNumber)

  it('returns the lines untouched when folding is off', () => {
    const result = foldLines(lines, false, new Set())
    expect(result.rows).toBe(lines)
    expect(result.folds.size).toBe(0)
  })

  it('hides the lines of a collapsed fold and keeps short or ownerless runs', () => {
    const result = foldLines(lines, true, new Set())
    expect(numbers(result.rows)).toEqual([1, 2, 3, 7, 8, 9])
    expect(result.folds.get(3)).toEqual({ count: 3, expanded: false })
    expect(result.folds.has(7)).toBe(false)
    expect(result.owners.get(5)).toBe(3)
  })

  it('shows the lines of an expanded fold', () => {
    const result = foldLines(lines, true, new Set([3]))
    expect(numbers(result.rows)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(result.folds.get(3)).toEqual({ count: 3, expanded: true })
  })
})

describe('splitWindow', () => {
  it('shows every tab while they fit', () => {
    expect(splitWindow([1, 2, 3], 0)).toEqual([1, 2, 3])
  })

  it('keeps three neighbours around the active tab', () => {
    const tabs = [1, 2, 3, 4, 5]
    expect(splitWindow(tabs, 0)).toEqual([1, 2, 3])
    expect(splitWindow(tabs, 2)).toEqual([2, 3, 4])
    expect(splitWindow(tabs, 4)).toEqual([3, 4, 5])
  })
})

describe('JSON comparison', () => {
  const a = { logsList: [{ deviceName: 'ARM-066', userId: 4896, tags: [] }], ok: true }

  it('extracts the JSON and the text around it', () => {
    expect(extractEmbeddedJson('Job [x] Request = {"a":1} done')).toEqual({ before: 'Job [x] Request =', value: { a: 1 }, after: 'done' })
    expect(extractEmbeddedJson('no json here')).toBeNull()
  })

  it('finds no difference when only the key order changes', () => {
    expect(diffJson({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })).toEqual([])
  })

  it('reports changed values, missing keys and extra array items by path', () => {
    const b: JsonValue = { logsList: [{ deviceName: 'ARM-066', userId: 6215, tags: [] }, { deviceName: 'x' }], extra: null }
    expect(diffJson(a, b).map(displayPath).sort()).toEqual(['extra', 'logsList[0].userId', 'logsList[1]', 'ok'])
  })

  it('treats a type change and array order as differences', () => {
    expect(diffJson({ a: [1, 2] }, { a: [2, 1] }).map(displayPath)).toEqual(['a[0]', 'a[1]'])
    expect(diffJson({ a: 1 }, { a: '1' }).map(displayPath)).toEqual(['a'])
    expect(diffJson(1, 2).map(displayPath)).toEqual(['(root)'])
  })

  it('flags the lines of a changed value and everything inside a changed branch', () => {
    const b = { logsList: [{ deviceName: 'ARM-066', userId: 1, tags: [] }], ok: true }
    const lines = renderJsonLines(a, new Set(diffJson(a, b)))
    expect(lines.map(l => l.text).join('\n')).toBe(JSON.stringify(a, null, 2))
    expect(lines.filter(l => l.changed).map(l => l.text.trim())).toEqual(['"userId": 4896,'])

    const whole = renderJsonLines({ x: { y: 1 } }, new Set(diffJson({ x: { y: 1 } }, {})))
    expect(whole.filter(l => l.changed).length).toBe(3)
  })

  it('compares every pane with the reference and marks the reference where any differs', () => {
    const mk = (lineNumber: number, message: string) => ({ lineNumber, position: lineNumber, message } as LogLine)
    const result = comparePanes([mk(1, 'r = {"a":1,"b":2}'), mk(2, 'r = {"b":2,"a":1}'), mk(3, 'r = {"a":9,"b":2}'), mk(4, 'plain')], 1)
    expect(result.get(2)!.status).toBe('same')
    expect(result.get(3)).toMatchObject({ status: 'different', paths: ['a'], referenceLine: 1 })
    // no JSON on that side: the messages are compared as text instead
    expect(result.get(4)).toMatchObject({ status: 'different', mode: 'text', lines: null })
    expect(result.get(1)!.status).toBe('reference')
    expect(result.get(1)!.lines!.filter(l => l.changed).map(l => l.text.trim())).toEqual(['"a": 1,'])
  })

  it('does not let an unrelated pane paint the whole reference as different', () => {
    const mk = (lineNumber: number, message: string) => ({ lineNumber, position: lineNumber, message } as LogLine)
    const result = comparePanes([mk(1, 'm {"a":1,"b":2}'), mk(2, 'm {"a":1,"b":3}'), mk(3, 'r = [{"i":1}]')], 1)
    expect(result.get(3)).toMatchObject({ status: 'different', unrelated: true })
    expect(result.get(2)).toMatchObject({ status: 'different', unrelated: false, paths: ['b'] })
    expect(result.get(1)!.lines!.filter(l => l.changed).map(l => l.text.trim())).toEqual(['"b": 2'])
  })
})

describe('time between lines', () => {
  const at = (lineNumber: number, timestamp: string | null) => ({ lineNumber, position: lineNumber, timestamp } as LogLine)

  it('measures each timestamped line against the one before, skipping lines without time', () => {
    const deltas = computeDeltas([at(1, '2026-01-01T10:00:00.000'), at(2, null), at(3, '2026-01-01T10:00:02.500'), at(4, '2026-01-01 10:01:02,500')])
    expect(deltas.has(1)).toBe(false)
    expect(deltas.has(2)).toBe(false)
    expect(deltas.get(3)).toBe(2500)
    expect(deltas.get(4)).toBe(60_000)
  })

  it('formats gaps compactly', () => {
    expect(formatDelta(0)).toBe('+0ms')
    expect(formatDelta(123)).toBe('+123ms')
    expect(formatDelta(2300)).toBe('+2.3s')
    expect(formatDelta(45_000)).toBe('+45s')
    expect(formatDelta(65_000)).toBe('+1m05s')
    expect(formatDelta(7_380_000)).toBe('+2h03m')
    expect(formatDelta(-1500)).toBe('-1.5s')
  })

  it('copies a line with the columns on screen', () => {
    const l = { lineNumber: 1, timestamp: '2026-01-01T10:00:00.5', level: 'WARN', thread: 't1', logger: 'a.B', sourceFile: 'f.log', message: 'hello' } as LogLine
    expect(formatLineForCopy(l, { time: true, delta: true, level: true, thread: true, logger: false, file: false })).toBe('2026-01-01 10:00:00.5 WARN [t1] hello')
    expect(formatLineForCopy(l, { time: false, delta: false, level: false, thread: false, logger: true, file: true })).toBe('a.B (f.log) hello')
  })
})

describe('diffText', () => {
  const changed = (segments: { text: string; changed: boolean }[]) => segments.filter(s => s.changed).map(s => s.text)

  it('finds nothing in equal texts', () => {
    const d = diffText('same text', 'same text')
    expect(d.differences).toBe(0)
    expect(changed(d.a)).toEqual([])
  })

  it('flags the words that differ on each side', () => {
    const d = diffText('order 10 saved by ana', 'order 11 saved by bob today')
    expect(changed(d.a)).toEqual(['10', 'ana'])
    expect(changed(d.b)).toEqual(['11', 'bob today'])
    expect(d.differences).toBe(2)
    expect(d.a.map(s => s.text).join('')).toBe('order 10 saved by ana')
  })

  it('compares line by line when the text has several lines', () => {
    const d = diffText('a\nb\nc', 'a\nx\nc')
    expect(changed(d.a)).toEqual(['b\n'])
    expect(changed(d.b)).toEqual(['x\n'])
  })
})

describe('saved filters, bookmarks and links', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
      removeItem: (k: string) => { store.delete(k) },
    })
  })

  const values = { search: 'timeout', searchMode: 'filter' as const, regex: true, caseSensitive: false, exclude: 'health', levels: ['ERROR'], thread: 'http-1', sourceFile: '' }

  it('saves, replaces by name and deletes filters', () => {
    saveFilter('errors', values)
    saveFilter('other', { ...values, search: 'x' })
    expect(saveFilter(' errors ', { ...values, search: 'changed' }).map(f => f.name)).toEqual(['errors', 'other'])
    expect(loadSavedFilters()[0].search).toBe('changed')
    expect(deleteSavedFilter('errors').map(f => f.name)).toEqual(['other'])
    expect(saveFilter('   ', values).length).toBe(1)
  })

  it('ignores stored data that is not a filter list', () => {
    localStorage.setItem('logAnalyzer.rawLog.savedFilters', '{"oops":1}')
    expect(loadSavedFilters()).toEqual([])
    localStorage.setItem('logAnalyzer.rawLog.savedFilters', 'not json')
    expect(loadSavedFilters()).toEqual([])
  })

  it('cleans values of the wrong kind', () => {
    expect(sanitizeFilterValues({ search: 5, levels: ['ERROR', 'drop table', 7], regex: 'yes', searchMode: 'find' }))
      .toEqual({ search: '', searchMode: 'find', regex: false, caseSensitive: false, exclude: '', levels: ['ERROR'], thread: '', sourceFile: '' })
    expect(hasFilterValues(sanitizeFilterValues(null))).toBe(false)
  })

  it('keeps bookmarks per analysis', () => {
    saveBookmarks('a1', new Set([5, 9]))
    saveBookmarks('a2', new Set([1]))
    expect(Array.from(loadBookmarks('a1'))).toEqual([5, 9])
    saveBookmarks('a1', new Set())
    expect(loadBookmarks('a1').size).toBe(0)
    expect(Array.from(loadBookmarks('a2'))).toEqual([1])
  })

  it('round-trips a link to a line with its filters', () => {
    const url = buildLineLink('http://host/logs', 'abc', 120, values)
    const parsed = parseLineLink(url.substring(url.indexOf('?')))
    expect(parsed).toEqual({ analysisId: 'abc', line: 120, file: null, filters: values })
    const withFile = buildLineLink('http://host/logs', 'abc', 120, values, 'b.log')
    expect(parseLineLink(withFile.substring(withFile.indexOf('?')))).toMatchObject({ line: 120, file: 'b.log' })
    expect(buildLineLink('http://host/logs', 'abc', 7, sanitizeFilterValues(null))).toBe('http://host/logs?analysis=abc&line=7')
  })

  it('reads links defensively', () => {
    expect(parseLineLink('')).toBeNull()
    expect(parseLineLink('?line=5')).toBeNull()
    expect(parseLineLink('?analysis=abc&line=-3&f=%7Bbroken')).toEqual({ analysisId: 'abc', line: null, file: null, filters: null })
  })
})

describe('comparePanes with text', () => {
  const pane = (lineNumber: number, message: string) => ({ lineNumber, position: lineNumber, message } as LogLine)

  it('compares as text when a side has no JSON', () => {
    const result = comparePanes([pane(1, 'user ana logged in'), pane(2, 'user bob logged in')], 1)
    expect(result.get(2)).toMatchObject({ status: 'different', mode: 'text', differences: 1 })
    expect(result.get(1)).toMatchObject({ status: 'reference', mode: 'text' })
    expect(result.get(1)!.segments!.filter(s => s.changed).map(s => s.text)).toEqual(['ana'])
  })

  it('uses the full message handed in for a truncated line', () => {
    const result = comparePanes([pane(1, 'A {"id":1}'), pane(2, 'B {"i')], 1, l => (l.lineNumber === 2 ? 'B {"id":1}' : l.message ?? ''))
    expect(result.get(2)).toMatchObject({ status: 'same', mode: 'json' })
  })
})

describe('lines identified by position', () => {
  const mk = (position: number, lineNumber: number, parsed: boolean, sourceFile = 'f'): LogLine => ({
    lineNumber, position, level: parsed ? 'INFO' : null, timestamp: parsed ? '2026-12-16T00:00:00' : null,
    logger: null, thread: null, message: `m${position}`, sourceFile, messageTruncated: false, messageSize: 2,
  })

  it('folds each line of two files apart even when their numbers are the same', () => {
    // a.log:100 with two trace lines, then b.log:100 with two trace lines, interleaved by time
    const lines = [mk(0, 100, true, 'a'), mk(1, 101, false, 'a'), mk(2, 102, false, 'a'), mk(3, 100, true, 'b'), mk(4, 101, false, 'b'), mk(5, 102, false, 'b')]
    const collapsed = foldLines(lines, true, new Set())
    expect(collapsed.rows.map(l => l.position)).toEqual([0, 3])
    const oneOpen = foldLines(lines, true, new Set([3]))
    expect(oneOpen.rows.map(l => l.position)).toEqual([0, 3, 4, 5])
    expect(oneOpen.folds.get(0)).toEqual({ count: 2, expanded: false })
  })

  it('does not fold trace lines that a search found away from their own line', () => {
    // parsed line at position 9 matched; so did trace lines 500-502, whose owner (499) did not
    const lines = [mk(9, 10, true), mk(500, 501, false), mk(501, 502, false), mk(502, 503, false)]
    const result = foldLines(lines, true, new Set())
    expect(result.rows.length).toBe(4)
    expect(result.folds.size).toBe(0)
  })

  it('still folds a trace that follows its line without a gap', () => {
    const lines = [mk(9, 10, true), mk(10, 11, false), mk(11, 12, false), mk(500, 501, false), mk(501, 502, false)]
    const result = foldLines(lines, true, new Set())
    expect(result.rows.map(l => l.position)).toEqual([9, 500, 501])
    expect(result.folds.get(9)).toEqual({ count: 2, expanded: false })
  })

  it('measures time gaps per position', () => {
    const a = { ...mk(0, 100, true, 'a'), timestamp: '2026-01-01T10:00:00' }
    const b = { ...mk(1, 100, true, 'b'), timestamp: '2026-01-01T10:00:03' }
    const deltas = computeDeltas([a, b])
    expect(deltas.get(1)).toBe(3000)
    expect(deltas.has(0)).toBe(false)
  })

  it('paints the bookmarked or selected line only, not its namesake in another file', () => {
    const state = { highlightLine: null, flashLine: null, selectedLine: 7, markedLines: new Set([3]), highlightRange: null }
    expect(lineBackground(100, state, true, 3)).toBeDefined()
    expect(lineBackground(100, state, true, 7)).toBeDefined()
    expect(lineBackground(100, state, true, 4)).toBeUndefined()
  })
})

describe('numbers too large for a double', () => {
  it('tells apart ids that differ only in their last digits', () => {
    const a = extractEmbeddedJson('req {"orderId":1234567890123456789,"n":1}')!
    const b = extractEmbeddedJson('req {"orderId":1234567890123456790,"n":1}')!
    expect(diffJson(a.value, b.value).map(displayPath)).toEqual(['orderId'])
    expect(diffJson(a.value, extractEmbeddedJson('x {"n":1,"orderId":1234567890123456789}')!.value)).toEqual([])
  })

  it('shows the digits that are in the log', () => {
    const json = extractEmbeddedJson('{"orderId":1234567890123456789,"list":[-9007199254740993],"text":"id 1234567890123456789"}')!
    const text = renderJsonLines(json.value, new Set()).map(l => l.text).join('\n')
    expect(text).toContain('"orderId": 1234567890123456789,')
    expect(text).toContain('-9007199254740993')
    expect(text).toContain('"text": "id 1234567890123456789"')
    expect(formatEmbeddedJson('A {"id":1234567890123456789}')).toBe('A\n{\n  "id": 1234567890123456789\n}')
  })

  it('leaves ordinary numbers as numbers', () => {
    const json = extractEmbeddedJson('{"a":1,"b":2.50,"c":1e3,"d":"\\"9999999999999999999"}')!
    expect(json.value).toEqual({ a: 1, b: 2.5, c: 1000, d: '"9999999999999999999' })
  })
})

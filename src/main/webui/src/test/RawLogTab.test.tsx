import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { ThemeProvider, createTheme } from '@mui/material'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))

const { mockGetLines, mockGetThreads, mockFindLineMatches, mockResolveLinePage, mockGetLineDensity, mockFindLineRequest, mockExportLines, mockDownloadLineContent, mockCopy } = vi.hoisted(() => ({
  mockFindLineRequest: vi.fn(),
  mockExportLines: vi.fn(),
  mockDownloadLineContent: vi.fn(),
  mockCopy: vi.fn(),
  mockGetLineDensity: vi.fn(),
  mockGetLines: vi.fn(),
  mockGetThreads: vi.fn(),
  mockFindLineMatches: vi.fn(),
  mockResolveLinePage: vi.fn(),
}))

vi.mock('../services/logAnalyzerService', () => ({
  getLines: mockGetLines,
  getThreads: mockGetThreads,
  findLineMatches: mockFindLineMatches,
  resolveLinePage: mockResolveLinePage,
  getLineDensity: mockGetLineDensity,
  resolveLineAtTime: vi.fn(),
  downloadLineContent: mockDownloadLineContent,
  findLineRequest: mockFindLineRequest,
  exportLines: mockExportLines,
}))

import { RawLogTab } from '../components/log-analyzer/RawLogTab'

const theme = createTheme({ palette: { mode: 'dark' } })

function line(lineNumber: number, level: string | null, message: string, extra: Record<string, unknown> = {}) {
  return {
    lineNumber, position: lineNumber, level, message,
    timestamp: level ? `2026-12-16T00:00:0${lineNumber}.5` : null,
    logger: level ? 'com.example.OrderService' : null,
    thread: level ? 'worker-1' : null,
    sourceFile: 'server.log', messageTruncated: false, messageSize: message.length,
    ...extra,
  }
}

const LINES = [
  line(1, 'INFO', 'Job [Start Order] vai ser disparado'),
  line(2, 'ERROR', 'Environment Status Request = {"cpuUsage":1}'),
  line(3, null, '\tat com.example.App.run(App.java:10)'),
  line(4, 'WARN', 'Slow query detected', { contextLine: true }),
]

function renderTab(props: Partial<React.ComponentProps<typeof RawLogTab>> = {}) {
  return render(
    <ThemeProvider theme={theme}>
      <LocalizationProvider dateAdapter={AdapterDayjs}>
        <RawLogTab analysisId="a1" levelCounts={{ ERROR: 40, SEVERE: 2, WARNING: 3, WARN: 4, INFO: 10 }} {...props} />
      </LocalizationProvider>
    </ThemeProvider>,
  )
}

function lastLinesParams() {
  return mockGetLines.mock.calls[mockGetLines.mock.calls.length - 1][1]
}

beforeEach(() => {
  vi.clearAllMocks()
  const store = new Map<string, string>([['logAnalyzer.rawLog.view', JSON.stringify({ wrap: true, columns: { time: true, level: true, thread: true, logger: true } })]])
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  })
  mockCopy.mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: mockCopy } })
  mockGetThreads.mockResolvedValue([{ thread: 'worker-1', lineCount: 3 }])
  mockGetLines.mockResolvedValue({ data: LINES, total: LINES.length, page: 0, size: 1000 })
  mockFindLineMatches.mockResolvedValue({ total: 2, truncated: false, lines: [1, 4], indexes: [0, 3], positions: [1, 4] })
  mockResolveLinePage.mockResolvedValue({ page: 0, found: true })
  mockGetLineDensity.mockResolvedValue({ total: 4, errors: [0, 1, 0, 0], warns: [0, 0, 0, 1], firstLines: [1, 2, 3, 4], firstPositions: [1, 2, 3, 4] })
})

describe('RawLogTab', () => {
  it('shows the chosen columns beside each message', async () => {
    renderTab()
    expect(await screen.findByText('Slow query detected')).toBeInTheDocument()
    expect(screen.getByText('00:00:02.500')).toBeInTheDocument()
    expect(screen.getAllByText('OrderService').length).toBe(3)
    expect(screen.getAllByText('worker-1').length).toBe(3)
  })

  it('folds SEVERE/FATAL into ERROR and WARNING into WARN on the chips', async () => {
    renderTab()
    expect(await screen.findByText('ERROR 42')).toBeInTheDocument()
    expect(screen.getByText('WARN 7')).toBeInTheDocument()
    expect(screen.queryByText(/SEVERE/)).not.toBeInTheDocument()
  })

  it('filters by several levels at once', async () => {
    renderTab()
    fireEvent.click(await screen.findByText('ERROR 42'))
    fireEvent.click(screen.getByText('WARN 7'))
    await waitFor(() => expect(lastLinesParams().level).toBe('ERROR,WARN'))
    fireEvent.click(screen.getByText('ERROR 42'))
    await waitFor(() => expect(lastLinesParams().level).toBe('WARN'))
  })

  it('filters by the search text, with regex and case options', async () => {
    renderTab()
    await screen.findByText('Slow query detected')
    fireEvent.change(screen.getByPlaceholderText('logAnalyzer.rawLog.search'), { target: { value: 'slow|job' } })
    fireEvent.click(screen.getByText('.*'))
    fireEvent.click(screen.getByText('Aa'))
    await waitFor(() => expect(lastLinesParams()).toMatchObject({ search: 'slow|job', regex: true, caseSensitive: true }))
    expect(mockFindLineMatches).not.toHaveBeenCalled()
  })

  it('finds without filtering and walks the matches with Enter', async () => {
    renderTab()
    await screen.findByText('Slow query detected')
    fireEvent.click(screen.getByLabelText('logAnalyzer.rawLog.find.modeFilter'))
    const box = screen.getByPlaceholderText('logAnalyzer.rawLog.find.placeholder')
    fireEvent.change(box, { target: { value: 'query' } })

    await waitFor(() => expect(mockFindLineMatches).toHaveBeenCalled())
    expect(mockFindLineMatches.mock.calls[0][1]).toMatchObject({ find: 'query' })
    expect(lastLinesParams().search).toBeUndefined()
    expect(await screen.findByText('1/2')).toBeInTheDocument()

    fireEvent.keyDown(box, { key: 'Enter' })
    expect(await screen.findByText('2/2')).toBeInTheDocument()
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(await screen.findByText('1/2')).toBeInTheDocument()
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    expect(await screen.findByText('2/2')).toBeInTheDocument()
  })

  it('highlights the searched text inside the lines', async () => {
    const { container } = renderTab()
    await screen.findByText('Slow query detected')
    fireEvent.change(screen.getByPlaceholderText('logAnalyzer.rawLog.search'), { target: { value: 'QUERY' } })
    await waitFor(() => expect(container.querySelector('mark')?.textContent).toBe('query'))
  })

  it('opens the details of a clicked line with its JSON formatted', async () => {
    renderTab()
    fireEvent.click(await screen.findByText('Environment Status Request = {"cpuUsage":1}'))
    expect(await screen.findByText(/logAnalyzer.rawLog.detail.line 2/)).toBeInTheDocument()
    expect(screen.getByText('com.example.OrderService')).toBeInTheDocument()
    expect(screen.getByText(/"cpuUsage": 1/)).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('logAnalyzer.rawLog.detail.close'))
    expect(screen.queryByText(/logAnalyzer.rawLog.detail.line 2/)).not.toBeInTheDocument()
  })

  it('offers thread filtering and show-in-context from the row menu', async () => {
    renderTab()
    fireEvent.contextMenu(await screen.findByText('Slow query detected'))
    expect(await screen.findByText('logAnalyzer.rawLog.menu.viewDetails')).toBeInTheDocument()
    expect(screen.queryByText('logAnalyzer.rawLog.menu.showInContext')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('logAnalyzer.rawLog.menu.filterThread'))
    await waitFor(() => expect(lastLinesParams().thread).toBe('worker-1'))

    fireEvent.contextMenu(screen.getByText('Slow query detected'))
    fireEvent.click(await screen.findByText('logAnalyzer.rawLog.menu.showInContext'))
    await waitFor(() => expect(lastLinesParams().thread).toBeUndefined())
  })

  it('asks for context lines only while a filter is on', async () => {
    renderTab({ initialLevel: 'SEVERE' })
    await screen.findByText('Slow query detected')
    expect(lastLinesParams()).toMatchObject({ level: 'ERROR', context: 0 })
  })

  it('folds stack traces under the line that logged them and opens them on demand', async () => {
    const trace = [
      line(1, 'ERROR', 'Request failed'),
      line(2, null, 'java.lang.IllegalStateException: boom'),
      line(3, null, '\tat com.example.App.run(App.java:10)'),
      line(4, null, '\tat com.example.App.main(App.java:3)'),
      line(5, 'INFO', 'Recovered'),
    ]
    mockGetLines.mockResolvedValue({ data: trace, total: trace.length, page: 0, size: 1000 })
    renderTab()

    expect(await screen.findByText('Recovered')).toBeInTheDocument()
    expect(screen.queryByText('java.lang.IllegalStateException: boom')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTitle('logAnalyzer.rawLog.fold.expand'))
    expect(await screen.findByText('java.lang.IllegalStateException: boom')).toBeInTheDocument()

    fireEvent.click(screen.getByTitle('logAnalyzer.rawLog.fold.collapse'))
    await waitFor(() => expect(screen.queryByText('java.lang.IllegalStateException: boom')).not.toBeInTheDocument())

    // the toolbar switch shows everything unfolded
    fireEvent.click(screen.getByLabelText('logAnalyzer.rawLog.fold.off'))
    expect(await screen.findByText('java.lang.IllegalStateException: boom')).toBeInTheDocument()
  })

  it('jumps to the slice clicked on the density strip', async () => {
    renderTab()
    await screen.findByText('Slow query detected')
    const strip = await screen.findByRole('navigation', { name: 'logAnalyzer.rawLog.density' })
    expect(mockGetLineDensity.mock.calls[0][1]).toMatchObject({ slices: 200 })
    strip.getBoundingClientRect = () => ({ top: 0, left: 0, height: 400, width: 14, bottom: 400, right: 14, x: 0, y: 0, toJSON: () => ({}) })
    fireEvent.click(strip, { clientY: 150 })
    // no filter is on, so the page is computed locally and the line is flashed in place
    expect(mockResolveLinePage).not.toHaveBeenCalled()
  })

  it('resizes the detail panel by dragging its top edge and remembers the height', async () => {
    renderTab()
    fireEvent.click(await screen.findByText('Slow query detected'))
    const handle = await screen.findByRole('separator')
    const panel = handle.parentElement as HTMLElement
    expect(panel).toHaveStyle({ height: '260px' })

    fireEvent.pointerDown(handle, { clientY: 500, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientY: 440, pointerId: 1 })
    await waitFor(() => expect(panel).toHaveStyle({ height: '320px' }))
    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(JSON.parse(localStorage.getItem('logAnalyzer.rawLog.view')!).detailHeight).toBe(320)

    // never below the minimum
    fireEvent.pointerDown(handle, { clientY: 500, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientY: 5000, pointerId: 1 })
    await waitFor(() => expect(panel).toHaveStyle({ height: '100px' }))
    fireEvent.pointerUp(handle, { pointerId: 1 })

    fireEvent.doubleClick(handle)
    await waitFor(() => expect(panel).toHaveStyle({ height: '260px' }))
  })

  it('keeps several lines open as tabs with Ctrl+click', async () => {
    renderTab()
    fireEvent.click(await screen.findByText('Slow query detected'))
    expect(await screen.findByText(/detail.line 4/)).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()

    // a plain click replaces the line shown
    fireEvent.click(screen.getByText('Job [Start Order] vai ser disparado'))
    expect(await screen.findByText(/detail.line 1/)).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()

    // Ctrl+click adds a tab and shows it
    fireEvent.click(screen.getByText('Slow query detected'), { ctrlKey: true })
    expect(await screen.findByText(/detail.line 4/)).toBeInTheDocument()
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['1', '4'])
    expect(screen.getAllByRole('tab')[1]).toHaveAttribute('aria-selected', 'true')

    // Ctrl+click on a line already open only switches to it
    fireEvent.click(screen.getByText('Job [Start Order] vai ser disparado'), { ctrlKey: true })
    expect(await screen.findByText(/detail.line 1/)).toBeInTheDocument()
    expect(screen.getAllByRole('tab').length).toBe(2)

    fireEvent.click(screen.getAllByRole('tab')[1])
    expect(await screen.findByText(/detail.line 4/)).toBeInTheDocument()

    // closing the tab on screen falls back to the other one
    fireEvent.click(screen.getAllByLabelText('logAnalyzer.rawLog.detail.closeTab')[1])
    expect(await screen.findByText(/detail.line 1/)).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
  })

  it('splits the detail panel to show the open lines side by side', async () => {
    renderTab()
    fireEvent.click(await screen.findByText('Job [Start Order] vai ser disparado'))
    fireEvent.click(screen.getByText('Slow query detected'), { ctrlKey: true })
    expect(await screen.findByText(/detail.line 4/)).toBeInTheDocument()
    expect(screen.queryByText(/detail.line 1/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('logAnalyzer.rawLog.detail.split'))
    expect(await screen.findByText(/detail.line 1/)).toBeInTheDocument()
    expect(screen.getByText(/detail.line 4/)).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('logAnalyzer.rawLog.view')!).detailSplit).toBe(true)

    // working in a pane makes its tab the current one
    fireEvent.mouseDown(screen.getByText(/detail.line 1/))
    await waitFor(() => expect(screen.getAllByRole('tab')[0]).toHaveAttribute('aria-selected', 'true'))

    // each pane closes its own line
    fireEvent.click(screen.getAllByLabelText('logAnalyzer.rawLog.detail.close')[1])
    await waitFor(() => expect(screen.queryByText(/detail.line 4/)).not.toBeInTheDocument())
    expect(screen.getByText(/detail.line 1/)).toBeInTheDocument()

    fireEvent.click(screen.getByText('Slow query detected'), { ctrlKey: true })
    fireEvent.click(await screen.findByLabelText('logAnalyzer.rawLog.detail.unsplit'))
    await waitFor(() => expect(screen.queryByText(/detail.line 1/)).not.toBeInTheDocument())
  })

  it('goes back to a line from its number in the detail panel', async () => {
    renderTab()
    fireEvent.click(await screen.findByText('Slow query detected'))
    // with a filter on, the page that holds the line is asked to the server
    fireEvent.click(screen.getByText('WARN 7'))
    await waitFor(() => expect(lastLinesParams().level).toBe('WARN'))

    // the line is among the loaded ones: it is scrolled to without asking the server or reloading
    const loads = mockGetLines.mock.calls.length
    fireEvent.click(screen.getByText(/detail.line 4/))
    expect(mockResolveLinePage).not.toHaveBeenCalled()
    expect(mockGetLines.mock.calls.length).toBe(loads)
    // the panel stays open on the same line
    expect(screen.getByText(/detail.line 4/)).toBeInTheDocument()

    // a line that is not loaded: the server says which chunk of the filtered log holds it
    mockResolveLinePage.mockResolvedValue({ page: 3, found: true, position: 8999 })
    const goTo = screen.getByPlaceholderText('logAnalyzer.rawLog.goToLine') as HTMLInputElement
    goTo.value = '9000'
    fireEvent.keyDown(goTo, { key: 'Enter' })
    await waitFor(() => expect(mockResolveLinePage).toHaveBeenCalled())
    expect(mockResolveLinePage.mock.calls[0][1]).toMatchObject({ line: 9000, level: 'WARN', size: 500 })
    await waitFor(() => expect(lastLinesParams()).toMatchObject({ page: 3, level: 'WARN' }))
  })

  it('compares the JSON of the open lines and says whether it is the same', async () => {
    const data = [
      line(1, 'INFO', 'Request = {"userId":4896,"userLogin":"anab"}'),
      line(2, 'INFO', 'Request = {"userLogin":"anab","userId":4896}'),
      line(3, 'INFO', 'Request = {"userId":6215,"userLogin":"anab"}'),
    ]
    mockGetLines.mockResolvedValue({ data, total: data.length, page: 0, size: 1000 })
    const { container } = renderTab()
    fireEvent.click(await screen.findByText(data[0].message))
    fireEvent.click(screen.getByText(data[1].message), { ctrlKey: true })
    fireEvent.click(screen.getByText(data[2].message), { ctrlKey: true })
    // the leftmost line is the reference, whichever tab is current

    fireEvent.click(screen.getByLabelText('logAnalyzer.rawLog.detail.compare.on'))
    const statuses = await screen.findAllByRole('status')
    expect(statuses.map(el => el.textContent)).toEqual([
      'logAnalyzer.rawLog.detail.compare.reference',
      '✓ logAnalyzer.rawLog.detail.compare.same',
      '≠ logAnalyzer.rawLog.detail.compare.different: userId',
    ])
    // the differing value is marked on both sides, and nowhere in the identical pane
    const changed = (n: number) => Array.from(container.querySelectorAll(`[data-detail-line="${n}"] [data-changed]`)).map(el => el.textContent?.trim())
    expect(changed(1)).toEqual(['"userId": 4896,'])
    expect(changed(2)).toEqual([])
    expect(changed(3)).toEqual(['"userId": 6215,'])
    // everything else is marked as equal
    const equal = (n: number) => container.querySelectorAll(`[data-detail-line="${n}"] [data-equal]`).length
    expect([equal(1), equal(2), equal(3)]).toEqual([3, 4, 3])

    // another line can be named the reference
    fireEvent.click(screen.getAllByText('logAnalyzer.rawLog.detail.compare.setReference')[1])
    await waitFor(() => expect(screen.getAllByRole('status').map(el => el.textContent)).toEqual([
      '≠ logAnalyzer.rawLog.detail.compare.different: userId',
      '≠ logAnalyzer.rawLog.detail.compare.different: userId',
      'logAnalyzer.rawLog.detail.compare.reference',
    ]))

    fireEvent.click(screen.getByLabelText('logAnalyzer.rawLog.detail.compare.off'))
    await waitFor(() => expect(screen.queryAllByRole('status').length).toBe(0))
  })

  it('loads the log in chunks, fetching the next one while the rows do not fill the screen', async () => {
    mockGetLines.mockImplementation((_id: string, params: { page: number }) =>
      Promise.resolve({ data: LINES.map(l => ({ ...l, lineNumber: params.page * 500 + l.lineNumber })), total: 1204, page: params.page, size: 500 }))
    renderTab()
    await screen.findAllByText('Slow query detected')
    expect(mockGetLines.mock.calls[0][1]).toMatchObject({ page: 0, size: 500 })
    expect(screen.getByText('logAnalyzer.rawLog.window.loaded')).toBeInTheDocument()
    expect(screen.queryByText(/Rows per page/)).not.toBeInTheDocument()

    // each mocked chunk has only a few rows, so the viewer keeps asking until the log ends
    await waitFor(() => expect(mockGetLines.mock.calls.map(c => c[1].page)).toEqual([0, 1, 2]))
    await waitFor(() => expect(screen.getAllByText('Slow query detected').length).toBe(3))

    // everything is loaded: the footer buttons only scroll
    fireEvent.click(screen.getByLabelText('logAnalyzer.rawLog.window.bottom'))
    fireEvent.click(screen.getByLabelText('logAnalyzer.rawLog.window.top'))
    expect(mockGetLines.mock.calls.length).toBe(3)
  })

  it('shows one request alone from the row menu', async () => {
    mockFindLineRequest.mockResolvedValue({ found: true, endpoint: 'POST /orders', thread: 'worker-1', fromLine: 2, toLine: 4, durationMs: 1500 })
    renderTab()
    fireEvent.contextMenu(await screen.findByText('Slow query detected'))
    fireEvent.click(await screen.findByText('logAnalyzer.rawLog.menu.showRequest'))
    await waitFor(() => expect(lastLinesParams()).toMatchObject({ thread: 'worker-1', lineFrom: 2, lineTo: 4 }))
    expect(mockFindLineRequest).toHaveBeenCalledWith('a1', 4, 'server.log')
    expect(screen.getByText(/POST \/orders/)).toBeInTheDocument()
  })

  it('says so when the line belongs to no request', async () => {
    mockFindLineRequest.mockResolvedValue({ found: false })
    renderTab()
    fireEvent.contextMenu(await screen.findByText('Slow query detected'))
    fireEvent.click(await screen.findByText('logAnalyzer.rawLog.menu.showRequest'))
    expect(await screen.findByText('logAnalyzer.rawLog.noRequest')).toBeInTheDocument()
    expect(lastLinesParams().lineFrom).toBeUndefined()
  })

  it('filters by the file a line came from', async () => {
    renderTab()
    fireEvent.contextMenu(await screen.findByText('Slow query detected'))
    fireEvent.click(await screen.findByText('logAnalyzer.rawLog.menu.filterFile'))
    await waitFor(() => expect(lastLinesParams().sourceFile).toBe('server.log'))
  })

  it('shows the time since the previous line when the column is on', async () => {
    const store = new Map<string, string>([['logAnalyzer.rawLog.view', JSON.stringify({ columns: { time: true, delta: true, level: true } })]])
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: () => {} })
    renderTab()
    await screen.findByText('Slow query detected')
    // line 1 at :01.5, line 2 at :02.5, line 4 at :04.5 (line 3 is a stack trace line, without time)
    expect(screen.getByText('+1.0s')).toBeInTheDocument()
    expect(screen.getByText('+2.0s')).toBeInTheDocument()
  })

  it('moves focus with the keyboard shortcuts and walks matches with F3', async () => {
    renderTab()
    await screen.findByText('Slow query detected')
    fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
    const searchInput = screen.getByPlaceholderText('logAnalyzer.rawLog.find.placeholder')
    expect(document.activeElement).toBe(searchInput)
    fireEvent.change(searchInput, { target: { value: 'query' } })
    await waitFor(() => expect(mockFindLineMatches).toHaveBeenCalled())
    await screen.findByText('1/2')
    fireEvent.keyDown(document, { key: 'F3' })
    expect(await screen.findByText('2/2')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'F3', shiftKey: true })
    expect(await screen.findByText('1/2')).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'g', ctrlKey: true })
    expect(document.activeElement).toBe(screen.getByPlaceholderText('logAnalyzer.rawLog.goToLine'))
  })

  it('closes the detail panel with Esc', async () => {
    renderTab()
    fireEvent.click(await screen.findByText('Slow query detected'))
    expect(await screen.findByLabelText('logAnalyzer.rawLog.detail.close')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByLabelText('logAnalyzer.rawLog.detail.close')).not.toBeInTheDocument())
  })

  it('downloads every filtered line', async () => {
    mockExportLines.mockResolvedValue(new Blob(['x']))
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }))
    renderTab()
    await screen.findByText('Slow query detected')
    fireEvent.click(screen.getByText('ERROR 42'))
    await waitFor(() => expect(lastLinesParams().level).toBe('ERROR'))
    fireEvent.click(screen.getByRole('button', { name: 'logAnalyzer.rawLog.exportLines' }))
    await waitFor(() => expect(mockExportLines).toHaveBeenCalledWith('a1', expect.objectContaining({ level: 'ERROR' })))
  })

  it('copies a line with its columns and a link to it', async () => {
    renderTab()
    fireEvent.contextMenu(await screen.findByText('Slow query detected'))
    fireEvent.click(await screen.findByText('logAnalyzer.rawLog.menu.copyLine'))
    await waitFor(() => expect(mockCopy).toHaveBeenCalledWith('2026-12-16 00:00:04.5 WARN [worker-1] com.example.OrderService Slow query detected'))

    fireEvent.contextMenu(screen.getByText('Slow query detected'))
    fireEvent.click(await screen.findByText('logAnalyzer.rawLog.menu.copyLink'))
    await waitFor(() => expect(mockCopy.mock.calls[mockCopy.mock.calls.length - 1][0]).toMatch(/\?analysis=a1&line=4&file=server\.log$/))
    expect(await screen.findByText('logAnalyzer.rawLog.linkCopied')).toBeInTheDocument()
  })

  it('opens a link: applies its filters, then goes to its line', async () => {
    const onLinkConsumed = vi.fn()
    const { container } = renderTab({
      link: { line: 4, filters: { search: 'query', searchMode: 'filter', regex: false, caseSensitive: false, exclude: '', levels: ['WARN'], thread: '', sourceFile: '' } },
      onLinkConsumed,
    })
    await waitFor(() => expect(lastLinesParams()).toMatchObject({ search: 'query', level: 'WARN' }))
    expect(onLinkConsumed).toHaveBeenCalled()
    // the line is in the loaded stretch, so it is reached without asking the server where it is
    await waitFor(() => expect(container.querySelector('mark')?.textContent).toBe('query'))
    expect(mockResolveLinePage).not.toHaveBeenCalled()
  })

  it('keeps bookmarks of an analysis across reloads', async () => {
    const first = renderTab()
    fireEvent.contextMenu(await screen.findByText('Slow query detected'))
    fireEvent.click(await screen.findByText('logAnalyzer.rawLog.menu.addBookmark'))
    await waitFor(() => expect(localStorage.getItem('logAnalyzer.rawLog.bookmarks')).toContain('"lines":[4]'))
    first.unmount()

    renderTab()
    fireEvent.contextMenu(await screen.findByText('Slow query detected'))
    expect(await screen.findByText('logAnalyzer.rawLog.menu.removeBookmark')).toBeInTheDocument()
  })

  it('saves the current filters under a name and applies them again', async () => {
    renderTab()
    await screen.findByText('Slow query detected')
    fireEvent.click(screen.getByText('ERROR 42'))
    fireEvent.click(screen.getByLabelText('logAnalyzer.rawLog.savedButton'))
    fireEvent.change(await screen.findByPlaceholderText('logAnalyzer.rawLog.saved.name'), { target: { value: 'only errors' } })
    fireEvent.click(screen.getByRole('button', { name: 'logAnalyzer.rawLog.saved.save' }))
    expect(await screen.findByText('only errors')).toBeInTheDocument()

    fireEvent.click(screen.getByText('ERROR 42'))
    await waitFor(() => expect(lastLinesParams().level).toBeUndefined())
    fireEvent.click(screen.getByText('only errors'))
    await waitFor(() => expect(lastLinesParams().level).toBe('ERROR'))
  })

  it('compares lines without JSON as text', async () => {
    mockGetLines.mockResolvedValue({ data: [line(1, 'INFO', 'order 10 saved by ana'), line(2, 'INFO', 'order 11 saved by ana')], total: 2, page: 0, size: 500 })
    renderTab()
    fireEvent.click(await screen.findByText('order 10 saved by ana'))
    fireEvent.click(screen.getByText('order 11 saved by ana'), { ctrlKey: true })
    fireEvent.click(await screen.findByLabelText('logAnalyzer.rawLog.detail.compare.on'))
    expect(await screen.findByText(/logAnalyzer.rawLog.detail.compare.textDifferent/)).toBeInTheDocument()
    const changed = Array.from(document.querySelectorAll('[data-changed]')).map(e => e.textContent)
    expect(changed).toEqual(expect.arrayContaining(['10', '11']))
  })

  it('fetches the whole of a truncated line before comparing it', async () => {
    mockGetLines.mockResolvedValue({
      data: [line(1, 'INFO', 'A = {"id":1,"name":"x"}'), line(2, 'INFO', 'B = {"id":1,"na', { messageTruncated: true })],
      total: 2, page: 0, size: 500,
    })
    mockDownloadLineContent.mockResolvedValue({ text: () => Promise.resolve('B = {"name":"x","id":1}') })
    renderTab()
    fireEvent.click(await screen.findByText('A = {"id":1,"name":"x"}'))
    fireEvent.click(screen.getByText('B = {"id":1,"na'), { ctrlKey: true })
    fireEvent.click(await screen.findByLabelText('logAnalyzer.rawLog.detail.compare.on'))
    await waitFor(() => expect(mockDownloadLineContent).toHaveBeenCalledWith('a1', 2, 2))
    expect(await screen.findByText(/logAnalyzer.rawLog.detail.compare.same/)).toBeInTheDocument()
  })

  it('opens a short guide from the help button', async () => {
    renderTab()
    await screen.findByText('Slow query detected')
    fireEvent.click(screen.getByRole('button', { name: 'logAnalyzer.rawLog.help.button' }))
    expect(await screen.findByText('logAnalyzer.rawLog.help.title')).toBeInTheDocument()
    expect(screen.getByText('logAnalyzer.rawLog.help.keyboard.item1')).toBeInTheDocument()
    fireEvent.click(screen.getByText('logAnalyzer.rawLog.help.close'))
    await waitFor(() => expect(screen.queryByText('logAnalyzer.rawLog.help.title')).not.toBeInTheDocument())
  })

  it('keeps the view and says so when the line asked for does not exist', async () => {
    mockResolveLinePage.mockResolvedValue({ page: -1, found: false })
    renderTab()
    await screen.findByText('Slow query detected')
    const loads = mockGetLines.mock.calls.length
    const goTo = screen.getByPlaceholderText('logAnalyzer.rawLog.goToLine') as HTMLInputElement
    goTo.value = '99999999'
    fireEvent.keyDown(goTo, { key: 'Enter' })
    expect(await screen.findByText('logAnalyzer.rawLog.lineNotFound')).toBeInTheDocument()
    expect(mockGetLines.mock.calls.length).toBe(loads)
    expect(screen.getByText('Slow query detected')).toBeInTheDocument()
  })

  it('clears the filters only when the hidden line really exists', async () => {
    mockResolveLinePage.mockImplementation((_id: string, params: { level?: string }) =>
      Promise.resolve(params.level ? { page: -1, found: false } : { page: 2, found: true, position: 1199 }))
    renderTab()
    fireEvent.click(await screen.findByText('ERROR 42'))
    await waitFor(() => expect(lastLinesParams().level).toBe('ERROR'))
    const goTo = screen.getByPlaceholderText('logAnalyzer.rawLog.goToLine') as HTMLInputElement
    goTo.value = '1200'
    fireEvent.keyDown(goTo, { key: 'Enter' })
    await waitFor(() => expect(lastLinesParams()).toMatchObject({ page: 2 }))
    expect(lastLinesParams().level).toBeUndefined()
  })

  it('offers a chip for levels outside the usual five', async () => {
    renderTab({ levelCounts: { ERROR: 2, FINE: 9, NOTICE: 1 } })
    fireEvent.click(await screen.findByText('FINE 9'))
    await waitFor(() => expect(lastLinesParams().level).toBe('FINE'))
    expect(screen.getByText('NOTICE 1')).toBeInTheDocument()
  })

  it('shows the chip of the level it was opened with, even an unusual one', async () => {
    renderTab({ initialLevel: 'CONFIG', levelCounts: { ERROR: 2 } })
    await waitFor(() => expect(lastLinesParams().level).toBe('CONFIG'))
    fireEvent.click(screen.getByText('CONFIG 0'))
    await waitFor(() => expect(lastLinesParams().level).toBeUndefined())
  })

  it('counts find positions on the same list the viewer shows, context lines included', async () => {
    renderTab()
    fireEvent.click(await screen.findByText('ERROR 42'))
    await waitFor(() => expect(lastLinesParams().level).toBe('ERROR'))
    fireEvent.mouseDown(screen.getByLabelText('logAnalyzer.rawLog.context.tooltip'))
    fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
    fireEvent.change(screen.getByPlaceholderText('logAnalyzer.rawLog.find.placeholder'), { target: { value: 'query' } })
    await waitFor(() => expect(mockFindLineMatches).toHaveBeenCalled())
    const sent = mockFindLineMatches.mock.calls[mockFindLineMatches.mock.calls.length - 1][1]
    expect(sent.context).toBe(lastLinesParams().context)
    expect(sent).toMatchObject({ level: 'ERROR', find: 'query' })
  })

  it('filters by a regular expression that came in a link without running it in the browser', async () => {
    const { container } = renderTab({
      link: { line: null, filters: { search: '(\\w+\\s?)+$', searchMode: 'filter', regex: true, caseSensitive: false, exclude: '', levels: [], thread: '', sourceFile: '' } },
    })
    await waitFor(() => expect(lastLinesParams()).toMatchObject({ search: '(\\w+\\s?)+$', regex: true }))
    await screen.findByText('Slow query detected')
    expect(container.querySelector('mark')).toBeNull()

    // once the reader changes it, it is theirs and is painted
    fireEvent.change(screen.getByPlaceholderText('logAnalyzer.rawLog.search'), { target: { value: 'qu.ry' } })
    await waitFor(() => expect(container.querySelector('mark')?.textContent).toBe('query'))
  })

  it('keeps two lines with the same number apart when they come from different files', async () => {
    mockGetLines.mockResolvedValue({
      data: [
        line(100, 'INFO', 'from file a', { position: 0, sourceFile: 'a.log' }),
        line(100, 'INFO', 'from file b', { position: 1, sourceFile: 'b.log' }),
      ],
      total: 2, page: 0, size: 500,
    })
    renderTab()
    // a bookmark on one of them is not a bookmark on the other
    fireEvent.contextMenu(await screen.findByText('from file b'))
    fireEvent.click(await screen.findByText('logAnalyzer.rawLog.menu.addBookmark'))
    fireEvent.contextMenu(screen.getByText('from file a'))
    expect(await screen.findByText('logAnalyzer.rawLog.menu.addBookmark')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })

    // and each opens its own detail tab
    fireEvent.click(screen.getByText('from file a'))
    fireEvent.click(screen.getByText('from file b'), { ctrlKey: true })
    expect((await screen.findAllByRole('tab')).length).toBe(2)
  })

  it('asks the server where a line sent by another tab is, and shows it among all the lines', async () => {
    mockResolveLinePage.mockResolvedValue({ page: 4, found: true, position: 2100 })
    renderTab({ jumpToLine: 300 })
    await waitFor(() => expect(mockResolveLinePage).toHaveBeenCalled())
    const asked = mockResolveLinePage.mock.calls[0][1]
    expect(asked).toMatchObject({ line: 300, size: 500 })
    expect(asked.level).toBeUndefined()
    await waitFor(() => expect(lastLinesParams()).toMatchObject({ page: 4 }))
  })

  it('fetches the matches again when the context size changes', async () => {
    renderTab()
    fireEvent.click(await screen.findByText('ERROR 42'))
    fireEvent.keyDown(document, { key: 'f', ctrlKey: true })
    fireEvent.change(screen.getByPlaceholderText('logAnalyzer.rawLog.find.placeholder'), { target: { value: 'query' } })
    await waitFor(() => expect(mockFindLineMatches).toHaveBeenCalled())
    const before = mockFindLineMatches.mock.calls.length
    fireEvent.mouseDown(within(screen.getByLabelText('logAnalyzer.rawLog.context.tooltip')).getByRole('combobox'))
    fireEvent.click((await screen.findAllByRole('option'))[1])
    await waitFor(() => expect(mockFindLineMatches.mock.calls.length).toBeGreaterThan(before))
    const sent = mockFindLineMatches.mock.calls[mockFindLineMatches.mock.calls.length - 1][1]
    expect(sent.context).toBeGreaterThan(0)
    expect(sent.context).toBe(lastLinesParams().context)
  })

  it('stays on the linked line when the link was copied in find mode', async () => {
    mockFindLineMatches.mockResolvedValue({ total: 2, truncated: false, lines: [900, 950], indexes: [899, 949], positions: [899, 949] })
    renderTab({
      link: { line: 4, file: 'server.log', filters: { search: 'query', searchMode: 'find', regex: false, caseSensitive: false, exclude: '', levels: [], thread: '', sourceFile: '' } },
    })
    await waitFor(() => expect(mockFindLineMatches).toHaveBeenCalled())
    await screen.findByText('2')
    // the first match is in another chunk: going to it would have asked for page 1
    expect(mockGetLines.mock.calls.every(c => c[1].page === 0)).toBe(true)
  })

  it('shows the error and no stale lines when a filter fails to load', async () => {
    renderTab()
    await screen.findByText('Slow query detected')
    mockGetLines.mockRejectedValue(new Error('Analysis not found'))
    fireEvent.click(screen.getByText('ERROR 42'))
    expect(await screen.findByText('Analysis not found')).toBeInTheDocument()
    expect(screen.queryByText('Slow query detected')).not.toBeInTheDocument()
  })
})

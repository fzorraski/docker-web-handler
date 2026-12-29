import { describe, it, expect, vi } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { useState } from 'react'
import { useContributePageCommands, usePageCommands } from '../utils/paletteRegistry'

let offered: ReturnType<typeof usePageCommands> = []
function Reader() {
  offered = usePageCommands()
  return <span data-testid="count">{offered.length}</span>
}

function Page({ tabs, onRun }: { tabs: string[]; onRun: (tab: string, tick: number) => void }) {
  const [tick, setTick] = useState(0)
  useContributePageCommands('logs', 'Log Analyzer', tabs.map((tab) => ({ id: tab, label: tab.toUpperCase(), run: () => onRun(tab, tick) })))
  return <button onClick={() => setTick((n) => n + 1)}>tick</button>
}

describe('page commands', () => {
  it('offers a mounted page\'s commands under its heading and drops them when it leaves', () => {
    const { rerender } = render(<><Reader /><Page tabs={['calls', 'stats']} onRun={vi.fn()} /></>)
    expect(offered.map((c) => [c.group, c.label])).toEqual([['Log Analyzer', 'CALLS'], ['Log Analyzer', 'STATS']])
    // ids go into the DOM and into aria-activedescendant: distinct, and free of spaces
    expect(offered.map((c) => c.id)).toEqual(['page-command:logs:0', 'page-command:logs:1'])

    rerender(<><Reader /><Page tabs={['calls']} onRun={vi.fn()} /></>)
    expect(offered.map((c) => c.label)).toEqual(['CALLS'])

    rerender(<><Reader /></>)
    expect(screen.getByTestId('count')).toHaveTextContent('0')
  })

  it('runs the latest function without publishing again on every render', () => {
    const onRun = vi.fn()
    render(<><Reader /><Page tabs={['calls']} onRun={onRun} /></>)
    const before = offered
    act(() => { screen.getByText('tick').click() })
    expect(offered).toBe(before)

    offered[0].run()
    expect(onRun).toHaveBeenCalledWith('calls', 1)
  })
})

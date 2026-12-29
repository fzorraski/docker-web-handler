// Commands an open page adds to the command palette (Ctrl+Space): the tabs that depend on
// what the page has loaded, such as those of the analysis on screen. They exist only while
// the page is mounted, so the route guard that let the user in is the access rule; the
// navbar's own commands (utils/subPages) cover what can be known without opening a page.
import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { PaletteCommand } from '../components/CommandPalette'

const sources = new Map<symbol, PaletteCommand[]>()
const listeners = new Set<() => void>()
let snapshot: PaletteCommand[] = []

function publish() {
  snapshot = [...sources.values()].flat()
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Every command the mounted pages contribute, in the order the pages registered. */
export function usePageCommands(): PaletteCommand[] {
  return useSyncExternalStore(subscribe, () => snapshot)
}

export interface PageCommand {
  /** unique inside the source; any text, it never reaches the DOM */
  id: string
  label: string
  run: () => void
}

/**
 * Offers the given commands in the palette, under one heading, for as long as the calling
 * component is mounted. The list may change on every render: it is published again only when
 * an id or a label changes, and a command always runs the latest function it was given.
 *
 * {@code source} names the contributor in the palette's element ids, so it must be a fixed
 * word without spaces (the heading is translated, and ids with spaces break
 * aria-activedescendant). Each command gets its position as id for the same reason: a
 * repository or a custom field can be named anything.
 */
export function useContributePageCommands(source: string, group: string, commands: PageCommand[]) {
  const latest = useRef(commands)
  latest.current = commands
  const signature = JSON.stringify([source, group, commands.map((c) => [c.id, c.label])])
  useEffect(() => {
    const key = Symbol(source)
    sources.set(key, latest.current.map((command, index) => ({
      id: `page-command:${source}:${index}`,
      label: command.label,
      group,
      run: () => latest.current.find((c) => c.id === command.id)?.run(),
    })))
    publish()
    return () => {
      sources.delete(key)
      publish()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])
}

// What the containers table and the favorites quick access both need to know about a
// container's state and its published ports, kept in one place so they cannot drift.
import type { DockerContainer } from '../types'

export interface PortLink {
  port: string
  href: string
}

/** Docker reports a running container as "Up 3 minutes", a stopped one as "Exited (0) ...". */
export function isContainerUp(status: string): boolean {
  return status.includes('Up')
}

/** One link per published host port, with the repository's configured path when there is one. */
export function containerPortLinks(container: Pick<DockerContainer, 'ports' | 'portPaths'>, host: string): PortLink[] {
  if (!container.ports || container.ports === '-') return []
  return container.ports
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((port) => ({ port, href: `http://${host}:${port}${container.portPaths?.[port] ?? ''}` }))
}

// The favorites quick access lives in the navbar, but the terminal and the logs dialog
// (password prompt, ticket, feature flags) live in the containers page. The panel hands
// the request over as router state and the page carries it out.

export interface ContainerQuickAction {
  type: 'terminal' | 'logs'
  /** container name, the same key favorites use */
  name: string
}

export interface ContainerQuickActionState {
  quickAction: ContainerQuickAction
}

/** Router state is whatever the history entry holds, so it is checked before use. */
export function readQuickAction(state: unknown): ContainerQuickAction | null {
  if (!state || typeof state !== 'object') return null
  const action = (state as Record<string, unknown>).quickAction
  if (!action || typeof action !== 'object') return null
  const { type, name } = action as Record<string, unknown>
  if ((type !== 'terminal' && type !== 'logs') || typeof name !== 'string' || !name) return null
  return { type, name }
}

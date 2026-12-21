/** How often the row is checked, how many scrolls at most, and how many checks in a row it must hold. */
export const AIM_RETRY_MS = 80
export const AIM_MAX_TRIES = 12
export const AIM_SETTLED_CHECKS = 2

export interface AimOptions {
  /** Index of the row now, or -1 when it is no longer among the rows: looked up at every check, since rows loaded above move it. */
  indexOf: () => number
  /** The rows on screen now. */
  visibleRange: () => { startIndex: number; stopIndex: number }
  scrollTo: (index: number) => void
}

/**
 * Scrolls to a row until it has stayed on screen. One scroll does not always land: wrapped rows
 * are measured only once drawn, so a long line above the target pushes it away after the scroll,
 * and a chunk loaded above starts the measuring over. Gives up after about a second.
 *
 * @returns stops the aiming, for when the user scrolls or another row is aimed at
 */
export function aimAtRow({ indexOf, visibleRange, scrollTo }: AimOptions): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let tries = 0
  let settled = 0
  const aim = () => {
    timer = null
    const at = indexOf()
    if (at < 0) return
    const { startIndex, stopIndex } = visibleRange()
    // the first check comes before any scroll: being on screen then proves nothing
    settled = tries > 0 && at >= startIndex && at <= stopIndex ? settled + 1 : 0
    if (settled >= AIM_SETTLED_CHECKS || tries++ >= AIM_MAX_TRIES) return
    scrollTo(at)
    timer = setTimeout(aim, AIM_RETRY_MS)
  }
  aim()
  return () => { if (timer != null) { clearTimeout(timer); timer = null } }
}

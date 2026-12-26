import { type RefObject, useLayoutEffect } from 'react'

/** The fade at each end of a rail that goes on (DESIGN.md, Layout). */
const FADE = 58

/**
 * Tells a rail's list how much of it goes on past each end, from 0 to 1, for the fades styles.css draws there. A fade
 * grows with what is hidden, up to its 58px, so it never starts at once.
 */
export function useListFades(rail: RefObject<HTMLElement | null>): void {
  // Before paint, so a long rail does not open with a hard edge for a frame.
  useLayoutEffect(() => {
    const list = rail.current?.querySelector<HTMLElement>('.contents-list')
    if (!list) return
    const read = (): void => {
      const { paddingTop, paddingBottom } = getComputedStyle(list)
      const box = list.getBoundingClientRect()
      const share = (hidden: number): string => `${Math.min(1, Math.max(0, Math.round(hidden)) / FADE)}`
      // By the rows, not the list's scroll height, which also holds the room a line at the foot asks for.
      const first = list.firstElementChild?.getBoundingClientRect().top ?? box.top
      const last = list.lastElementChild?.getBoundingClientRect().bottom ?? box.top
      list.style.setProperty('--more-above', share(box.top + Number.parseFloat(paddingTop) - first))
      list.style.setProperty('--more-below', share(last + Number.parseFloat(paddingBottom) - box.bottom))
    }
    read()
    // The window's height, then the rows: added, removed, renamed, or given their numbers.
    const resized = new ResizeObserver(read)
    resized.observe(list)
    const changed = new MutationObserver(read)
    changed.observe(list, { childList: true, characterData: true, subtree: true })
    list.addEventListener('scroll', read, { passive: true })
    return () => {
      resized.disconnect()
      changed.disconnect()
      list.removeEventListener('scroll', read)
    }
  }, [rail])
}

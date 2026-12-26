import { type RefObject, useLayoutEffect, useState } from 'react'

/**
 * Whether the library is longer than its window, and so scrolls. The links that stand at the end of a long one
 * are left out of its length, or showing them could make it long, and hiding them short again.
 * `shows`: names what the library holds, so its content is measured anew when that is another element.
 */
export function useLong(scroller: RefObject<HTMLElement | null>, shows: string): boolean {
  const [long, setLong] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: other content is another element.
  useLayoutEffect(() => {
    const window = scroller.current
    const list = window?.querySelector<HTMLElement>(':scope > .library-view, :scope > .empty-library')
    if (!window || !list) return
    const measure = (): void => {
      const links = list.matches('.library-view') ? (list.querySelector('.colophon-links')?.getBoundingClientRect().height ?? 0) : 0
      // While a piece is renamed, the height a keyboard took from it still counts (useRoom).
      const held = Number.parseFloat(window.style.getPropertyValue('--held')) || 0
      setLong(list.getBoundingClientRect().height - links > Math.max(window.clientHeight, held) + 0.5)
    }
    measure()
    const sizes = new ResizeObserver(measure)
    sizes.observe(window)
    sizes.observe(list)
    return () => sizes.disconnect()
  }, [scroller, shows])
  return long
}

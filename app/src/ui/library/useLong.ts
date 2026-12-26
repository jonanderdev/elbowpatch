import { type RefObject, useLayoutEffect, useState } from 'react'

/**
 * Whether the library is longer than its window, and so scrolls. The links that stand at the end of a long one
 * are left out of its length, or showing them could make it long, and hiding them short again.
 * `shows`: names what the library holds, so its content is measured anew when that is another element.
 */
export function useLong(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, shows: string): boolean {
  const [long, setLong] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another content is another element behind the same ref.
  useLayoutEffect(() => {
    const window = scroller.current
    const list = content.current
    if (!window || !list) return
    const measure = (): void => {
      const links = list.querySelector(':scope > .colophon-links')?.getBoundingClientRect().height ?? 0
      setLong(list.getBoundingClientRect().height - links > window.clientHeight + 0.5)
    }
    measure()
    const sizes = new ResizeObserver(measure)
    sizes.observe(window)
    sizes.observe(list)
    return () => sizes.disconnect()
  }, [scroller, content, shows])
  return long
}

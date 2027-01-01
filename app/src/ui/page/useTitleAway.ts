import { type RefObject, useLayoutEffect, useState } from 'react'

interface Options {
  scroller: RefObject<HTMLElement | null>
  head: RefObject<HTMLElement | null>
  title: RefObject<HTMLElement | null>
  /** The title's own page is in view, on a phone with the keyboard up: only then can it slide away. */
  watched: boolean
}

/**
 * Whether the title has slid away under the head, by a scroll or as the writer types: the running head carries it then
 * (DESIGN.md, Keyboard up). The browser says when it goes and comes back, so nothing is measured on a scroll or a key.
 */
export function useTitleAway({ scroller, head, title, watched }: Options): boolean {
  const [away, setAway] = useState(false)
  // Before paint, so a page turned to never shows the other head for a frame.
  useLayoutEffect(() => {
    if (!watched || !scroller.current || !head.current || !title.current) return
    // The head stands at the scroller's top. The room under the title's words is what its strip does not cover, so
    // the title is away when no word of it shows.
    const under = head.current.offsetHeight
    const top = scroller.current.getBoundingClientRect().top + under
    setAway(title.current.getBoundingClientRect().bottom <= top)
    const observer = new IntersectionObserver(
      (seen) => {
        const now = seen.at(-1)
        // Out of view on another page is not away: only above. A browser rounds where they meet.
        if (now) setAway(!now.isIntersecting && now.boundingClientRect.bottom <= top + 1)
      },
      { root: scroller.current, rootMargin: `-${under}px 0px 0px` },
    )
    observer.observe(title.current)
    return () => observer.disconnect()
  }, [scroller, head, title, watched])
  return watched && away
}

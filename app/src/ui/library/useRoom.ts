import { type RefObject, useLayoutEffect, useRef } from 'react'
import { PHONE_BELOW } from '../../page/pager'

/** The styles' own condition for a short phone: under it the row is smaller too. */
const SHORT_BELOW = 726
const short = matchMedia(`(max-width: ${PHONE_BELOW - 0.02}px) and (max-height: ${SHORT_BELOW - 0.02}px)`)
/** A keyboard has gone by then, once the name is written. */
const KEYBOARD_GONE = 1000
/** A desktop's row: from its first cover to the next, the room between two, and the row at its widest. */
const STEP = 166
const GAP = 50
const ROW = 1278
/** What the open piece leaves free on each side, and the row too. */
const SIDE = 40

/**
 * What the library's styles cannot measure themselves, set on it before anything is painted:
 * `--wide`, its width without a scrollbar; `data-wraps`, when the `inRow` pieces under the open one take more than
 * one row of a desktop; `data-short`, on a short phone. While a piece is `renamed` it also keeps the height it had, as
 * `--held`, since a keyboard can shorten the window, and nothing moves while a name is written.
 */
export function useRoom(scroller: RefObject<HTMLElement | null>, inRow: number, renamed: boolean): void {
  const held = useRef<{ width: number; height: number } | null>(null)
  useLayoutEffect(() => {
    const library = scroller.current
    if (!library) return
    if (renamed) held.current = { width: innerWidth, height: Math.max(innerHeight, held.current?.height ?? 0) }
    const measure = (): void => {
      // Turned, or made narrower: it is another window.
      if (held.current?.width !== innerWidth) held.current = null
      const { clientWidth: wide } = library
      const height = held.current?.height
      library.style.setProperty('--wide', `${wide}px`)
      if (height) library.style.setProperty('--held', `${height}px`)
      else library.style.removeProperty('--held')
      library.toggleAttribute('data-short', short.matches && !(height && height >= SHORT_BELOW))
      library.toggleAttribute('data-wraps', inRow > Math.floor((Math.min(ROW, wide - 2 * SIDE) + GAP) / STEP))
    }
    measure()
    // The window for its height, before the piece menu finds its place; the library for a scrollbar that comes or goes.
    window.addEventListener('resize', measure)
    const sizes = new ResizeObserver(measure)
    sizes.observe(library)
    const letGo = renamed
      ? undefined
      : setTimeout(() => {
          held.current = null
          measure()
        }, KEYBOARD_GONE)
    return () => {
      window.removeEventListener('resize', measure)
      sizes.disconnect()
      clearTimeout(letGo)
    }
  }, [scroller, inRow, renamed])
}

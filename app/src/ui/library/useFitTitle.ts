import { type RefObject, useLayoutEffect } from 'react'

/** What a title shrinks to, in px, when a word is too long for the size its object gives it (DESIGN.md, Long titles). */
const SMALLER = [13, 12]

/**
 * Shrinks a title until its longest word fits across its object, so "Housekeeping" is never broken in two.
 * Past the smallest size a word breaks. Measured as drawn, so the optical size and the font's own widths
 * count; before paint, so a title is never seen at two sizes. A phone's objects follow its width.
 */
export function useFitTitle(ref: RefObject<HTMLElement | null>, title: string): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new title is a new width to fit.
  useLayoutEffect(() => {
    const el = ref.current
    const text = el?.firstChild
    if (!el || !(text instanceof Text)) return
    const shrink = (): void => {
      el.style.fontSize = ''
      // On one line and uncut while it is measured: a word broken or cut off by the last line has no width of its own.
      el.style.whiteSpace = 'nowrap'
      el.style.setProperty('-webkit-line-clamp', 'none')
      const { paddingLeft, paddingRight } = getComputedStyle(el)
      const room = el.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight)
      for (const size of SMALLER) {
        if (widest(text) <= room) break
        el.style.fontSize = `${size}px`
      }
      el.style.whiteSpace = ''
      el.style.removeProperty('-webkit-line-clamp')
    }
    shrink()
    let width = el.clientWidth
    const resized = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      shrink()
    })
    resized.observe(el)
    let alive = true
    // The fonts change every width.
    void document.fonts.ready.then(() => alive && shrink())
    return () => {
      alive = false
      resized.disconnect()
    }
  }, [ref, title])
}

/** The widest word in the text as drawn, to the fraction of a pixel. */
function widest(text: Text): number {
  const range = document.createRange()
  let most = 0
  for (const word of text.data.matchAll(/\S+/g)) {
    range.setStart(text, word.index)
    range.setEnd(text, word.index + word[0].length)
    most = Math.max(most, range.getBoundingClientRect().width)
  }
  return most
}

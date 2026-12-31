import { type RefObject, useEffect, useRef } from 'react'

/**
 * Typing never moves the page by itself. At each letter Chromium scrolls to show the caret, and in a paragraph that
 * runs over from the page before it looks for it in the wrong place, as if the paragraph did not break: the line being
 * written would jump to the top of the screen. So the page is put back where it stood as the letter was about to go in,
 * and what moves it then is `useClearOfCard` alone.
 *
 * All of it is within the browser's one task for the letter, before anything is painted, so the page never shows
 * elsewhere, and a finger moving it goes on from where it was. Not by an `input` listener: the browser scrolls after it.
 *
 * Returns what puts the page back, for the editor to call before it slides the page for its caret.
 */
export function useHeldStill(text: RefObject<HTMLElement | null>, scroller: RefObject<HTMLElement | null>): () => void {
  /** Where the page stood before the letter being typed; null once it is in. */
  const stood = useRef<number | null>(null)
  const putBack = useRef((): void => {
    const el = scroller.current
    if (el && stood.current !== null && el.scrollTop !== stood.current) el.scrollTop = stood.current
    stood.current = null
  }).current

  useEffect(() => {
    const el = text.current
    if (!el) return
    let frame = 0
    const before = (): void => {
      stood.current ??= scroller.current?.scrollTop ?? null
      // A key that changed nothing: by the next frame the writer may have moved the page.
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        stood.current = null
      })
    }
    // The editor mostly answers first. On Android it hears of Backspace a moment late, after a paint.
    const changed = new MutationObserver(putBack)
    changed.observe(el, { childList: true, characterData: true, subtree: true })
    el.addEventListener('beforeinput', before)
    return () => {
      cancelAnimationFrame(frame)
      changed.disconnect()
      el.removeEventListener('beforeinput', before)
    }
  }, [text, scroller, putBack])

  return putBack
}

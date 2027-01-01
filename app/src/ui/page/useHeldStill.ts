import { type RefObject, useEffect, useRef } from 'react'

/** Keys that do nothing alone, and are held while the mouse selects or the wheel turns. */
const HELD = ['Shift', 'Control', 'Alt', 'Meta']

/** Where the browser has the caret now, whatever the editor has heard. */
const caretNow = (): [Node | null, number] => {
  const s = getSelection()
  return [s?.focusNode ?? null, s?.focusOffset ?? 0]
}

/**
 * Writing never moves the page by itself. At each letter, and as a key moves the caret, Chromium scrolls to show the
 * caret, and in a paragraph that runs over from the page before it looks for it in the wrong place, as if the paragraph
 * did not break: the line being written would jump to the top of the screen, or out of it. So the page is put back where
 * it stood before the key, and what moves it then is `useClearOfCard` alone.
 *
 * Always before anything is painted, so the page never shows elsewhere. A letter: as the text changes, in the browser's
 * own task for it (not by an `input` listener: the browser scrolls after it). A caret moved: in the next task, for the
 * editor hears of it only after the paint, or as the scroll is told, if a frame comes first. No later than that, so a
 * wheel or a finger moving the page meanwhile keeps what it moved. A scroll with the caret where it was is the writer's.
 * Only for a caret that stays in the text: a key that takes the focus out of it, as to a title, leaves the page to the
 * browser, which shows where the writer went.
 *
 * `scrolls` is what the page slides in now. Returns what puts it back, for the editor to call before it slides the page
 * for its caret.
 */
export function useHeldStill(text: RefObject<HTMLElement | null>, scrolls: () => Element | null): () => void {
  /** Where the page stood before the key, and the caret; null once it is dealt with. */
  const stood = useRef<{ el: Element; top: number; caret: [Node | null, number] } | null>(null)
  const scrollsNow = useRef(scrolls)
  scrollsNow.current = scrolls
  const putBack = useRef((): void => {
    const was = stood.current
    stood.current = null
    const el = text.current
    if (!was || !el || document.activeElement !== el || !el.contains(caretNow()[0])) return
    if (was.el.scrollTop !== was.top) was.el.scrollTop = was.top
  }).current

  useEffect(() => {
    const el = text.current
    if (!el) return
    const before = (e: Event): void => {
      if (e instanceof KeyboardEvent && HELD.includes(e.key)) return
      const scroller = scrollsNow.current()
      if (!stood.current && scroller) stood.current = { el: scroller, top: scroller.scrollTop, caret: caretNow() }
      next.port2.postMessage(null)
    }
    const moved = (): void => {
      const [node, offset] = caretNow()
      const was = stood.current?.caret
      if (was && (was[0] !== node || was[1] !== offset)) putBack()
    }
    // The browser is done with the key: a message is a task of its own, and comes sooner than any timer.
    const next = new MessageChannel()
    next.port1.onmessage = () => {
      moved()
      stood.current = null
    }
    // The editor mostly answers a letter first. On Android it hears of Backspace a moment late, after a paint.
    const changed = new MutationObserver(putBack)
    changed.observe(el, { childList: true, characterData: true, subtree: true })
    el.addEventListener('keydown', before)
    el.addEventListener('beforeinput', before)
    // On the way down: a scroll inside the page does not bubble.
    document.addEventListener('scroll', moved, { capture: true, passive: true })
    return () => {
      next.port1.close()
      changed.disconnect()
      el.removeEventListener('keydown', before)
      el.removeEventListener('beforeinput', before)
      document.removeEventListener('scroll', moved, { capture: true })
    }
  }, [text, putBack])

  return putBack
}

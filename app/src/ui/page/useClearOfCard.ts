import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
import { caretRect, fieldCaretRect, scrollToCaret } from '../../page/caret'
import type { Editor } from '../../page/editor'

/** Between the card and the bar under it (styles.css, `.line.surface`). */
const GAP = 12

interface Options {
  screen: RefObject<HTMLElement | null>
  scroller: RefObject<HTMLElement | null>
  flow: RefObject<HTMLElement | null>
  head: RefObject<HTMLElement | null>
  writingBar: RefObject<HTMLElement | null>
  /** The editor, read when it is needed. */
  editor: RefObject<Editor | null>
  keyboard: boolean
  /** What the line at the foot goes by: each time one of these changes, a card may have come. */
  writer: string
  failed: boolean
  line: string | null
  note: string | null
  /** The phone's tools bar is open, which lifts the line. */
  tools: boolean
}

/**
 * With the phone's keyboard up, the line being written stands clear of the writing bar and of a card over it
 * (DESIGN.md, Lines at the page's foot). Returns what slides the page for a caret, called as the writer types
 * and as the keyboard comes up; a card that comes slides it by itself. One that goes moves nothing.
 *
 * In a window smaller than the page it is the window that scrolls, and the line being written stays in sight in it as
 * the writer types and moves the caret. There a plain line stands on a strip with a fade over it (styles.css, `.foot-strip`):
 * the line being written stands clear of that in the same way.
 */
export function useClearOfCard({ screen, scroller, flow, head, writingBar, editor, keyboard, writer, failed, line, note, tools }: Options): {
  keepClear(caret: DOMRect | null): void
  /** The caret in a title, under a card or by a strip. Null in the text, and with neither: the page then stays where it is. */
  inTitle(): DOMRect | null
  /** The caret in the text, or in a title as above. Null when nothing is being written. */
  beingWritten(): DOMRect | null
  /** The page was laid out again, or the text took the focus, with a plain line there: the line being written is cleared as if it had just come. */
  again(): void
} {
  /** How much further the page can slide, for its last line to clear the card, in px. */
  const room = useRef(0)
  /** The same, for the window and a plain line's strip. */
  const windowRoom = useRef(0)

  const cardNow = (): HTMLElement | null => (keyboard ? (screen.current?.querySelector<HTMLElement>('.line.surface') ?? null) : null)

  /** The strip under a plain line, where the window is smaller than the page. */
  const stripNow = (): HTMLElement | null => {
    const strip = keyboard ? null : screen.current?.querySelector<HTMLElement>('.foot-strip')
    return strip?.offsetHeight ? strip : null
  }

  function inTitle(): DOMRect | null {
    const field = document.activeElement
    if (!(cardNow() ?? stripNow()) || editor.current?.view.hasFocus() || !(field instanceof HTMLElement)) return null
    return flow.current?.contains(field) ? fieldCaretRect(field) : null
  }

  function beingWritten(): DOMRect | null {
    const view = editor.current?.view
    return view?.hasFocus() ? caretRect(view) : inTitle()
  }

  /** The strip reaches as far up as the line, and the page can slide until its last line is clear of the fade. */
  function reach(strip: HTMLElement): void {
    const said = screen.current?.querySelector('.line.calm')
    if (!screen.current || !said) return
    const up = strip.getBoundingClientRect().bottom - said.getBoundingClientRect().top
    strip.style.setProperty('--line-reach', `${Math.ceil(up) + 2}px`)
    // The text already ends this far above the page's foot.
    const under = Number.parseFloat(screen.current.style.getPropertyValue('--bottom')) || 0
    // Never less while the line is there, as with a card.
    windowRoom.current = Math.max(windowRoom.current, Math.ceil(strip.offsetHeight - under))
    screen.current.style.setProperty('--line-room', `${windowRoom.current}px`)
  }

  /** The room goes with the line, unless the page stands in it: then once it is scrolled back out, so nothing falls back. */
  function tidy(): void {
    const root = document.scrollingElement
    if (!windowRoom.current || !root || stripNow()) return
    if (root.scrollTop > Math.max(0, root.scrollHeight - root.clientHeight - windowRoom.current)) return
    windowRoom.current = 0
    screen.current?.style.removeProperty('--line-room')
  }

  function again(): void {
    const strip = stripNow()
    if (!strip) {
      tidy()
      return
    }
    reach(strip)
    const caret = beingWritten()
    const top = head.current?.getBoundingClientRect().bottom ?? 0
    // A writer who scrolled away from the caret to read stays where they are.
    if (caret && caret.bottom > top && caret.top < document.documentElement.clientHeight) keepClear(caret)
  }

  function keepClear(caret: DOMRect | null): void {
    const strip = stripNow()
    if (strip) {
      scrollToCaret(caret, document.scrollingElement, head.current, strip, 0)
      return
    }
    if (!keyboard) {
      // Only a window smaller than the page scrolls.
      scrollToCaret(caret, document.scrollingElement, head.current, null)
      return
    }
    const card = cardNow()
    // Never less while the keyboard is up: a page slid into that room would fall back as the card went.
    if (card && card.offsetHeight + GAP > room.current) {
      room.current = card.offsetHeight + GAP
      scroller.current?.style.setProperty('--card-room', `${room.current}px`)
    }
    scrollToCaret(caret, scroller.current, head.current, card ?? writingBar.current)
  }

  // Before the paint, so the card never shows over the line being written.
  // biome-ignore lint/correctness/useExhaustiveDependencies: what the line at the foot says is the trigger; the rest is read as it is now.
  useLayoutEffect(() => {
    if (!keyboard) {
      room.current = 0
      scroller.current?.style.removeProperty('--card-room')
      again()
      return
    }
    tidy()
    if (!cardNow()) return
    const caret = beingWritten()
    const top = head.current?.getBoundingClientRect().bottom ?? 0
    const foot = writingBar.current?.getBoundingClientRect().top ?? 0
    // A writer who scrolled away from the caret to read stays where they are.
    keepClear(caret && caret.bottom > top && caret.top < foot ? caret : null)
  }, [keyboard, writer, failed, line, note, tools])

  const tidyNow = useRef(tidy)
  tidyNow.current = tidy
  useEffect(() => {
    const on = (): void => tidyNow.current()
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])

  return { keepClear, inTitle, beingWritten, again }
}

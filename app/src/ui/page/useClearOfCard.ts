import { type RefObject, useLayoutEffect, useRef } from 'react'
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
}

/**
 * With the phone's keyboard up, the line being written stands clear of the writing bar and of a card over it
 * (DESIGN.md, Lines at the page's foot). Returns what slides the page for a caret, called as the writer types
 * and as the keyboard comes up; a card that comes slides it by itself. One that goes moves nothing.
 */
export function useClearOfCard({ screen, scroller, flow, head, writingBar, editor, keyboard, writer, failed, line, note }: Options): {
  keepClear(caret: DOMRect | null): void
  /** The caret in a title, under a card. Null in the text, and with no card: the page then stays where it is. */
  inTitle(): DOMRect | null
  /** The caret in the text, or in a title as above. Null when nothing is being written. */
  beingWritten(): DOMRect | null
} {
  /** How much further the page can slide, for its last line to clear the card, in px. */
  const room = useRef(0)

  const cardNow = (): HTMLElement | null => (keyboard ? (screen.current?.querySelector<HTMLElement>('.line.surface') ?? null) : null)

  function inTitle(): DOMRect | null {
    const field = document.activeElement
    if (!cardNow() || editor.current?.view.hasFocus() || !(field instanceof HTMLElement)) return null
    return flow.current?.contains(field) ? fieldCaretRect(field) : null
  }

  function beingWritten(): DOMRect | null {
    const view = editor.current?.view
    return view?.hasFocus() ? caretRect(view) : inTitle()
  }

  function keepClear(caret: DOMRect | null): void {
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
      return
    }
    if (!cardNow()) return
    const caret = beingWritten()
    const top = head.current?.getBoundingClientRect().bottom ?? 0
    const foot = writingBar.current?.getBoundingClientRect().top ?? 0
    // A writer who scrolled away from the caret to read stays where they are.
    keepClear(caret && caret.bottom > top && caret.top < foot ? caret : null)
  }, [keyboard, writer, failed, line, note])

  return { keepClear, inTitle, beingWritten }
}

import { useRef } from 'react'
import type { Piece } from '../../domain/model'
import { type Deps, type Removed, removeChapter } from '../../domain/pieces'
import type { Editor } from '../../page/editor'
import { forgetChapter, keepUndo } from '../../page/undoMemory'
import { settledWithin } from '../app/settled'
import { type Unsaved, unsaved } from '../stores/unsaved'
import { reshapeHeld } from './reshapeHeld'
import type { Saving } from './saving'

/** How long a removal waits for a page still closing, which may hold that chapter's last words. */
const CLOSING_WAIT = 1500

/** What a page has put aside for a chapter: any of it not blank keeps the chapter. */
export function heldIn(kept: Unsaved): string[] {
  return [kept.markdown, kept.title ?? '', kept.bookTitle ?? '', kept.subtitle ?? '']
}

/** What every page, in any window, has put aside for a chapter. */
const heldFor = (sectionId: string): string[] => unsaved.of(sectionId).flatMap(heldIn)

interface Options {
  deps: Deps
  pieceId: string
  sectionId: string
  /** The book as it stands now. */
  outline(): Piece
  /** The pages closed before this one: settled once none of them can write any more. */
  closing(): Promise<void>
  editor: Editor | null
  saving: Saving | null
  keyboard: boolean
  /** Settles what is put aside for a section, as far as it can be. */
  settle(sectionIds?: string[]): Promise<void>
  onRemovedHere(removed: Removed, writing: boolean): void
  /** Another chapter left the book: the page stays. */
  onRemoved(piece: Piece): void
  /** The chapter on the page became the first, so it opens again with the title page, with `content` as its text. */
  onReopen(piece: Piece, content: string): void
}

/**
 * Takes an empty chapter out of the book (DESIGN.md, Books and chapters). A chapter that turns out to hold
 * something stays, and nothing is said: the words are what matter, and they are kept.
 */
export function useRemoveChapter(o: Options): (chosen: string) => Promise<void> {
  const { deps, pieceId, sectionId, editor, saving, keyboard, settle } = o
  /** A removal is running: a second press waits for nothing and does nothing. */
  const running = useRef(false)

  async function removeHere(): Promise<void> {
    if (!editor || !saving) return
    const writing = editor.view.hasFocus() || keyboard
    let back: Removed | undefined
    const done = await reshapeHeld(editor, saving, keyboard, async (whole) => {
      // Here, past the wait: a closing save that failed leaves its words put aside as it ends. What can be settled is,
      // and what is left stops the removal while any of it is not blank.
      // All of it, for any chapter: the one that opens next is read in the same transaction, and starts from nothing put aside.
      await settle()
      back = await removeChapter(deps, pieceId, { sectionId, held: [whole, ...heldFor(sectionId)] })
      return back?.piece
    })
    if (done && back) {
      gone(sectionId)
      o.onRemovedHere(back, writing)
      return
    }
    // The text stays as it is, and the writer stays in it.
    if (writing) editor.focus()
  }

  async function removeOther(chosen: string): Promise<void> {
    if (!saving || saving.sealed()) return
    // A closing save landing afterwards would write the chapter back; one that fails leaves its words in the journal.
    if (!(await settledWithin(o.closing(), CLOSING_WAIT))) return
    const { sections } = o.outline()
    // First, so the place kept for this page is counted as it is laid out now.
    await saving.flush().catch(() => {})
    // Past the waits: another window may have taken the piece.
    if (saving.readOnly()) return
    const remove = async (): Promise<Removed | undefined> => {
      await settle([chosen])
      return removeChapter(deps, pieceId, { sectionId: chosen, held: heldFor(chosen) })
    }
    if (sections[0]?.sectionId === chosen && sections[1]?.sectionId === sectionId) await removeBeforeHere(chosen, remove)
    else {
      const back = await remove().catch(() => undefined)
      if (!back) return
      gone(chosen)
      o.onRemoved(back.piece)
    }
  }

  /**
   * The chapter on the page becomes the first, and its page, laid out without the title page, opens again. The text
   * is held as for a split: a key pressed while it reopens would be stored after the new page read its text.
   */
  async function removeBeforeHere(chosen: string, remove: () => Promise<Removed | undefined>): Promise<void> {
    if (!editor || !saving) return
    const inText = editor.view.hasFocus()
    let piece: Piece | undefined
    let text = ''
    const done = await reshapeHeld(editor, saving, keyboard, async (whole) => {
      piece = (await remove())?.piece
      text = whole
      return piece
    })
    if (done && piece) {
      gone(chosen)
      // Its text is what it was, so its undo goes on; a sealed page keeps none as it closes.
      keepUndo(sectionId, editor.view.state)
      o.onReopen(piece, text)
      return
    }
    if (inText) editor.focus()
  }

  /** Nothing put aside for it is dropped: words that arrive for it meanwhile still bring it back (0020). */
  function gone(chosen: string): void {
    forgetChapter(chosen)
  }

  return async (chosen) => {
    if (running.current) return
    running.current = true
    try {
      await (chosen === sectionId ? removeHere() : removeOther(chosen))
    } finally {
      running.current = false
    }
  }
}

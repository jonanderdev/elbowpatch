import { useRef } from 'react'
import type { Piece } from '../../domain/model'
import { type Deps, type Removed, removeChapter } from '../../domain/pieces'
import type { Editor } from '../../page/editor'
import { forgetChapter, keepUndo } from '../../page/undoMemory'
import { settledWithin } from '../app/settled'
import { type ToSay, toSay } from '../stores/toSay'
import { type Unsaved, unsaved } from '../stores/unsaved'
import { reshapeHeld } from './reshapeHeld'
import type { Saving } from './saving'

/** How long a removal waits for a page still closing, which may hold that chapter's last words. */
const CLOSING_WAIT = 1500

/** What a page has put aside for a chapter: any of it not blank keeps the chapter. */
export function heldIn(kept: Unsaved): string[] {
  return [kept.markdown, kept.title ?? '', kept.bookTitle ?? '', kept.subtitle ?? '']
}

/**
 * The chapters something not blank waits for, or whose page has yet to say that other words were kept: Contents offers
 * none of them for removal. Never an odd entry, which stops nothing (0020).
 */
export function heldFor(waiting: Unsaved[], unsaid: ToSay[] = []): ReadonlySet<string> {
  const held = waiting.filter((u) => !u.odd && heldIn(u).some((text) => text.trim()))
  return new Set([...held, ...unsaid.filter((t) => t.what === 'kept')].map((u) => u.sectionId))
}

/**
 * Takes an empty chapter out of the book, looking first at what every page, in any window, has put aside for it:
 * what can be settled is, so it is the chapter's text or a moment, and while any of the rest is not blank the chapter
 * stays. So it does while other words of it were kept and no page has said so. `held`: what its own page holds. Nothing put aside is dropped here: words that arrive for the chapter once
 * it has left still bring it back (0020). `all`: everything put aside is settled, for any chapter.
 */
export async function removeSettled(
  deps: Deps,
  pieceId: string,
  sectionId: string,
  settle: (sectionIds?: string[]) => Promise<void>,
  held: string[] = [],
  all = false,
): Promise<Removed | undefined> {
  await settle(all ? undefined : [sectionId])
  if (toSay.keptUnsaid(sectionId)) return undefined
  return removeChapter(deps, pieceId, { sectionId, held: [...held, ...unsaved.toSettle(sectionId).flatMap(heldIn)] })
}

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
      // Here, past the wait: a closing save that failed leaves its words put aside as it ends. All of it is settled,
      // for any chapter: the one that opens next is read in the same transaction, and starts from nothing put aside.
      back = await removeSettled(deps, pieceId, sectionId, settle, [whole], true)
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
    // A closing save landing afterwards would write the chapter back; one that fails leaves its words put aside.
    if (!(await settledWithin(o.closing(), CLOSING_WAIT))) return
    const { sections } = o.outline()
    // First, so the place kept for this page is counted as it is laid out now.
    await saving.flush().catch(() => {})
    // Past the waits: another window may have taken the piece.
    if (saving.readOnly()) return
    const remove = (): Promise<Removed | undefined> => removeSettled(deps, pieceId, chosen, settle)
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

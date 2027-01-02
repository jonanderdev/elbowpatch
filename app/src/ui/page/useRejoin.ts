import { useRef } from 'react'
import type { Piece } from '../../domain/model'
import { type ChapterRejoin, type Deps, type Rejoined, rejoinChapter, storedSection } from '../../domain/pieces'
import type { Editor } from '../../page/editor'
import { forgetSplit, type Split, splitOf } from '../../page/undoMemory'
import { toSay } from '../stores/toSay'
import { unsaved } from '../stores/unsaved'
import { reshapeHeld } from './reshapeHeld'
import type { Saving } from './saving'

/**
 * Puts a chapter back onto the one before it, once the page that holds it has stored it. Words put aside for the chapter
 * it joins reach that one first, as its text or a moment: while they cannot, the joined text would shut them out.
 * Declined, with nothing changed, while other words of the chapter going back were kept and no page has said so, and
 * when it holds other words than the page: gone from the book, they would be out of the writer's sight (0020).
 */
export async function rejoinSettled(
  deps: Deps,
  pieceId: string,
  rejoin: ChapterRejoin,
  settle: (sectionIds: string[]) => Promise<void>,
): Promise<Rejoined | undefined> {
  await settle([rejoin.into])
  if (unsaved.toSettle(rejoin.into).length > 0) throw new Error('The chapter it joins has words not stored yet.')
  const { working } = await storedSection(deps, pieceId, rejoin.sectionId)
  if (toSay.keptUnsaid(rejoin.sectionId) || (working && working.content !== rejoin.whole)) return undefined
  return rejoinChapter(deps, pieceId, rejoin)
}

interface Options {
  deps: Deps
  pieceId: string
  sectionId: string
  /** A book, in the window that writes it. */
  writes: boolean
  /** The chapter right before this one, as the book stands now. */
  chapterBefore(): string | undefined
  editor: Editor | null
  saving: Saving | null
  keyboard: boolean
  /** Settles what is put aside for a section, as far as it can be. */
  settle(sectionIds: string[]): Promise<void>
  onRejoined(piece: Piece, sectionId: string, content: string): void
}

/**
 * Undo past the start of a chapter born of a split (0003). The function it returns is called when undo
 * has no step left, in the text or in the title; true when that puts the chapter back onto the one before it.
 */
export function useRejoin({ deps, pieceId, sectionId, writes, chapterBefore, editor, saving, keyboard, settle, onRejoined }: Options): () => boolean {
  /** A rejoin is running: a second undo waits for nothing and does nothing. */
  const running = useRef(false)

  async function rejoin(split: Split): Promise<void> {
    if (!editor || !saving) return
    running.current = true
    const inText = editor.view.hasFocus()
    let back: Rejoined | undefined
    const done = await reshapeHeld(
      editor,
      saving,
      keyboard,
      async (whole) => {
        // Here, past the wait: a closing save that failed leaves its words put aside as it ends.
        back = await rejoinSettled(deps, pieceId, { sectionId, into: split.into, whole, seam: split.seam }, settle)
        return back?.piece
      },
      undefined,
      true,
    )
    if (done && back) {
      forgetSplit(sectionId)
      onRejoined(back.piece, back.sectionId, back.content)
      return
    }
    // The text stays as it is, and the writer stays in it.
    running.current = false
    if (inText) editor.focus()
  }

  return () => {
    if (!writes || !editor || !saving) return false
    const split = splitOf(sectionId, editor.markdown())
    // A chapter added between them since: the words have nowhere that is theirs to go back to.
    if (!split || chapterBefore() !== split.into) return false
    if (!running.current) void rejoin(split)
    return true
  }
}

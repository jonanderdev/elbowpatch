import { useRef } from 'react'
import { type ChapterJoin, type Deps, type Joined, joinChapter, storedSection } from '../../domain/pieces'
import type { Editor } from '../../page/editor'
import { backspace } from '../../page/heldBackspace'
import { forgetChapter } from '../../page/undoMemory'
import { toSay } from '../stores/toSay'
import { unsaved } from '../stores/unsaved'
import { reshapeHeld } from './reshapeHeld'
import type { Saving } from './saving'

/**
 * Joins a chapter to the one before it, once the page that holds it has stored it (0003). What is put aside for either
 * chapter is settled first, as its text or a moment. Declined, with nothing changed and nothing said, while any of it
 * still waits, while other words are stored for the chapter than its page holds, and while other words of it were kept
 * and no page has said so: gone from the book, they would be out of the writer's sight (0020).
 */
export async function joinSettled(
  deps: Deps,
  pieceId: string,
  join: ChapterJoin,
  settle: (sectionIds: string[]) => Promise<void>,
): Promise<Joined | undefined> {
  await settle([join.into, join.sectionId])
  if (unsaved.toSettle(join.into).length > 0 || unsaved.toSettle(join.sectionId).length > 0) return undefined
  const { working } = await storedSection(deps, pieceId, join.sectionId)
  if (toSay.keptUnsaid(join.sectionId) || (working && working.content !== join.whole)) return undefined
  return joinChapter(deps, pieceId, join)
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
  onJoined(joined: Joined): void
}

/**
 * Backspace at the very start of a chapter's text (DESIGN.md, Books and chapters). The function it returns is called
 * for a new press there; true when the chapter has one before it to go onto, so the key is answered.
 */
export function useJoin({ deps, pieceId, sectionId, writes, chapterBefore, editor, saving, keyboard, settle, onJoined }: Options): () => boolean {
  /** A join is running: a second press waits for nothing and does nothing. */
  const running = useRef(false)

  async function join(into: string): Promise<void> {
    if (!editor || !saving) return
    running.current = true
    let back: Joined | undefined
    // The text cannot change from here, so what is stored is what was joined. What is typed while it runs waits.
    const done = await reshapeHeld(
      editor,
      saving,
      keyboard,
      async (whole) => {
        // Here, past the wait: a closing save that failed leaves its words put aside as it ends.
        back = await joinSettled(deps, pieceId, { sectionId, into, whole }, settle)
        return back?.piece
      },
      undefined,
      true,
    )
    if (done && back) {
      forgetChapter(sectionId)
      // The key may still be down: it deletes nothing in the chapter that opens.
      backspace.joined()
      onJoined(back)
      return
    }
    // The text stays as it is, and the writer stays in it.
    running.current = false
    editor.focus()
  }

  return () => {
    if (!writes || !editor || !saving) return false
    const into = chapterBefore()
    if (!into) return false
    if (!running.current) void join(into)
    return true
  }
}

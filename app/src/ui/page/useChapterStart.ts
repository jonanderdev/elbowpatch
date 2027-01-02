import { type RefObject, useRef } from 'react'
import type { Piece } from '../../domain/model'
import { type Deps, startChapterAt } from '../../domain/pieces'
import type { Editor } from '../../page/editor'
import { type Halves, halvesAt, halvesAtLine, lineGone, withoutLine } from '../../page/split'
import { rememberSplit } from '../../page/undoMemory'
import { unsaved } from '../stores/unsaved'
import { caretToFieldEnd, fillField } from './fields'
import { reshapeHeld } from './reshapeHeld'
import type { Saving } from './saving'

interface Options {
  deps: Deps
  pieceId: string
  sectionId: string
  /** A book, in the window that writes it: anywhere else `# ` is ordinary text. */
  writes: boolean
  editor: Editor | null
  saving: Saving | null
  title: RefObject<HTMLHeadingElement | null>
  keyboard: boolean
  /** Settles what is put aside for a section, as far as it can be. */
  settle(sectionIds: string[]): Promise<void>
  /** The caret is at the very end of the text: a new, empty chapter right after this one. */
  onAddAfter(): void
  onStarted(piece: Piece, sectionId: string, content: string): void
}

/**
 * One rule for where a chapter starts (DESIGN.md, Control). `here` is §, at the caret or the start of
 * a selection; `line` is a `# ` just typed. Both end in a split, unless the point is at an end of the text.
 */
export function useChapterStart({ deps, pieceId, sectionId, writes, editor, saving, title, keyboard, settle, onAddAfter, onStarted }: Options): {
  here(): void
  line(at: number): void
} {
  /** A split is running: a second press, or a `# ` typed behind it, waits for nothing and does nothing. */
  const splitting = useRef(false)

  function toTitle(): void {
    const field = title.current
    if (!field) return
    field.focus()
    caretToFieldEnd(field)
  }

  async function split(halves: Halves): Promise<void> {
    if (!editor || !saving || splitting.current) return
    splitting.current = true
    const newSectionId = deps.ids.next()
    let piece: Piece | undefined
    // The text cannot change from here, so the halves stay true to it. What is typed while it runs waits.
    // Words another page put aside for this chapter reach it first, as its text or a moment: split under them, they
    // would land on half of what they were written from. While they cannot be settled, the text stays whole.
    const done = await reshapeHeld(
      editor,
      saving,
      keyboard,
      async (whole) => {
        if (unsaved.toSettle(sectionId).length > 0) throw new Error('The chapter has words not stored yet.')
        piece = await startChapterAt(deps, pieceId, { sectionId, whole, ...halves, newSectionId })
        return piece
      },
      () => settle([sectionId]),
      true,
    )
    if (done && piece) {
      rememberSplit(newSectionId, { into: sectionId, after: halves.after, seam: halves.seam })
      onStarted(piece, newSectionId, halves.after)
      return
    }
    // The text stays as it is, and the writer stays in it.
    splitting.current = false
    editor.focus()
  }

  function here(): void {
    if (!editor) return
    const { doc, selection } = editor.view.state
    const halves = halvesAt(doc, selection.from)
    if (!halves.before.trim()) toTitle()
    else if (!halves.after.trim()) onAddAfter()
    else void split(halves)
  }

  /** A `# ` line at the very start of the text goes into an empty title. Under a title, it stays text. */
  function lineToTitle(at: number, text: string): void {
    if (!editor || title.current?.textContent) return
    editor.view.dispatch(lineGone(editor.view.state, at))
    const field = title.current
    if (!field) return
    field.focus()
    fillField(field, text)
    caretToFieldEnd(field)
  }

  function line(at: number): void {
    if (!writes || !editor) return
    const halves = halvesAtLine(editor.view.state.doc, at)
    if (!halves.before.trim()) lineToTitle(at, halves.title)
    else if (halves.title || halves.after.trim()) void split(halves)
    else {
      // Nothing to move and nothing to name: as § at the end, with the `# ` taken back.
      editor.view.dispatch(withoutLine(editor.view.state, at))
      onAddAfter()
    }
  }

  return { here, line }
}

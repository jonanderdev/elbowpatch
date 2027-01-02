import { type RefObject, useEffect, useRef } from 'react'
import type { TitleField } from '../../domain/model'
import type { Editor } from '../../page/editor'
import { caretToFieldEnd, fieldOf, type Opened, type TitleRefs } from './fields'
import { typeWaited } from './lettersMeanwhile'
import type { Saving } from './saving'

/**
 * iOS raises the keyboard only for a focus inside the tap itself, and a new piece's title is focused
 * later, once its page is laid out. Called from the tap that starts it, a stand-in field takes the
 * focus and the keyboard, and hands both on when the title takes the focus. Touch screens only.
 */
export function raiseKeyboard(): void {
  if (!matchMedia('(pointer: coarse)').matches) return
  const stand = document.createElement('input')
  stand.setAttribute('aria-hidden', 'true')
  stand.tabIndex = -1
  // 16px, so iOS does not zoom to it.
  stand.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0'
  document.body.append(stand)
  const done = (): void => stand.remove()
  stand.addEventListener('blur', done, { once: true })
  stand.focus()
  // Nothing took the focus on (a page opened read only): the keyboard goes down again.
  setTimeout(() => stand.blur(), 1500)
}

interface Options {
  opened: Opened
  editor: Editor | null
  saving: Saving | null
  titles: TitleRefs
  /** The library shows over the page. */
  covered: boolean
  readOnly: boolean
  titlePage: boolean
  titleEditable: boolean
  /** What takes the focus when a chapter opens with no caret, so a keyboard is not left on nothing. */
  noCaret(): HTMLElement | null
}

/** Where the writer is writing: the text, or a title field. */
export type Writing = 'text' | TitleField

/**
 * Where the caret goes when the page shows (DESIGN.md, Behaviour):
 * - a new piece: its title (its name on a title page; the text, in a journal);
 * - a piece left while writing, reopened or back from the library: the caret where it was, or at the end of the title it was in;
 * - a journal opened on a new day, its page still empty: the text;
 * - a piece left while reading: nowhere, the page opens on their place;
 * - a chapter chosen in Contents or turned to: the text, as a turn does; on a phone only if they were writing.
 * On a phone the caret waits for a tap, so the keyboard does not cover the page unasked.
 *
 * Going to the library keeps a moment. Returns `leaving()`, for the Library button to call first:
 * it remembers whether the writer was writing, since the library takes the focus away. And `writingBehind`,
 * for the page to set when the library takes it however it was reached (the Back button): they were writing.
 */
export function useFocusOnOpen({ opened, editor, saving, titles, covered, readOnly, titlePage, titleEditable, noCaret }: Options): {
  leaving(): void
  writing(): Writing | null
  writingBehind: RefObject<Writing | null>
} {
  const firstCover = useRef(true)
  const writingBehind = useRef<Writing | null>(null)
  // The caret was placed for this opening (the page is remounted per section, so once per mount).
  const placed = useRef(false)

  const writingNow = (): Writing | null => (editor?.view.hasFocus() ? 'text' : (fieldOf(document.activeElement, titles) ?? null))
  const caretTo = (where: Writing): void => {
    // A journal opened again lands on today, never on its title page (useOpenAtPlace).
    const field = where === 'text' || opened.piece.kind === 'journal' ? null : titles[where].current
    if (field) {
      field.focus()
      caretToFieldEnd(field)
    } else editor?.focus()
  }

  // On covering and uncovering, and once the editor and saving exist.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the rest is this page's, fixed while it is open.
  useEffect(() => {
    // Nothing to do until the section's editor and saving exist (just after the first render).
    if (!editor || !saving) return
    const first = firstCover.current
    firstCover.current = false
    // Safari answers nothing to a page being reloaded, and an effect that throws there runs again without end: the
    // reload would never finish.
    const desktop = matchMedia('(pointer: fine)')?.matches
    if (covered) {
      // At launch the last piece is laid out behind the library: nothing to save yet, and its place must stay.
      if (!first) void saving.flush()
      return
    }
    if (opened.at && !placed.current) {
      placed.current = true
      if (!readOnly && (opened.writing || desktop)) {
        editor.focus()
        // Letters typed while the chapter was joined to this one stand at the join.
        typeWaited(editor)
      } else noCaret()?.focus()
      return
    }
    if (readOnly) return
    if (writingBehind.current) {
      const where = writingBehind.current
      writingBehind.current = null
      if (desktop) caretTo(where)
      return
    }
    if (placed.current) return
    placed.current = true
    if (opened.fresh) {
      if (titlePage) {
        const name = titles.bookTitle.current
        name?.focus()
        // A new journal is called "Journal": selected, so typing names it.
        if (name && opened.piece.kind === 'journal') getSelection()?.selectAllChildren(name)
      } else if (titleEditable) {
        const title = titles.title.current
        title?.focus()
        // A title from a `# ` line: the caret after its words.
        if (title?.textContent) caretToFieldEnd(title)
      } else editor.focus()
      // Letters typed while the chapter was split off stand in its title, after any words it was given.
      typeWaited(editor)
      return
    }
    const place = opened.piece.place
    if (!desktop) return
    if (place?.sectionId === opened.sectionId) {
      if (place.caret) caretTo(place.field ?? 'text')
    } else if (opened.piece.kind === 'journal' && !editor.view.state.doc.textContent) editor.focus()
  }, [covered, readOnly, editor, saving])

  return {
    leaving() {
      writingBehind.current = writingNow()
    },
    writing: () => writingNow() ?? writingBehind.current,
    writingBehind,
  }
}

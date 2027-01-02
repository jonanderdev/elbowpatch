// The page's title fields: an essay's title or a chapter's (a journal day's date, not editable),
// and on a book's or journal's title page its name and subtitle. They are uncontrolled
// contentEditable elements, filled each time a section opens and read when saving.

import type { RefObject } from 'react'
import type { Piece, TitleField } from '../../domain/model'
import { nameOver, printOf } from '../../domain/savePage'
import { dayTitle } from '../../domain/words'
import type { Passage } from '../../page/passage'
import { nameIn, type Unsaved, unsaved } from '../stores/unsaved'
import { type FieldHistory, fieldHistory } from './fieldHistory'

/**
 * Where a section opens when the writer goes to it: its opening page, from Contents; its opening
 * page turned on to, which takes the caret along as any turn does; its last page, turned back to; or
 * the join, where undo or Backspace has just put the next chapter back onto its end.
 */
export type OpenAt = 'opening' | 'turned-on' | 'last' | 'join'

/** A section of a piece, open on the page. */
export interface Opened {
  piece: Piece
  sectionId: string
  content: string
  /** When this section's text was last stored: kept words newer than this start the page. */
  updatedAt?: number
  /** Just made: the title takes the caret. */
  fresh?: boolean
  /** Which reading from storage this is: the page starts over for each. */
  readAt: number
  /** Chosen, not returned to: it opens here rather than at the writer's place, and their place follows. */
  at?: OpenAt
  /** The writer was in the text when they went there: the caret goes with them. */
  writing?: boolean
  /** Words brought back from the Time Machine: the page puts them in once, as its own paragraph, whenever this changes. */
  bringing?: Bringing
  /** Words put aside for this section, written from what is stored: the page starts from them (`startsFrom`). */
  aside?: Unsaved
  /** A calm line the page opens with, at its foot for a few seconds ("A copy of Sunday evening, kept as a new essay."). */
  line?: string
  /** Said once to a screen reader as the page opens, and shown nowhere ("Joined to the chapter before."). */
  say?: string
}

/** A passage brought back from a moment of the section. */
export interface Bringing {
  passage: Passage
  /** The moment it was read at, in the middle of a sentence ("yesterday evening, 21:10"). */
  from: string
}

export interface TitleFields {
  title: HTMLElement | null
  bookTitle: HTMLElement | null
  subtitle: HTMLElement | null
}

/** The same fields as refs, as the page holds them. */
export interface TitleRefs {
  title: RefObject<HTMLHeadingElement | null>
  bookTitle: RefObject<HTMLHeadingElement | null>
  subtitle: RefObject<HTMLParagraphElement | null>
}

/** Which of the page's title fields this is, if any. */
export function fieldOf(el: EventTarget | null, titles: TitleRefs): TitleField | undefined {
  if (!el) return undefined
  if (el === titles.title.current) return 'title'
  if (el === titles.bookTitle.current) return 'bookTitle'
  return el === titles.subtitle.current ? 'subtitle' : undefined
}

/** The section's title as stored: an essay's own, a chapter's, or a journal day's date. */
export function titleOf(opened: Opened): string {
  const { piece, sectionId } = opened
  if (piece.kind === 'essay') return piece.title
  const section = piece.sections.find((s) => s.sectionId === sectionId)
  return piece.kind === 'journal' ? dayTitle(section?.title ?? '') : (section?.title ?? '')
}

/** The words put aside that this page starts from, if any. */
export const keptFor = (opened: Opened): Unsaved | undefined => opened.aside

/**
 * Words put aside for a section just read that were written from what is stored: its page starts from them, the
 * newest first. One left by the version before does not say, and goes by its date, as it did then. Never one of a
 * page still open in another window, which is left to it.
 */
export function startsFrom(read: Pick<Opened, 'piece' | 'sectionId' | 'content' | 'updatedAt'>, openElsewhere: ReadonlySet<string>): Unsaved | undefined {
  const stored = printOf(read.content)
  return unsaved
    .waitingIn(read.piece, read.sectionId)
    .filter((u) => !u.page || !openElsewhere.has(u.page))
    .find((u) => (u.from ? u.from.some((from) => 'print' in from && from.print === stored) : u.at > (read.updatedAt ?? 0)))
}

/** Each title field's history, from the text it was filled with. */
const histories = new WeakMap<HTMLElement, FieldHistory>()

/** Fills the fields with the titles as stored (or as kept, when newer). Returns the section's title. */
export function fillTitleFields(opened: Opened, fields: TitleFields): string {
  const kept = keptFor(opened)
  // A name that waits with the words is shown only over one it was written from, as it would be stored (0020).
  const name = nameOver(opened.piece.title, kept && nameIn(kept))
  const title = opened.piece.kind === 'essay' ? name : (kept?.title ?? titleOf(opened))
  if (fields.title) fields.title.textContent = title
  if (fields.bookTitle) fields.bookTitle.textContent = name
  if (fields.subtitle) fields.subtitle.textContent = kept?.subtitle ?? opened.piece.subtitle ?? ''
  for (const el of [fields.title, fields.bookTitle, fields.subtitle]) {
    if (!el) continue
    emptied(el)
    histories.set(el, fieldHistory(el.textContent ?? ''))
  }
  return title
}

/**
 * Puts a name given elsewhere in its field, with nothing typed there to undo. A caret in it stays: at the end if it
 * was there, else as many letters in.
 */
export function fillName(el: HTMLElement, name: string): void {
  const selection = document.activeElement === el ? getSelection() : null
  let caret: number | undefined
  if (selection?.focusNode && el.contains(selection.focusNode)) {
    const before = document.createRange()
    before.setStart(el, 0)
    before.setEnd(selection.focusNode, selection.focusOffset)
    const at = before.toString().length
    caret = at === el.textContent?.length ? name.length : Math.min(at, name.length)
  }
  el.textContent = name
  emptied(el)
  histories.set(el, fieldHistory(name))
  if (caret !== undefined) selection?.collapse(name ? el.firstChild : el, caret)
}

/**
 * An empty field holds one <br> and says so in data-empty, which shows its placeholder.
 * Without the <br>, Firefox puts the caret at the line's left edge, not where centred words start.
 */
export function emptied(el: HTMLElement): void {
  const empty = el.textContent === ''
  if (empty && !(el.childNodes.length === 1 && el.firstChild?.nodeName === 'BR')) el.replaceChildren(document.createElement('br'))
  el.toggleAttribute('data-empty', empty)
}

/** After any change to a field's text: its placeholder and its history keep up. */
export function fieldChanged(el: HTMLElement, at: number): void {
  emptied(el)
  histories.get(el)?.note(el.textContent ?? '', at)
}

/** The caret at the end of a field that has the focus. */
export function caretToFieldEnd(el: HTMLElement): void {
  const selection = getSelection()
  selection?.selectAllChildren(el)
  selection?.collapseToEnd()
}

/** Writes a field's text as if it were typed, so the page sees and saves it. */
export function fillField(el: HTMLElement, text: string): void {
  el.textContent = text
  el.dispatchEvent(new InputEvent('input', { bubbles: true }))
}

/** How many letters into a field its caret is; at its end, when the caret is not in it. */
export function caretInField(el: HTMLElement): number {
  const selection = getSelection()
  if (!selection?.anchorNode || !el.contains(selection.anchorNode)) return el.textContent?.length ?? 0
  const before = document.createRange()
  before.setStart(el, 0)
  // Where a selection starts: what is typed in by the app never goes over words that were there.
  const start = selection.rangeCount > 0 ? selection.getRangeAt(0) : null
  before.setEnd(start?.startContainer ?? selection.anchorNode, start?.startOffset ?? selection.anchorOffset)
  return before.toString().length
}

/** The caret that many letters into a field that has the focus. */
export function caretToField(el: HTMLElement, at: number): void {
  const text = el.firstChild?.nodeType === Node.TEXT_NODE ? el.firstChild : null
  if (text && el.childNodes.length === 1) getSelection()?.collapse(text, Math.min(at, text.textContent?.length ?? 0))
  else caretToFieldEnd(el)
}

/**
 * Types into a field that has the focus, at its caret, as the writer would: the page sees and saves it. Return is the
 * field's own key, and does there what it does.
 */
export function typeInField(el: HTMLElement, text: string): void {
  if (text === '\n') {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
    return
  }
  const was = el.textContent ?? ''
  const at = caretInField(el)
  el.textContent = was.slice(0, at) + text + was.slice(at)
  caretToField(el, at + text.length)
  el.dispatchEvent(new InputEvent('input', { bubbles: true }))
}

/**
 * Takes a field a step back or on, and leaves the caret at its end. The change goes through the
 * field's own input, so the page sees and saves it as if it were typed. False with no step left.
 */
export function stepField(el: HTMLElement, way: 'undo' | 'redo'): boolean {
  const text = histories.get(el)?.[way]()
  if (text === null || text === undefined) return false
  fillField(el, text)
  caretToFieldEnd(el)
  return true
}

/** ⌘/Ctrl + Z and ⌘/Ctrl + Shift + Z in a field, as in the text. ⌘/Ctrl + Alt + Z is the Time Machine's. */
export function fieldUndoKeys(e: KeyboardEvent, onUndoPast?: () => void): void {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'z') return
  e.preventDefault()
  const stepped = stepField(e.currentTarget as HTMLElement, e.shiftKey ? 'redo' : 'undo')
  if (!stepped && !e.shiftKey) onUndoPast?.()
}

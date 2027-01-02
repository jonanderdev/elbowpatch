// Letters typed while a chapter is split or joined (DESIGN.md, Books and chapters; docs/decisions/0003). The text
// takes no change while that runs, so what is stored stays what the page read: a field out of sight takes the focus
// and what is typed, and when the split or join ends the letters are typed in where the caret lands, or where it was
// if it was refused. A real field, so a keyboard that composes words or sends no key events is heard as any other, a
// phone's keyboard stays up, and Backspace takes back only what was typed meanwhile. The page is made anew for the
// chapter that opens, so this outlives it: one for the window.

import type { Editor } from '../../page/editor'
import { backspace } from '../../page/heldBackspace'
import { typeInField } from './fields'

/** How long the field waits, once the split or join is done, for the page that opens to take the focus from it. */
const LANDING = 1500

/** Keys that would move the caret in the field, or the focus out of it. */
const MOVES = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Tab']

let field: HTMLTextAreaElement | null = null
let letGo: ReturnType<typeof setTimeout> | undefined

/**
 * What is typed from now on waits. Only while the writer is writing, or a phone's keyboard is up: with the focus
 * elsewhere nothing can be typed, and a field given it would raise a keyboard nobody asked for. True when it waits.
 */
export function waitForLetters(keyboard: boolean): boolean {
  const writing = document.activeElement
  if (!keyboard && !(writing instanceof HTMLElement && writing.isContentEditable)) return false
  gone()
  const made = document.createElement('textarea')
  made.setAttribute('aria-hidden', 'true')
  made.tabIndex = -1
  made.spellcheck = false
  // 16px, so iOS does not zoom to it.
  made.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0;resize:none'
  // A shortcut does nothing meanwhile, and pasting never starts a chapter.
  made.addEventListener('paste', (e) => e.preventDefault())
  made.addEventListener('drop', (e) => e.preventDefault())
  made.addEventListener('keydown', (e) => {
    if (MOVES.includes(e.key)) e.preventDefault()
  })
  // The key that joined is let go here, out of the text's hearing.
  made.addEventListener('keyup', (e) => void (e.key === 'Backspace' && e.isTrusted && backspace.up()))
  document.body.append(made)
  made.focus({ preventScroll: true })
  field = made
  return true
}

/** The split or join is done: the page that opens takes the focus and the letters. Should none, the keyboard goes down again. */
export function lettersLand(): void {
  const waiting = field
  if (!waiting) return
  clearTimeout(letGo)
  letGo = setTimeout(() => field === waiting && gone(), LANDING)
}

function gone(): string {
  clearTimeout(letGo)
  const text = field?.value ?? ''
  field?.remove()
  field = null
  return text
}

/**
 * Types in what waited, where the writer now is: the text or a title field, which has the focus by now. Letter by
 * letter, as typing: a space or a Return does what it does there, and should one of them move the writer on, or start
 * another split, what is left follows them.
 */
export function typeWaited(editor: Editor | null): void {
  let rest = gone()
  while (rest) {
    const at = document.activeElement
    if (field && at === field) {
      // Another split or join has begun: what is left waits for it in turn.
      field.value += rest
      return
    }
    const letter = String.fromCodePoint(rest.codePointAt(0)!)
    rest = rest.slice(letter.length)
    if (editor && at === editor.view.dom) editor.type(letter)
    else if (at instanceof HTMLElement && at.isContentEditable) typeInField(at, letter)
    else return
  }
}

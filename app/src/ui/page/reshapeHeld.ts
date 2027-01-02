import type { Piece } from '../../domain/model'
import type { Editor } from '../../page/editor'
import { caretInField, caretToField } from './fields'
import { lettersLand, typeWaited, waitForLetters } from './lettersMeanwhile'
import type { Saving } from './saving'
import { raiseKeyboard } from './useFocusOnOpen'

/**
 * Reshapes the section with the text held still, so what is stored stays what the page read. False, with the
 * text let go again, when it was refused; on true the page is about to close, and stays held.
 *
 * `letters`: for a split or a join, what is typed meanwhile waits (lettersMeanwhile.ts). Done, the page that opens
 * types it in where its caret lands. Refused, it goes in here, where the caret was: in the text, or in a title.
 */
export async function reshapeHeld(
  editor: Editor,
  saving: Saving,
  keyboard: boolean,
  change: (whole: string) => Promise<Piece | undefined>,
  settle?: () => Promise<void>,
  letters = false,
): Promise<boolean> {
  const was = document.activeElement
  const inTitle = letters && was instanceof HTMLElement && was !== editor.view.dom && was.isContentEditable ? { field: was, at: caretInField(was) } : null
  editor.hold(true)
  const waits = letters && waitForLetters(keyboard)
  if (!letters && keyboard) raiseKeyboard()
  const done = await saving.reshape(change, settle)
  if (done) {
    lettersLand()
    return true
  }
  editor.hold(false)
  if (!waits) return false
  if (inTitle?.field.isConnected) {
    inTitle.field.focus()
    caretToField(inTitle.field, inTitle.at)
  } else editor.focus()
  typeWaited(editor)
  return false
}

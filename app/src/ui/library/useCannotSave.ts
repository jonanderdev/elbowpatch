import { useKeptNames } from '../stores/names'
import { type Unsaved, useUnsaved } from '../stores/unsaved'

/** Whether the library says "Can't save right now", and the words waiting for its *Save a copy*. */
export function useCannotSave(): { said: boolean; waiting: Unsaved[] } {
  const waiting = useUnsaved()
  const refused = useKeptNames().some((k) => k.failed && !k.copied)
  return { said: waiting.length > 0 || refused, waiting }
}

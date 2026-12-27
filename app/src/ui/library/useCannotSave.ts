import { useMemo } from 'react'
import { useKeptNames } from '../stores/names'
import { type Unsaved, unsaved, useUnsaved } from '../stores/unsaved'

/**
 * Whether the library says "Can't save right now", and the words waiting for its *Save a copy*: those storage
 * refused, never the ones put aside for the ordinary second before their save lands, in this window or another.
 */
export function useCannotSave(): { said: boolean; waiting: Unsaved[] } {
  const all = useUnsaved()
  const waiting = useMemo(() => all.filter(unsaved.said), [all])
  const refused = useKeptNames().some((k) => k.failed && !k.copied)
  return { said: waiting.length > 0 || refused, waiting }
}

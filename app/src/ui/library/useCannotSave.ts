import { useCallback, useMemo } from 'react'
import { useKeptNames } from '../stores/names'
import { copyOf, type Unsaved, unsaved, useUnsaved } from '../stores/unsaved'

/**
 * Whether the library says "Can't save right now", and its *Save a copy* for the words that wait: those storage
 * refused, those the version before left, and odd ones (0020). Never the ones put aside for the ordinary second
 * before their save lands, in this window or another.
 */
export function useCannotSave(): {
  said: boolean
  waiting: Unsaved[]
  /**
   * Hands the writer a file for each: its words under the newest name and titles their page had. They are no longer
   * said in this window, and still wait to be stored (0020).
   */
  saveCopy(download: (name: string, text: string) => void): void
} {
  const all = useUnsaved()
  const waiting = useMemo(() => all.filter(unsaved.said), [all])
  const refused = useKeptNames().some((k) => k.failed && !k.copied)
  const saveCopy = useCallback(
    (download: (name: string, text: string) => void) => {
      for (const u of waiting) {
        const file = copyOf(u)
        download(file.name, file.text)
        unsaved.copied(u)
      }
    },
    [waiting],
  )
  return { said: waiting.length > 0 || refused, waiting, saveCopy }
}

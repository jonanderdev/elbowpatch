import { useCallback, useEffect, useMemo, useRef } from 'react'
import { pieceAsMarkdown } from '../../domain/export'
import type { Piece } from '../../domain/model'
import { type Deps, openPiece } from '../../domain/pieces'
import type { download } from '../files/download'
import { named, names, useKeptNames } from '../stores/names'
import { unsaved } from '../stores/unsaved'
import { settledWithin } from './settled'
import { storeName } from './storeNames'

/** How long storage may take before the library says it cannot, and how soon it is asked again, in ms. */
const SAID_AFTER = 2000
const AGAIN = 3000

/**
 * Renaming from the library (0010). The name is kept at once, before anything that takes time, so the page may close
 * right after; then stored, and asked again until it is. Meanwhile the library shows the pieces under it. An open page
 * of the piece takes the name by itself (Page).
 */
export function useNames(o: {
  deps: Deps
  /** Not while the app starts, which stores the last session's names itself, after its words. */
  ready: boolean
  pieces: Piece[]
  /** The open page saved, and closing ones done. */
  saveFirst(): Promise<unknown>
  /** Reads the library again. */
  refresh(): Promise<void>
}): {
  pieces: Piece[]
  rename(piece: Piece, title: string): void
  /** Downloads each piece whose new name could not be stored, under that name. */
  saveCopies(hand: typeof download): Promise<void>
} {
  const now = useRef(o)
  now.current = o
  const kept = useKeptNames()

  // One after another: an older name never lands on a newer one.
  const last = useRef<Promise<void>>(Promise.resolve())
  const store = useCallback((): Promise<void> => {
    last.current = last.current.then(async () => {
      for (const name of names.all()) {
        const { deps, saveFirst, refresh } = now.current
        // A save under way may carry an older title: it lands first.
        await saveFirst().catch(() => {})
        const storing = storeName(deps, name)
        void settledWithin(storing, SAID_AFTER).then((done) => done || names.failed(name))
        if (await storing) await refresh().catch(() => {})
      }
    })
    return last.current
  }, [])

  const waiting = o.ready && kept.length > 0
  useEffect(() => {
    if (!waiting) return
    let going = false
    const again = setInterval(() => {
      if (going) return
      going = true
      void store().finally(() => {
        going = false
      })
    }, AGAIN)
    return () => clearInterval(again)
  }, [waiting, store])

  return {
    // Only a refused name shows from here: one on its way shows once stored, in its new place, as every change does.
    pieces: useMemo(() => {
      const failed = kept.filter((k) => k.failed)
      return failed.length
        ? o.pieces.map((p) => {
            const name = failed.find((k) => k.piece.id === p.id)
            return name ? named(p, name) : p
          })
        : o.pieces
    }, [o.pieces, kept]),
    rename(piece, title) {
      names.keep(piece, title)
      // A title typed on its page and not stored yet is an older one.
      unsaved.renamed(piece)
      void store()
    },
    async saveCopies(hand) {
      for (const name of names.all().filter((k) => k.failed && !k.copied)) {
        const found = await openPiece(o.deps, name.piece.id).catch(() => undefined)
        if (!found) continue
        const file = pieceAsMarkdown(named(found.piece), found.sections, unsaved.allIn(found))
        hand(file.name, file.text)
        names.copied(name)
      }
    },
  }
}

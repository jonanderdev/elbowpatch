import { type RefObject, useCallback, useEffect, useMemo, useRef } from 'react'
import { pieceAsMarkdown } from '../../domain/export'
import type { Piece } from '../../domain/model'
import { type Deps, openPiece } from '../../domain/pieces'
import { download } from '../files/download'
import type { Opened } from '../page/Page'
import { named, names, useKeptNames } from '../stores/names'
import { unsaved } from '../stores/unsaved'
import { settledWithin } from './settled'
import { storeName } from './storeNames'

/** How long storage may take before the library says it cannot, and how soon it is asked again, in ms. */
const SAID_AFTER = 2000
const AGAIN = 3000

/**
 * Renaming from the library (0010). The name is kept at once, before anything that takes time, so the page may close
 * right after; then stored, and asked again until it is. Meanwhile the library shows the pieces under it.
 */
export function useNames(o: {
  deps: Deps
  /** Not while the app starts, which stores the last session's names itself, after its words. */
  ready: boolean
  pieces: Piece[]
  /** The page behind the library, if one is open. */
  opened: Opened | null
  /** The library covers it: it can be opened again without the writer seeing it. */
  covered: boolean
  flushPage: RefObject<(() => Promise<void>) | null>
  /** Reads the library again. */
  refresh(): Promise<void>
  open(pieceId: string, sectionId: string): Promise<Opened | null>
  setOpened(next: (now: Opened | null) => Opened | null): void
}): {
  pieces: Piece[]
  rename(piece: Piece, title: string): void
  /** Downloads each piece whose new name could not be stored, under that name. */
  saveCopies(): Promise<void>
} {
  const now = useRef(o)
  now.current = o
  const kept = useKeptNames()

  // One after another: an older name never lands on a newer one.
  const last = useRef<Promise<void>>(Promise.resolve())
  const store = useCallback((): Promise<void> => {
    last.current = last.current.then(async () => {
      for (const name of names.all()) {
        const { deps, flushPage, refresh, open, setOpened } = now.current
        const behind = (): Opened | null => (now.current.opened?.piece.id === name.piece.id ? now.current.opened : null)
        // The page behind goes first: a title typed there and not stored yet is the older one.
        const page = behind()
        if (page) {
          await flushPage.current?.().catch(() => {})
          const waiting = unsaved.get(page.sectionId)
          if (waiting && (waiting.title !== null || waiting.bookTitle)) {
            names.failed(name)
            continue
          }
        }
        const storing = storeName(deps, name)
        void settledWithin(storing, SAID_AFTER).then((done) => done || names.failed(name))
        const stored = await storing
        if (stored) await refresh().catch(() => {})
        // The page behind holds the old title: open it again, or it would still show it.
        const there = behind()
        if (!there || !now.current.covered || there.piece.title === name.title || unsaved.get(there.sectionId)) continue
        const fresh = await open(there.piece.id, there.sectionId).catch(() => null)
        // Not over what was opened meanwhile.
        if (fresh) setOpened((is) => (is === there ? fresh : is))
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
      return failed.length ? o.pieces.map((p) => named(p, failed)) : o.pieces
    }, [o.pieces, kept]),
    rename(piece, title) {
      const behind = o.opened?.piece.id === piece.id ? o.opened : null
      const words = unsaved.all().filter((u) => u.pieceId === piece.id)
      const typed = words.flatMap((u) => [u.bookTitle, piece.kind === 'essay' ? u.title : null]).filter((t) => typeof t === 'string')
      names.keep(piece, title, [...typed, ...(behind ? [behind.piece.title] : [])])
      void store()
    },
    async saveCopies() {
      for (const name of names.all().filter((k) => k.failed && !k.copied)) {
        const found = await openPiece(o.deps, name.piece.id).catch(() => undefined)
        if (!found) continue
        const file = pieceAsMarkdown(named(found.piece), found.sections)
        download(file.name, file.text)
        names.copied(name)
      }
    },
  }
}

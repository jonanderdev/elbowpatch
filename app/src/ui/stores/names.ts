import { useSyncExternalStore } from 'react'
import type { Piece } from '../../domain/model'

// New names given in the library and not stored yet (0010). The name is put here at once, before the database is
// asked, since the database may not finish while a page unloads, or may refuse. One entry per piece in
// localStorage, read fresh each time, as the unsaved words are (unsaved.ts); an entry goes once its name is stored.
//
// The entry is always the newest name given to its piece: one given later, in the library or on the piece's page, in
// any window, takes its place. So it can be stored whenever that works, with no need to ask which name came last.

export interface KeptName {
  /** The piece as the library knew it. */
  piece: Piece
  title: string
  at: number
  /** Storage did not take it: the library shows the name from here, and says so. */
  failed?: boolean
  /** The writer has saved a copy: it is no longer said, and still waits to be stored. */
  copied?: boolean
}

// Not the unsaved words' own prefix, which would read these as words.
const PREFIX = 'elbowpatch.unsaved-name.'
// Private windows can refuse localStorage: then a name lives only in memory.
const memory = new Map<string, KeptName>()
const listeners = new Set<() => void>()
const pages = new Set<(kept: KeptName) => void>()
let snapshot = read()

function read(): KeptName[] {
  const out = new Map(memory)
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(PREFIX)) continue
      const kept = JSON.parse(localStorage.getItem(key) ?? 'null') as KeptName | null
      if (kept) out.set(kept.piece.id, kept)
    }
  } catch {}
  return [...out.values()]
}

function changed(): void {
  snapshot = read()
  for (const l of listeners) l()
}

function put(kept: KeptName): void {
  const id = kept.piece.id
  try {
    localStorage.setItem(PREFIX + id, JSON.stringify(kept))
    memory.delete(id)
  } catch {
    memory.set(id, kept)
    // An older name left there would come back at the next launch.
    try {
      localStorage.removeItem(PREFIX + id)
    } catch {}
  }
  changed()
  for (const p of pages) p(kept)
}

const get = (id: string): KeptName | undefined => read().find((k) => k.piece.id === id)
/** Still the name kept for its piece, and not a newer one. */
const current = (kept: KeptName): KeptName | undefined => {
  const now = get(kept.piece.id)
  return now?.title === kept.title && now.at === kept.at ? now : undefined
}

// Another window kept or stored a name.
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (!e.key?.startsWith(PREFIX)) return
    changed()
    // From the event itself: the name may be stored, and its entry gone, by now.
    if (e.newValue) for (const p of pages) p(JSON.parse(e.newValue) as KeptName)
  })

export const names = {
  /** Keeps a new name given in the library, synchronously. */
  keep(piece: Piece, title: string): void {
    put({ piece, title, at: Date.now() })
  },
  /** The writer names the piece on its page, which stores that itself: a name still waiting here gives way to it. True if one was. */
  typed(id: string, title: string): boolean {
    const now = get(id)
    if (now && now.title !== title) put({ piece: now.piece, title, at: Date.now(), ...(now.failed && { failed: true }) })
    return now !== undefined
  },
  /** The database has it. False when a newer name took its place meanwhile, which stays. */
  stored(kept: KeptName): boolean {
    if (!current(kept)) return false
    memory.delete(kept.piece.id)
    try {
      localStorage.removeItem(PREFIX + kept.piece.id)
    } catch {}
    changed()
    return true
  },
  failed(kept: KeptName): void {
    const now = current(kept)
    if (now && !now.failed) put({ ...now, failed: true })
  },
  copied(kept: KeptName): void {
    const now = current(kept)
    if (now) put({ ...now, copied: true })
  },
  get: (id: string): KeptName | undefined => get(id),
  all: (): KeptName[] => read(),
  /** Hears every name as it is given, in this window at once and in the others right after: an open page takes it. */
  onGiven(page: (kept: KeptName) => void): () => void {
    pages.add(page)
    return () => pages.delete(page)
  },
}

/** The piece under the name kept for it, if one is. */
export function named(piece: Piece, kept: KeptName | undefined = get(piece.id)): Piece {
  return kept ? { ...piece, title: kept.title } : piece
}

export function useKeptNames(): KeptName[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => snapshot,
  )
}

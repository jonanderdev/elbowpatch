import { useSyncExternalStore } from 'react'
import type { Piece } from '../../domain/model'

// New names given in the library and not stored yet (0010). The name is put here at once, before the database is
// asked, since the database may not finish while a page unloads, or may refuse. One entry per piece in
// localStorage, read fresh each time, as the unsaved words are (unsaved.ts); an entry goes once its name is stored.

export interface KeptName {
  /** The piece as the library knew it. */
  piece: Piece
  title: string
  /** The titles it had until now, stored or not: under any other one, it was renamed since. */
  older: string[]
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
}

const get = (id: string): KeptName | undefined => read().find((k) => k.piece.id === id)
/** Still the name kept for its piece, and not a newer one. */
const current = (kept: KeptName): KeptName | undefined => {
  const now = get(kept.piece.id)
  return now?.title === kept.title && now.at === kept.at ? now : undefined
}

// Another window kept or stored a name.
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => e.key?.startsWith(PREFIX) && changed())

export const names = {
  /** Keeps a new name, synchronously. `older`: the titles the piece had until now, besides the one it shows. */
  keep(piece: Piece, title: string, older: string[] = []): void {
    const before = get(piece.id)
    // A name that never got stored is an older one too, with all that came before it.
    put({ piece, title, older: [...new Set([piece.title, ...older, ...(before ? [before.title, ...before.older] : [])])], at: Date.now() })
  },
  /** The database has it, or the piece was renamed since. A newer name kept meanwhile stays. */
  stored(kept: KeptName): void {
    if (!current(kept)) return
    memory.delete(kept.piece.id)
    try {
      localStorage.removeItem(PREFIX + kept.piece.id)
    } catch {}
    changed()
  },
  failed(kept: KeptName): void {
    const now = current(kept)
    if (now && !now.failed) put({ ...now, failed: true })
  },
  copied(kept: KeptName): void {
    const now = current(kept)
    if (now) put({ ...now, copied: true })
  },
  all: (): KeptName[] => read(),
}

/** The piece under the name kept for it, if there is one it has not been renamed from since. */
export function named(piece: Piece, kept: KeptName[] = read()): Piece {
  const name = kept.find((k) => k.piece.id === piece.id)
  return name && !renamedSince(piece, name) ? { ...piece, title: name.title } : piece
}

/** Whether a stored piece got another name after this one was given. */
export function renamedSince(stored: Piece, kept: Pick<KeptName, 'older' | 'at'>): boolean {
  return !kept.older.includes(stored.title) && stored.updatedAt > kept.at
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

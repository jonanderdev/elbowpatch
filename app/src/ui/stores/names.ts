import { useSyncExternalStore } from 'react'
import type { Piece } from '../../domain/model'

// New names given in the library and not stored yet (0010). The name is put here at once, before the database is
// asked, since the database may not finish while a page unloads, or may refuse. It waits in localStorage, read fresh
// each time, as the unsaved words are (unsaved.ts), and goes once it is stored.
//
// The newest name given to its piece is the one that counts, whether given in the library or on the piece's page, in
// any window. Another window can write between any two lines here, so no entry is ever written twice: each name has its
// own, a newer one is added before the older go, and what is removed is only what this window had read, by its key and
// the oldest first. What a window knows about a name, that storage refused it or that a copy was saved, stays there.

interface Entry {
  /** The piece as the library knew it. */
  piece: Piece
  title: string
  at: number
}

export interface KeptName extends Entry {
  /** Where it waits: this name's alone. */
  key: string
  /** Where older names of the piece waited when this one was read, the oldest first: they go before it does. */
  replaced: string[]
  /** Storage refused this piece's name in this window: the library shows the name from here, and says so. */
  failed: boolean
  /** The writer has saved a copy: it is no longer said, and still waits to be stored. */
  copied: boolean
}

// Not the unsaved words' own prefix, which would read these as words.
const PREFIX = 'elbowpatch.unsaved-name.'
// Private windows can refuse localStorage: then a name lives only in memory.
const memory = new Map<string, Entry>()
/** The pieces whose name storage refused, and the names a copy was saved of. */
const refused = new Set<string>()
const saved = new Set<string>()
const listeners = new Set<() => void>()
const pages = new Set<(kept: KeptName) => void>()
let snapshot = read()

/** What an entry says, or nothing when it is damaged: it is then left where it is, and the others are read. */
function entryIn(value: string | null): Entry | undefined {
  try {
    const entry = JSON.parse(value ?? 'null') as Entry | null
    if (typeof entry?.piece?.id === 'string' && typeof entry.title === 'string' && typeof entry.at === 'number') return entry
  } catch {}
}

/** An entry as it was written, by this version or by one that kept a single entry per piece, with its marks in it. */
function keptAs(key: string, { piece, title, at }: Entry): KeptName {
  return { key, replaced: [], piece, title, at, failed: refused.has(piece.id), copied: saved.has(key) }
}

/** Every name waiting, the ones a newer has replaced too, the oldest first. */
function waiting(): KeptName[] {
  const out = new Map(memory)
  try {
    // From the end, so that one another window removes meanwhile makes none be missed.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i)
      if (!key?.startsWith(PREFIX)) continue
      const entry = entryIn(localStorage.getItem(key))
      if (entry) out.set(key, entry)
    }
  } catch {}
  return [...out].map(([key, entry]) => keptAs(key, entry)).sort((a, b) => (older(a, b) ? -1 : 1))
}

/** A function, not a constant: names already waiting are read as this file loads. */
function older(a: KeptName, b: KeptName): boolean {
  return a.at < b.at || (a.at === b.at && a.key < b.key)
}

/** The newest name of each piece. */
function read(): KeptName[] {
  const out = new Map<string, KeptName>()
  for (const k of waiting()) {
    const there = out.get(k.piece.id)
    out.set(k.piece.id, there ? { ...k, replaced: [...there.replaced, there.key] } : k)
  }
  return [...out.values()]
}

function changed(): void {
  snapshot = read()
  // Nothing waits for these any more, whichever window stored it.
  for (const id of refused) if (!snapshot.some((k) => k.piece.id === id)) refused.delete(id)
  for (const l of listeners) l()
}

const get = (id: string): KeptName | undefined => read().find((k) => k.piece.id === id)

/** In the order given, the oldest first: stopped halfway, or seen by another window, the newest is what is left. */
function remove(keys: string[]): void {
  for (const key of keys) {
    memory.delete(key)
    saved.delete(key)
    try {
      localStorage.removeItem(key)
    } catch {}
  }
}

function put(piece: Piece, title: string): void {
  const newest = get(piece.id)
  const before = newest ? [...newest.replaced, newest.key] : []
  // Later than every name it replaces, whatever the clock says.
  const at = newest ? Math.max(Date.now(), newest.at + 1) : Date.now()
  const key = `${PREFIX}${piece.id}.${at}.${Math.random().toString(36).slice(2)}`
  const entry: Entry = { piece, title, at }
  const write = (): void => localStorage.setItem(key, JSON.stringify(entry))
  try {
    write()
    remove(before)
  } catch {
    // Full, perhaps: the older ones make room for it.
    remove(before)
    try {
      write()
    } catch {
      memory.set(key, entry)
    }
  }
  changed()
  for (const p of pages) p(keptAs(key, entry))
}

// Another window kept or stored a name.
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (!e.key?.startsWith(PREFIX)) return
    changed()
    // From the event itself: the name may be stored, and its entry gone, by now.
    const entry = entryIn(e.newValue)
    if (!entry) return
    const given = keptAs(e.key, entry)
    const newest = get(given.piece.id)
    if (!newest || !older(given, newest)) for (const p of pages) p(given)
  })

export const names = {
  /** Keeps a new name given in the library, synchronously. */
  keep(piece: Piece, title: string): void {
    put(piece, title)
  },
  /** The writer names the piece on its page, which stores that itself: a name still waiting here gives way to it. True if one was. */
  typed(id: string, title: string): boolean {
    const now = get(id)
    if (now && now.title !== title) put(now.piece, title)
    return now !== undefined
  },
  /** The database has it: it goes, and the older ones read with it. False when a newer name came meanwhile, which stays, or when it was gone already. */
  stored(kept: KeptName): boolean {
    refused.delete(kept.piece.id)
    const now = get(kept.piece.id)
    remove([...kept.replaced, kept.key])
    changed()
    return now?.key === kept.key
  },
  failed(kept: KeptName): void {
    if (refused.has(kept.piece.id) || !get(kept.piece.id)) return
    refused.add(kept.piece.id)
    changed()
  },
  copied(kept: KeptName): void {
    saved.add(kept.key)
    changed()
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

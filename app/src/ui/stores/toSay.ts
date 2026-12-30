import { useSyncExternalStore } from 'react'
import type { PageSaved } from '../../domain/savePage'

// What a page has yet to say of a save that kept both (0020): that other words from its section are in the Time
// Machine, or that a chapter that had left its book is back. The save may be another window's, or land with no page
// open, so it waits in localStorage until a page has said it, also after a relaunch. No words are kept here, only that
// there is something to say. One entry for each section and each of the two things, so several at once are one.

export interface ToSay {
  pieceId: string
  sectionId: string
  /** `kept`: other words of the section were kept. Otherwise the chapter is back, and how it had left. */
  what: 'kept' | NonNullable<PageSaved['back']>
  /** Where it waits. */
  key: string
}

const PREFIX = 'elbowpatch.toSay.'
const WHATS: unknown[] = ['kept', 'removed', 'rejoined'] satisfies ToSay['what'][]
// Where localStorage refuses, it is said by this window alone.
const memory = new Map<string, string>()
const listeners = new Set<() => void>()
let snapshot = read()

function read(): ToSay[] {
  const raws = new Map(memory)
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i)
      if (key?.startsWith(PREFIX)) raws.set(key, localStorage.getItem(key) ?? '')
    }
  } catch {}
  const out: ToSay[] = []
  for (const [key, raw] of raws) {
    try {
      const { pieceId, sectionId, what } = JSON.parse(raw) as ToSay
      if (typeof pieceId === 'string' && typeof sectionId === 'string' && WHATS.includes(what)) out.push({ pieceId, sectionId, what, key })
    } catch {}
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : 1))
}

function changed(): void {
  snapshot = read()
  for (const l of listeners) l()
}

if (typeof window !== 'undefined') window.addEventListener('storage', (e) => e.key?.startsWith(PREFIX) && changed())

export const toSay = {
  /**
   * What a save kept, or brought back, is to be said: a chapter back instead of its words kept, never both for one save.
   * - The save that wrote the kept moment says it, and so does a page that wrote over stored words, whenever they were kept.
   * - A save whose own words were kept already says it only if they were still waiting (`waited`: it ended their entry),
   *   for whoever kept them had then not come to say so.
   * It is said on the day the save was for, if the journal lists that date under another id. True if there is something to say.
   */
  add(pieceId: string, saveOf: string, { stored, kept, back, already, day }: Omit<PageSaved, 'piece'>, waited: boolean): boolean {
    const what = back ?? (kept === 'words' && (!already || stored || waited) ? 'kept' : undefined)
    if (!what) return false
    const sectionId = day ?? saveOf
    const key = `${PREFIX}${back ? 'back' : 'kept'}.${sectionId}`
    const raw = JSON.stringify({ pieceId, sectionId, what })
    try {
      localStorage.setItem(key, raw)
    } catch {
      memory.set(key, raw)
    }
    changed()
    return true
  },
  /** A page has said these, or they are no longer so. */
  done(said: Pick<ToSay, 'key'>[]): void {
    for (const { key } of said) {
      memory.delete(key)
      try {
        localStorage.removeItem(key)
      } catch {}
    }
    changed()
  },
  all: (): ToSay[] => read(),
  /** Whether other words of the section were kept, and no page has said so yet: until then it stays in its book (0020). */
  keptUnsaid: (sectionId: string): boolean => read().some((t) => t.what === 'kept' && t.sectionId === sectionId),
}

export function useToSay(): ToSay[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => snapshot,
  )
}

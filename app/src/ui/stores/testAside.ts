// For tests that run outside a browser: a localStorage of their own, and entries of words put aside as someone else
// left them there.

import { vi } from 'vitest'
import { toSay } from './toSay'
import { memoryLost, type PutAside, unsaved } from './unsaved'

/** Gives the test file a localStorage, as one window has it. Call it once, before the tests. */
export function ownStorage(): void {
  const entries = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    get length() {
      return entries.size
    },
    key: (i: number) => [...entries.keys()][i] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
    removeItem: (key: string) => void entries.delete(key),
    clear: () => entries.clear(),
  })
}

/** The one entry the version before kept for a section: it says when, and not what its words were written from. */
export function leftByVersionBefore(u: Pick<PutAside, 'piece' | 'sectionId' | 'markdown'> & Partial<PutAside>, at: number = Date.now()): void {
  localStorage.setItem(`elbowpatch.unsaved.${u.sectionId}`, JSON.stringify({ pieceId: u.piece.id, name: 'x.md', title: null, ...u, at }))
}

/** The window is gone, and with it what it held in memory because localStorage would not take it. */
export const windowGone = (): void => memoryLost()

/** Nothing is left put aside, or to be said of it, for the next test. */
export function forgetAside(): void {
  for (const u of unsaved.all()) unsaved.settled(u)
  toSay.done(toSay.all())
}

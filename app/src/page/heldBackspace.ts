// Backspace held down, told from a new press (DESIGN.md, Books and chapters): holding it stops at the start of a
// chapter, only a new press joins the chapter to the one before, and a press held on after the join deletes nothing
// there until it is let go. A keyboard with keys says when a key repeats and when it is let go. A phone's does not:
// Android sends no Backspace key at all, only words going, and the editor stands in a key that says nothing of being
// held. So there a pause is what tells a new press. The page is made anew for the chapter the join opens, so this
// outlives it: one for the window.

/** How long a phone's Backspace must rest to count as let go: longer than its keyboard waits before it repeats. */
export const HELD_GAP = 1000

/** What is read of a Backspace key going down. */
export interface BackspaceKey {
  repeat: boolean
  /** False for a key the editor made up from words going, as on Android. */
  isTrusted: boolean
}

export interface HeldBackspace {
  /** Backspace went down. `fresh`: a new press, not a key held. `swallow`: still held since a join, so it does nothing. */
  key(e: BackspaceKey): { fresh: boolean; swallow: boolean }
  /** Words are about to go from the text. False while the key is still held since a join: they stay. */
  deletes(): boolean
  /** Words were typed: what is deleted next is the writer's. */
  typed(): void
  /** Backspace was let go, on a keyboard that says so. */
  up(): void
  /** A chapter was joined to the one before by the press that is down now. */
  joined(): void
}

export function heldBackspace(o: { now(): number; touch(): boolean }): HeldBackspace {
  /** When Backspace last did or asked anything. */
  let last = Number.NEGATIVE_INFINITY
  /** A join has just happened, and the key that made it is still down, as far as can be told. */
  let sinceJoin = false
  /** The key is down, on a keyboard that says when it goes down and when it is let go. */
  let down = false
  /** Whether the last Backspace was one told by a pause. Before any, it goes by the screen. */
  let lastByPause: boolean | undefined
  const byPause = (): boolean => lastByPause ?? o.touch()
  const paused = (): boolean => o.now() - last > HELD_GAP

  return {
    key(e) {
      lastByPause = o.touch() || !e.isTrusted
      const fresh = !e.repeat && (!lastByPause || paused())
      last = o.now()
      down = !lastByPause
      if (fresh) sinceJoin = false
      return { fresh, swallow: sinceJoin }
    },
    deletes() {
      // Should the letting go have gone unheard, the key's own repeats are what keep it held, not a try to delete.
      if (sinceJoin && paused()) sinceJoin = false
      if (byPause()) last = o.now()
      return !sinceJoin
    },
    typed() {
      sinceJoin = false
    },
    up() {
      down = false
      if (!o.touch()) sinceJoin = false
    },
    joined() {
      // A key let go while the join ran is not held: Delete, a cut or an undo next is the writer's.
      sinceJoin = byPause() || down
      last = o.now()
    },
  }
}

/** The window's own. */
export const backspace: HeldBackspace = heldBackspace({
  now: () => Date.now(),
  touch: () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches,
})

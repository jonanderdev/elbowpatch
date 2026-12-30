import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import { newPiece, storedPiece, write } from '../../domain/pieces'
import type { KeptName, names as Names } from './names'

// Two windows over one localStorage, as browsers have it: a window sees its own writes at once and another's only
// once they arrive, and nothing holds the storage still between two calls.

interface Write {
  by: number
  key: string
  value: string | null
}

/** What was written, in order, by either window. */
let log: Write[] = []
/** Room for one entry and no more. */
let full = false
/** Runs before each call a window makes to its storage. */
let before: (by: number) => void = () => {}

function storageOf(by: number) {
  let arrived = 0
  const listeners: ((e: unknown) => void)[] = []
  const now = (upTo = arrived): Map<string, string> => {
    const out = new Map<string, string>()
    log.forEach((w, i) => {
      if (i >= upTo && w.by !== by) return
      if (w.value === null) out.delete(w.key)
      else out.set(w.key, w.value)
    })
    return out
  }
  const step = (): Map<string, string> => {
    before(by)
    return now()
  }
  const localStorage = {
    get length() {
      return step().size
    },
    key: (i: number) => [...step().keys()][i] ?? null,
    getItem: (key: string) => step().get(key) ?? null,
    setItem(key: string, value: string) {
      if (step().size > 0 && full) throw new DOMException('full', 'QuotaExceededError')
      log.push({ by, key, value })
    },
    removeItem(key: string) {
      if (step().has(key)) log.push({ by, key, value: null })
    },
  }
  return {
    localStorage,
    listeners,
    /** The other window's writes arrive, each with its event. */
    arrive(hear: (fn: () => void) => void) {
      while (arrived < log.length) {
        const w = log[arrived++]!
        if (w.by !== by)
          hear(() => {
            for (const l of listeners) l({ key: w.key, newValue: w.value })
          })
      }
    },
  }
}

async function openWindow(by: number) {
  const storage = storageOf(by)
  const inside = <T>(fn: () => T): T => {
    const was = (globalThis as { localStorage?: unknown }).localStorage
    vi.stubGlobal('localStorage', storage.localStorage)
    try {
      return fn()
    } finally {
      vi.stubGlobal('localStorage', was)
    }
  }
  vi.resetModules()
  vi.stubGlobal('window', { addEventListener: (_: string, l: (e: unknown) => void) => storage.listeners.push(l) })
  vi.stubGlobal('localStorage', storage.localStorage)
  const { names } = await import('./names')
  const { storeName } = await import('../app/storeNames')
  // The app's own code calls these too, after a wait: each call is made in its own window.
  for (const [name, fn] of Object.entries(names))
    Object.assign(names, { [name]: (...args: unknown[]) => inside(() => (fn as (...a: unknown[]) => unknown)(...args)) })
  return { names: names as typeof Names, storeName, arrive: () => storage.arrive(inside) }
}

const NEWER = 'Newer name'

async function twoWindows() {
  let n = 0
  const store = memoryStore()
  const deps = { store, clock: { now: () => Date.now() }, ids: { next: () => `id${++n}` } }
  const draft = newPiece(deps, 'essay', 'en')
  await write(deps, draft, draft.sections[0]!.sectionId, 'Words.')
  const piece = (await storedPiece(deps, draft.id))!
  const library = await openWindow(0)
  const page = await openWindow(1)
  const heard: string[] = []
  page.names.onGiven((k) => heard.push(k.title))
  const arrive = (): void => {
    library.arrive()
    page.arrive()
  }
  library.names.keep(piece, 'Typed name')
  arrive()
  heard.length = 0
  return { deps, piece, library, page, heard, arrive, title: async () => (await storedPiece(deps, piece.id))?.title }
}

beforeEach(() => {
  log = []
  before = () => {}
})
afterEach(() => vi.unstubAllGlobals())

describe('what a library does with a name, as a newer one is given in another window', () => {
  /** Runs `act` in the library once for each step it takes in storage, and the page's name right before that step. */
  async function atEachStep(
    act: (w: Awaited<ReturnType<typeof twoWindows>>, kept: KeptName) => unknown,
    give: 'keep' | 'typed',
    check: (w: Awaited<ReturnType<typeof twoWindows>>) => void | Promise<void>,
  ): Promise<number> {
    let given = 0
    for (const late of [false, true])
      for (let at = 0; ; at++) {
        log = []
        before = () => {}
        const w = await twoWindows()
        const kept = w.library.names.all()[0]!
        let step = 0
        let done = false
        let waits = true
        const name = (): void => {
          done = true
          if (give === 'keep') w.page.names.keep(w.piece, NEWER)
          else {
            waits = w.page.names.get(w.piece.id) !== undefined
            w.page.names.typed(w.piece.id, NEWER)
          }
          // Either the library hears of it at once, or only when it is through.
          if (!late) w.library.arrive()
        }
        before = (by) => {
          if (by === 0 && !done && step++ === at) name()
        }
        await act(w, kept)
        const reached = done
        before = () => {}
        if (!done) name()
        w.arrive()
        // With no name waiting, one typed on the page is the page's own to store.
        if (waits) {
          given++
          await check(w)
        }
        if (!reached) break
      }
    return given
  }

  const isKept = (w: Awaited<ReturnType<typeof twoWindows>>): void => {
    expect(w.library.names.get(w.piece.id)?.title).toBe(NEWER)
    expect(w.page.names.get(w.piece.id)?.title).toBe(NEWER)
    expect(w.page.names.all()).toHaveLength(1)
    // Nor does the page hear the older one as if it were new.
    expect(w.heard.filter((title) => title !== NEWER)).toEqual([])
  }

  for (const give of ['keep', 'typed'] as const) {
    for (const mark of ['failed', 'copied', 'stored'] as const)
      it(`${mark}: the newer name stays, whichever step it lands before (${give})`, async () => {
        const given = await atEachStep((w, kept) => w.library.names[mark](kept), give, isKept)
        expect(given).toBeGreaterThan(2)
      })

    it(`stored for real: the newer name is stored or still waits (${give})`, async () => {
      await atEachStep(
        (w, kept) => w.library.storeName(w.deps, kept),
        give,
        async (w) => {
          const waits = w.page.names.get(w.piece.id)?.title
          expect(waits ?? (await w.title())).toBe(NEWER)
          expect(w.heard.filter((title) => title !== NEWER)).toEqual([])
        },
      )
    })
  }

  it('stored, with an older one still waiting: that one is never left as the newest, at any step', async () => {
    for (const first of ['library', 'page'] as const) {
      log = []
      const w = await twoWindows()
      w.library.names.stored(w.library.names.all()[0]!)
      w.arrive()
      // Each gives one before hearing of the other's, the older one landing in storage first, then second.
      const now = vi.spyOn(Date, 'now')
      const give = { library: 'Older name', page: NEWER }
      for (const by of first === 'library' ? (['library', 'page'] as const) : (['page', 'library'] as const)) {
        now.mockReturnValue(by === 'library' ? 1000 : 1001)
        w[by].names.keep(w.piece, give[by])
      }
      now.mockRestore()
      w.arrive()
      const kept = w.library.names.all()[0]!
      expect(kept.title).toBe(NEWER)
      const seen: (string | undefined)[] = []
      const look = (): void => {
        w.page.arrive()
        seen.push(w.page.names.get(w.piece.id)?.title)
      }
      before = (by) => {
        if (by === 0) look()
      }
      w.library.names.stored(kept)
      before = () => {}
      look()
      expect(seen).not.toContain('Older name')
      expect(seen.at(-1)).toBeUndefined()
    }
  })

  it('two waiting as the app starts, a window having died between adding one and removing the other: the newest is read', async () => {
    const { piece } = await twoWindows()
    log = [NEWER, 'Older name'].map((title, i) => {
      const at = 2000 - i
      return { by: 1, key: `elbowpatch.unsaved-name.${piece.id}.${at}.x`, value: JSON.stringify({ piece, title, at }) }
    })
    // Started again by the window that wrote them.
    const again = await openWindow(1)
    expect(again.names.all()).toMatchObject([{ title: NEWER }])
  })

  it('stored by two windows, the clock set back between them: a name given in between stays', async () => {
    const { piece, library, page, arrive } = await twoWindows()
    const kept = library.names.all()[0]!
    page.names.stored(page.names.all()[0]!)
    arrive()
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    page.names.keep(piece, NEWER)
    now.mockRestore()
    arrive()
    library.names.stored(kept)
    arrive()
    expect(library.names.get(piece.id)?.title).toBe(NEWER)
    expect(page.names.get(piece.id)?.title).toBe(NEWER)
  })

  it('does not bring a name back that another window has stored', async () => {
    for (const mark of ['failed', 'copied', 'stored'] as const) {
      log = []
      const { library, page, arrive } = await twoWindows()
      const kept = library.names.all()[0]!
      page.names.stored(page.names.all()[0]!)
      library.names[mark](kept)
      arrive()
      expect(library.names.all()).toEqual([])
      expect(page.names.all()).toEqual([])
    }
  })
})

describe('a kept name', () => {
  it('gives way to a later one even when the clock was set back', async () => {
    const { piece, library, page, arrive } = await twoWindows()
    vi.spyOn(Date, 'now').mockReturnValue(1000)
    page.names.typed(piece.id, NEWER)
    arrive()
    expect(library.names.get(piece.id)?.title).toBe(NEWER)
    vi.restoreAllMocks()
  })

  it('is said as refused in the window that was refused, under any newer name, until storage takes one', async () => {
    const { piece, library, page, arrive } = await twoWindows()
    library.names.failed(library.names.all()[0]!)
    library.names.copied(library.names.all()[0]!)
    expect(library.names.all()).toMatchObject([{ failed: true, copied: true }])
    page.names.typed(piece.id, NEWER)
    arrive()
    // The copy saved was of the older name.
    expect(library.names.all()).toMatchObject([{ title: NEWER, failed: true, copied: false }])
    library.names.stored(library.names.all()[0]!)
    library.names.keep(piece, 'Third')
    expect(library.names.all()).toMatchObject([{ title: 'Third', failed: false }])
  })

  it('stored by another window leaves nothing said about the next one', async () => {
    const { piece, library, page, arrive } = await twoWindows()
    library.names.failed(library.names.all()[0]!)
    page.names.stored(page.names.all()[0]!)
    arrive()
    library.names.keep(piece, 'Third')
    expect(library.names.all()).toMatchObject([{ title: 'Third', failed: false }])
  })

  it('takes the room of the older one when storage is full', async () => {
    const { piece, library, page, arrive } = await twoWindows()
    full = true
    library.names.keep(piece, NEWER)
    full = false
    arrive()
    expect(page.names.get(piece.id)?.title).toBe(NEWER)
  })

  for (const [what, damaged] of Object.entries({
    'not JSON': '{"piece":',
    'an empty object': '{}',
    'a number': '1',
    'a string': '"x"',
    'no piece': '{"piece":null,"title":"Bad","at":3000}',
    'a piece of the wrong kind': '{"piece":{"id":7},"title":"Bad","at":3000}',
    'a title of the wrong kind': '{"piece":{"id":"PIECE"},"title":7,"at":3000}',
    'a time of the wrong kind': '{"piece":{"id":"PIECE"},"title":"Bad","at":"3000"}',
  }))
    it(`shows and is stored beside a damaged entry, which stays where it is: ${what}`, async () => {
      const { deps, piece } = await twoWindows()
      const second = { ...newPiece(deps, 'essay', 'en'), title: 'Another' }
      await write(deps, second, second.sections[0]!.sectionId, 'Words.')
      const entry = (of: typeof piece, title: string) => ({
        by: 1,
        key: `elbowpatch.unsaved-name.${of.id}.2000.x`,
        value: JSON.stringify({ piece: of, title, at: 2000 }),
      })
      const bad = { by: 1, key: 'elbowpatch.unsaved-name.damaged', value: damaged.replace('PIECE', piece.id) }
      log = [entry(piece, 'First'), bad, entry(second, 'Second')]
      const { names, storeName } = await openWindow(1)
      expect(
        names
          .all()
          .map((k) => k.title)
          .sort(),
      ).toEqual(['First', 'Second'])
      for (const kept of names.all()) expect(await storeName(deps, kept)).toBe(true)
      expect([(await storedPiece(deps, piece.id))?.title, (await storedPiece(deps, second.id))?.title]).toEqual(['First', 'Second'])
      expect(names.all()).toEqual([])
      expect(log.filter((w) => w.key === bad.key)).toEqual([bad])
    })

  it('damaged, from another window, is not heard', async () => {
    const { page, heard } = await twoWindows()
    for (const value of ['{"piece":', '{}']) log.push({ by: 0, key: 'elbowpatch.unsaved-name.damaged', value })
    expect(() => page.arrive()).not.toThrow()
    expect(heard).toEqual([])
  })

  it('waiting in the old form, one entry for the piece, still reads, gives way and goes', async () => {
    const { piece, library, arrive } = await twoWindows()
    const old = { by: 1, key: `elbowpatch.unsaved-name.${piece.id}`, value: JSON.stringify({ piece, title: 'Old form', at: Date.now(), failed: true }) }
    log = [old]
    arrive()
    expect(library.names.get(piece.id)?.title).toBe('Old form')
    library.names.keep(piece, NEWER)
    expect(library.names.all()).toMatchObject([{ title: NEWER }])
    library.names.stored(library.names.all()[0]!)
    expect(library.names.all()).toEqual([])
    log = [old]
    library.names.stored(library.names.all()[0]!)
    expect(library.names.all()).toEqual([])
  })
})

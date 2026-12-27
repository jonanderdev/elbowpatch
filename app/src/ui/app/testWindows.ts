// For tests: several windows and pages over one store and one localStorage, with the app's own saving in each. A test
// holds, refuses or lets go of a page's save at any of its steps, and everything else carries on. A held step has not
// started its transaction: one that has started stops every window, so it cannot show words lost.
//
// What App, Page and useSaving do around `createSaving` is played here in a few lines each, named where it is copied from.

import { vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import { momentsOf } from '../../domain/lookBack'
import { parse, serialize } from '../../domain/markdown'
import type { Kind, Piece } from '../../domain/model'
import { type Deps, newPiece, openPiece, recover, rename, renameSection, storedPiece, takeMoment, withChapter, withDay, write } from '../../domain/pieces'
import type { Store, WriterLock } from '../../domain/ports'
import { keptFor, type Opened, titleOf } from '../page/fields'
import { createSaving, type Held, type Saving } from '../page/saving'
import { names } from '../stores/names'
import { unsaved } from '../stores/unsaved'
import { replayJournal } from './replay'
import { closingAfter, settledWithin } from './settled'
import { replayNames, storeName } from './storeNames'

/** How long the app waits for a page's last words before it opens another (App, MAX_WAIT). */
const MAX_WAIT = 1500
/** How long a window that takes the piece waits for the one that has it (writer-lock, ASK_TIMEOUT). */
const ASK_TIMEOUT = 3000

/** A step of a save that is held. Both throw when no save is waiting there: the test would show nothing. */
export interface HeldStep {
  /** The save goes on, late. */
  land(): Promise<void>
  /** Storage refuses it, late. */
  refuse(): Promise<void>
}

/** What a writer can change on a page. */
export type Typed = Partial<Pick<Held, 'title' | 'bookTitle' | 'subtitle'> & { markdown: string }>

export interface TestPage {
  /** The words the page holds. */
  words(): string
  type(what: Typed): void
  /** The next transaction this page starts is held, or the one `step` transactions from now. */
  hold(step?: number): HeldStep
  /** The tab goes to the background, or is closed (useSaving). */
  hide(): void
  /** "Can't save right now" shows on this page. */
  saysCannotSave(): boolean
}

export interface TestWindow {
  /** Opens a section of the piece, the first unless one is named. A page open before it puts its words aside, is saved as long as the app waits, and closed. */
  open(sectionId?: string): Promise<TestPage>
  /** "Write here": the window that has the piece is asked to save and let go; stuck, it loses it. Opens the first section. */
  take(): Promise<TestPage>
  /** Back to the library, then another piece: the page is saved, as long as the app waits, and closed. */
  leave(): Promise<void>
  /** A new name given to the piece in the library. */
  rename(title: string): Promise<void>
}

export interface TestApp {
  /** The piece's sections, in order: two chapters, two days, or an essay's one. */
  sectionIds: string[]
  window(): TestWindow
  later(ms: number): Promise<void>
  /** Every window is gone, whatever it was doing, and the app is started again (App, startup). */
  launch(): Promise<void>
  /** The piece as stored, and a section's text. */
  piece(): Promise<Piece>
  text(sectionId?: string): Promise<string>
  /** What the Time Machine lists for the first section as kept for good. */
  keptMoments(): Promise<string[]>
  /** Everywhere the app still has words of the first section: its text, its moments, and what is put aside. */
  everywhere(): Promise<string[]>
  /** "Can't save right now" shows in the library (Library). */
  librarySaysCannotSave(): boolean
}

/** What the first section holds as each test starts. */
export const START = 'Salt on the windows.'

/** A stored piece, and no window open. Time is false from here on: `closeApp` ends it. */
export async function startApp(kind: Kind = 'book', start: string = START): Promise<TestApp> {
  vi.useFakeTimers()
  vi.stubGlobal('localStorage', storage())
  const store = memoryStore()
  const deps: Deps = { store, clock: { now: () => Date.now() }, ids: { next: () => crypto.randomUUID() } }
  const { id, sectionIds } = await storedPieceOf(deps, kind, start)
  const first = sectionIds[0]!

  /** The window that has the piece, and how it is asked to save. */
  let holder: { flush(): Promise<void> } | null = null
  /** Counts launches: a page of an earlier one runs no more. */
  let run = 0
  const later = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms))

  /** Waits for what the app is doing, while its timers run. */
  async function during<T>(doing: Promise<T>): Promise<T> {
    let done = false
    const settle = (): void => {
      done = true
    }
    doing.then(settle, settle)
    for (let waited = 0; !done; waited += 10) {
      if (waited > 20_000) throw new Error('The app never got there.')
      await later(10)
    }
    return doing
  }

  function openWindow(): TestWindow {
    const launched = run
    let open: { saving: Saving; close(): void } | null = null
    const self = { flush: async (): Promise<void> => open?.saving.flush() }
    let closing: Promise<void> = Promise.resolve()

    /** App, `open`, then a new Page with its useSaving. */
    async function show(sectionId: string): Promise<TestPage> {
      const found = (await openPiece(deps, id))!
      const section = found.sections.find((s) => s.sectionId === sectionId)!
      const opened: Opened = { piece: found.piece, sectionId, content: section.content, updatedAt: section.updatedAt, readAt: 0 }
      open?.close()

      const gate = gated(store, () => run === launched)
      const kept = keptFor(opened)
      const titlePage = found.piece.kind !== 'essay' && sectionId === found.piece.sections[0]!.sectionId
      let held: Held = {
        // As the editor gives the words back: not always as they were written.
        markdown: serialize(parse(kept?.markdown ?? opened.content)),
        title: found.piece.kind === 'journal' ? null : (kept?.title ?? titleOf(opened)),
        bookTitle: titlePage ? (kept?.bookTitle ?? found.piece.title) : null,
        subtitle: titlePage ? (kept?.subtitle ?? found.piece.subtitle ?? '') : null,
      }
      let failed = false
      /** A closed page hears no more of who has the piece: it goes on with what it last knew. */
      let closedAs: boolean | null = null
      const saving = createSaving({
        deps: { ...deps, store: gate.store },
        piece: found.piece,
        sectionId,
        stored: { markdown: opened.content, title: titleOf(opened), bookTitle: found.piece.title, subtitle: found.piece.subtitle ?? '' },
        read: () => held,
        readOnly: () => closedAs ?? holder !== self,
        place: () => undefined,
        pages: () => ({ screen: 'phone', count: 1 }),
        onStored: () => {},
        onFailed: (now) => {
          failed = now
        },
        closing: () => closing,
      })
      if (kept) saving.touch()

      const page: TestPage = {
        words: () => held.markdown,
        type(what) {
          if (holder !== self || closedAs !== null) throw new Error('This page is read-only.')
          held = { ...held, ...what }
          // Page, nameTyped.
          const name = found.piece.kind === 'essay' ? what.title : what.bookTitle
          if (name && names.typed(id, name)) saving.nameInDoubt()
          saving.touch()
        },
        hold(step = 1) {
          const { arrived, go, fail } = gate.hold(step)
          const waiting = (): void => {
            if (!arrived()) throw new Error('No save is waiting at that step.')
          }
          return {
            async land() {
              waiting()
              go()
              await later(0)
            },
            async refuse() {
              waiting()
              fail()
              await later(0)
            },
          }
        },
        hide() {
          saving.journal()
          void saving.flush()
        },
        saysCannotSave: () => failed,
      }
      open = {
        saving,
        close() {
          open = null
          closing = closingAfter(closing, saving.close())
          closedAs = holder !== self
          // The title fields go with the page; the words can still be read (useSaving, `read`).
          held = { ...held, title: null, bookTitle: null, subtitle: null }
        },
      }
      return page
    }

    /** App, saveFirst. */
    const saveFirst = (): Promise<unknown> => settledWithin(Promise.all([open?.saving.flush(), settledWithin(closing, 2000)]), MAX_WAIT)

    return {
      async open(sectionId = first) {
        holder ??= self
        // Page, leaveFor.
        open?.saving.journal()
        await during(saveFirst())
        return show(sectionId)
      },
      async take() {
        if (holder) await during(settledWithin(holder.flush(), ASK_TIMEOUT))
        // It starts from what the other window saved, and writes only then (useWriterLock, writeHere).
        holder = null
        const page = await show(first)
        holder = self
        return page
      },
      async leave() {
        await during(saveFirst())
        open?.close()
      },
      // useNames, `rename`, then `store`.
      async rename(title) {
        const piece = (await storedPiece(deps, id))!
        names.keep(piece, title)
        unsaved.renamed(piece)
        await during(saveFirst())
        for (const kept of names.all()) await storeName(deps, kept)
      },
    }
  }

  const lock = { hold: async () => ({ release() {}, lost: new Promise(() => {}) }) } as unknown as WriterLock
  const text = async (sectionId = first): Promise<string> => (await openPiece(deps, id))!.sections.find((s) => s.sectionId === sectionId)!.content
  const putAside = (): string[] => unsaved.all().flatMap((u) => (u.sectionId === first ? [u.markdown] : []))

  return {
    sectionIds,
    window: openWindow,
    later,
    async launch() {
      run++
      holder = null
      vi.clearAllTimers()
      await later(100)
      try {
        await recover(deps)
        await replayJournal(deps, lock)
      } catch {}
      await replayNames(deps)
    },
    piece: async () => (await storedPiece(deps, id))!,
    text,
    keptMoments: async () => (await momentsOf(deps, id, first)).filter((m) => m.kept).map((m) => m.content),
    everywhere: async () => [await text(), ...(await momentsOf(deps, id, first)).map((m) => m.content), ...putAside()],
    librarySaysCannotSave: () => unsaved.all().length > 0 || names.all().some((k) => k.failed && !k.copied),
  }
}

export function closeApp(): void {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
}

/** Two sections, both written, with a moment behind them. */
async function storedPieceOf(deps: Deps, kind: Kind, start: string): Promise<{ id: string; sectionIds: string[] }> {
  let draft = newPiece(deps, kind, 'en')
  let sectionId = draft.sections[0]?.sectionId ?? ''
  if (kind === 'journal') ({ piece: draft, sectionId } = withDay(deps, draft, '2026-10-04'))
  await write(deps, draft, sectionId, start)
  await rename(deps, draft, 'First name')
  const sectionIds = [sectionId]
  if (kind !== 'essay') {
    const stored = (await storedPiece(deps, draft.id))!
    const second = kind === 'journal' ? withDay(deps, stored, '2026-10-05') : withChapter(deps, stored)
    await write(deps, second.piece, second.sectionId, 'The next one.')
    sectionIds.push(second.sectionId)
    if (kind === 'book') await renameSection(deps, second.piece, sectionId, 'First title')
  }
  await takeMoment(deps, draft.id)
  await vi.advanceTimersByTimeAsync(1000)
  return { id: draft.id, sectionIds }
}

/** The store as one page reaches it: a step held waits before its transaction starts. Once the page's window is gone, nothing starts. */
function gated(store: Store, alive: () => boolean) {
  let step = 0
  const holds = new Map<number, { arrive(): void; wait: Promise<void> }>()
  const gate: Store = {
    async transaction(fn) {
      const held = holds.get(++step)
      held?.arrive()
      await held?.wait
      return alive() ? store.transaction(fn) : new Promise(() => {})
    },
  }
  return {
    store: gate,
    hold(from: number) {
      let arrived = false
      let go = (): void => {}
      let fail = (): void => {}
      const wait = new Promise<void>((resolve, reject) => {
        go = resolve
        fail = () => reject(new DOMException('The disk is full.', 'QuotaExceededError'))
      })
      holds.set(step + from, {
        arrive: () => {
          arrived = true
        },
        wait,
      })
      return { arrived: () => arrived, go, fail }
    },
  }
}

/** One localStorage, as every window of a browser shares it. */
function storage(): Storage {
  const entries = new Map<string, string>()
  return {
    get length() {
      return entries.size
    },
    key: (i) => [...entries.keys()][i] ?? null,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
    clear: () => entries.clear(),
  }
}

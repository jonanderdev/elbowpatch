// For tests: several windows and pages over one store and one localStorage. A test holds a page's saves from any step,
// and lets them land, late, or has storage refuse them; every other page carries on. A held step has not started its
// transaction: one that has started stops every window, so it cannot show words lost.
//
// Each window is loaded afresh and shares nothing with another but what a browser shares (testDesk.ts, testBrowser.ts).

import { vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import { momentsOf } from '../../domain/lookBack'
import type { Kind, Piece } from '../../domain/model'
import {
  type Deps,
  newPiece,
  openPiece,
  rejoinChapter,
  removeChapter,
  rename,
  renameSection,
  storedPiece,
  takeMoment,
  withChapter,
  withDay,
  write,
} from '../../domain/pieces'
import type { Store } from '../../domain/ports'
import { printOf } from '../../domain/savePage'
import { isoDay } from '../../domain/words'
import type { Held } from '../page/saving'
import { closeBrowser, openBrowser } from './testBrowser'
import type { Desk, OnPage, OpenPage } from './testDesk'

export type { OnPage } from './testDesk'

/** A page's saves, held. Letting go of them throws when none is waiting: the test would show nothing. */
export interface HeldSaves {
  /** A save has reached the step and waits there. */
  waits(): boolean
  /** They go on, late, in their order. */
  land(): Promise<void>
  /** Storage refuses those waiting, late. It takes the ones after, unless it is broken for good. */
  refuse(how?: 'for good'): Promise<void>
}

export interface TestPage {
  /** The words and titles the page holds. */
  holds(): Held
  type(what: OnPage): void
  /** The next transaction this page starts is held, or the one `step` transactions from now; and so is every one after it. */
  hold(step?: number): HeldSaves
  /** What this page's transactions do is done, and it hears of none of them until they are let go. */
  holdAnswers(): Pick<HeldSaves, 'waits' | 'land'>
  /** "Can't save right now" shows on this page. */
  saysCannotSave(): boolean
  /** The calm line at this page's foot: that other words were kept, or that a chapter is back. */
  says(): string | null
  /** The section it is on. */
  section(): string
  /** The chapters its Contents lists, by their place in `sectionIds`. */
  contents(): number[]
}

export interface TestWindow {
  /** Opens a section of the piece, the first unless one is named; read-only if another window has it. A page open before it is left as the app leaves one. */
  open(sectionId?: string): Promise<TestPage>
  /** Opens the piece, on the section named if one is, and "Write here" if another window has it. */
  take(sectionId?: string): Promise<TestPage>
  /** Back to the library, then another piece. */
  leave(): Promise<void>
  /** A new name given to the piece in the library. */
  rename(title: string): Promise<void>
  /** "Can't save right now" shows in this window's library. */
  librarySaysCannotSave(): boolean
  /** How often this window read the library again because words put aside were settled while it ran. */
  libraryReadAgain(): number
  /** *Save a copy* pressed in this window's library: the files it hands over. */
  saveCopy(): Promise<{ name: string; text: string }[]>
  /** The tab goes to the background. */
  hide(): void
  /** The writer comes back to it. */
  show(): void
  /** The tab is closed. */
  close(): void
}

export interface TestApp {
  /** The piece's sections, in order: two chapters, two days, or an essay's one. */
  sectionIds: string[]
  window(): Promise<TestWindow>
  later(ms: number): Promise<void>
  /** The first section's text, stored by something no window hears of. */
  store(words: string): Promise<void>
  /** Its title, likewise. */
  retitle(title: string): Promise<void>
  /** Today's words in a journal, likewise: under the id it lists for today, or one no page has. */
  storeToday(words: string): Promise<void>
  /** Today, in a journal: each day it lists under that date, with its text and the moments kept for good. */
  today(): Promise<{ text: string; kept: string[] }[]>
  /** Words of the first section that a window long gone put aside, written from `from`. */
  leftAside(words: string, from: string): Promise<void>
  /** The second chapter leaves the book: emptied and removed, or its words put back onto the first. No window is told. */
  chapterLeaves(how: 'removed' | 'rejoined'): Promise<void>
  /** Every window is gone, whatever it was doing, and the app is started again in a new one. */
  launch(): Promise<TestWindow>
  /** The piece as stored, and its first section's text. */
  piece(): Promise<Piece>
  text(): Promise<string>
  /** What the Time Machine lists for the first section as kept for good. */
  keptMoments(): Promise<string[]>
  /** Everywhere the app still has words of the first section: its text, its moments, and what any window finds put aside. */
  everywhere(): Promise<string[]>
}

/** What the first section holds as each test starts. */
export const START = 'Salt on the windows.'

/** A stored piece, and no window open. `closeApp` ends it. */
export async function startApp(kind: Kind = 'book', start: string = START): Promise<TestApp> {
  const browser = openBrowser()
  const store = memoryStore()
  const deps: Deps = { store, clock: { now: () => Date.now() }, ids: { next: () => crypto.randomUUID() } }
  const { id, sectionIds } = await storedPieceOf(deps, kind, start)
  const first = sectionIds[0]!
  const windows = new Set<{ crash(): void; desk: Desk<Gate>; run<T>(fn: () => T): T }>()

  const later = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms))
  /** Waits for what the app is doing, while its timers run. */
  async function until(done: () => boolean): Promise<void> {
    for (let waited = 0; !done(); waited += 10) {
      if (waited > 20_000) throw new Error('The app never got there.')
      await later(10)
    }
  }
  async function during<T>(doing: Promise<T>): Promise<T> {
    let done = false
    const settle = (): void => {
      done = true
    }
    doing.then(settle, settle)
    await until(() => done)
    return doing
  }

  async function openWindow(): Promise<TestWindow> {
    const tab = browser.tab()
    const own: Deps = { ...deps, store: { transaction: (fn) => (tab.alive ? store.transaction(fn) : new Promise(() => {})) } }
    vi.resetModules()
    const { openDesk } = await tab.run(() => import('./testDesk'))
    const desk = tab.run(() => openDesk(own, id, () => gated(own.store)))
    const me = { crash: tab.crash, desk, run: tab.run }
    windows.add(me)
    const gone = (): void => void windows.delete(me)
    await later(10)

    const shown = async (writer: 'here' | 'known', since?: OpenPage<Gate> | null): Promise<TestPage> => {
      await until(() => !!desk.page() && desk.page()?.opened !== since?.opened && (writer === 'here' ? desk.writer() === 'here' : desk.writer() !== 'waiting'))
      // The page's own effects run after it is painted.
      await later(50)
      return pageOf(desk.page()!.opened.readAt)
    }
    function pageOf(readAt: number): TestPage {
      const gate = desk.page()!.gate
      const page = (): OpenPage<Gate> => {
        const now = desk.page()
        if (now?.opened.readAt !== readAt) throw new Error('This page is closed.')
        return now
      }
      return {
        holds: () => page().holds(),
        type: (what) => tab.run(() => page().type(what)),
        hold(step) {
          const held = gate.hold(step)
          const letGo = async (go: () => void): Promise<void> => {
            if (!held.waits()) throw new Error('No save is waiting at that step.')
            go()
            await later(0)
          }
          return { waits: held.waits, land: () => letGo(held.go), refuse: (how) => letGo(() => held.fail(how === 'for good')) }
        },
        holdAnswers() {
          const held = gate.holdAnswers()
          return {
            waits: held.waits,
            async land() {
              if (!held.waits()) throw new Error('No answer is waiting.')
              held.go()
              await later(0)
            },
          }
        },
        saysCannotSave: () => page().saysCannotSave(),
        says: () => page().says(),
        section: () => page().opened.sectionId,
        contents: () =>
          page()
            .contents()
            .map((c) => sectionIds.indexOf(c)),
      }
    }

    return {
      async open(sectionId) {
        const before = desk.page()
        await during(tab.run(() => desk.open(sectionId)))
        return shown('known', before)
      },
      async take(sectionId) {
        const before = desk.page()
        await during(tab.run(() => desk.open(sectionId)))
        const page = await shown('known', before)
        if (desk.writer() === 'here') return page
        const readOnly = desk.page()
        await during(tab.run(() => desk.writeHere()))
        return shown('here', readOnly)
      },
      async leave() {
        await during(tab.run(() => desk.leave()))
        await until(() => !desk.page())
      },
      async rename(title) {
        await tab.run(() => desk.rename(title))
        await later(3000)
      },
      librarySaysCannotSave: () => desk.librarySaysCannotSave(),
      libraryReadAgain: () => desk.libraryReadAgain(),
      async saveCopy() {
        const files = tab.run(() => desk.saveCopy())
        await later(10)
        return files
      },
      hide: tab.hide,
      show: tab.show,
      close() {
        tab.close()
        gone()
      },
    }
  }

  const text = async (): Promise<string> => (await openPiece(deps, id))!.sections.find((s) => s.sectionId === first)!.content
  const moments = () => momentsOf(deps, id, first)

  return {
    sectionIds,
    window: openWindow,
    later,
    async launch() {
      for (const w of windows) w.crash()
      windows.clear()
      await later(100)
      const window = await openWindow()
      for (const { desk, run } of windows) await during(run(() => desk.settleLastSession()))
      await later(100)
      return window
    },
    piece: async () => (await storedPiece(deps, id))!,
    text,
    keptMoments: async () => (await moments()).filter((m) => m.kept).map((m) => m.content),
    store: async (words) => write(deps, (await storedPiece(deps, id))!, first, words),
    retitle: async (title) => renameSection(deps, (await storedPiece(deps, id))!, first, title),
    async storeToday(words) {
      const today = withDay(deps, (await storedPiece(deps, id))!, isoDay(new Date()))
      // A day is stored by its first words, which then go.
      for (const text of words ? [words] : ['x', '']) await write(deps, today.piece, today.sectionId, text)
    },
    async today() {
      const days = (await openPiece(deps, id))!.sections.filter((s) => s.title === isoDay(new Date()))
      const out = []
      for (const d of days) out.push({ text: d.content, kept: (await momentsOf(deps, id, d.sectionId)).filter((m) => m.kept).map((m) => m.content) })
      return out
    },
    async leftAside(words, from) {
      const piece = (await storedPiece(deps, id))!
      const page = crypto.randomUUID()
      const entry = { piece, pieceId: id, sectionId: first, name: 'x.md', markdown: words, title: null, titles: {}, from: [{ print: printOf(from) }] }
      localStorage.setItem(`elbowpatch.unsaved.${first}.${page}`, JSON.stringify({ ...entry, at: Date.now(), page }))
    },
    async chapterLeaves(how) {
      const [into, sectionId] = sectionIds as [string, string]
      if (how === 'removed') {
        await write(deps, (await storedPiece(deps, id))!, sectionId, '')
        if (!(await removeChapter(deps, id, { sectionId, held: [] }))) throw new Error('The chapter was not removed.')
      } else {
        const whole = (await openPiece(deps, id))!.sections[1]!.content
        await rejoinChapter(deps, id, { sectionId, into, whole, seam: { front: 'apart', ending: '', raw: false, escaped: false } })
      }
    },
    everywhere: async () => [await text(), ...(await moments()).map((m) => m.content), ...[...windows].flatMap((w) => w.run(() => w.desk.putAside(first)))],
  }
}

export function closeApp(): void {
  closeBrowser()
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

type Gate = ReturnType<typeof gated>

/** The store as one page reaches it: from a step on, its transactions wait before they start. */
function gated(store: Store) {
  let step = 0
  let from = Number.POSITIVE_INFINITY
  let broken = false
  let waiting: { go(): void; fail(): void }[] = []
  let answers: (() => void)[] | null = null
  const full = (): DOMException => new DOMException('The disk is full.', 'QuotaExceededError')
  const letGo = (): typeof waiting => {
    from = Number.POSITIVE_INFINITY
    const those = waiting
    waiting = []
    return those
  }
  const gate: Store = {
    async transaction(fn) {
      if (++step >= from) await new Promise<void>((go, no) => waiting.push({ go, fail: () => no(full()) }))
      if (broken) throw full()
      const answer = await store.transaction(fn)
      const held = answers
      if (held) await new Promise<void>((go) => held.push(go))
      return answer
    },
  }
  return {
    store: gate,
    holdAnswers() {
      const held: (() => void)[] = []
      answers = held
      return {
        waits: () => held.length > 0,
        go() {
          answers = null
          for (const go of held.splice(0)) go()
        },
      }
    },
    hold(steps = 1) {
      from = step + steps
      return {
        waits: () => waiting.length > 0,
        go: () => letGo().forEach((w) => void w.go()),
        fail(forGood: boolean) {
          broken = forGood
          letGo().forEach((w) => void w.fail())
        },
      }
    },
  }
}

// For tests: what a browser gives every window of an app, as far as saving uses it. One localStorage whose changes the
// other windows hear, one set of Web Locks, one BroadcastChannel; and for each window its own timers, listeners and end.
// Time is false (vitest's timers) from `openBrowser` to `closeBrowser`.

import { vi } from 'vitest'

interface Context<T> {
  run<R>(value: T, fn: () => R): R
  getStore(): T | undefined
}
declare const process: { getBuiltinModule(name: 'node:async_hooks'): { AsyncLocalStorage: new <T>() => Context<T> } }

/** Whose code is running, through every wait. */
const running = new (process.getBuiltinModule('node:async_hooks').AsyncLocalStorage)<Tab>()

type Listener = (event: never) => void

export interface Tab {
  alive: boolean
  /** Runs code as this window's: what it asks of the browser, now and after any wait, is asked by it. */
  run<T>(fn: () => T): T
  /** The tab goes to the background. */
  hide(): void
  /** The writer comes back to it. */
  show(): void
  /** The tab is closed: the page hears it, and has no time for more than that. */
  close(): void
  /** The window is gone, unheard. */
  crash(): void
}

export interface Browser {
  tab(): Tab
}

/** What a window listens to, by event, on its window and its document. */
type Listeners = Map<string, Set<Listener>>
interface OpenTab extends Tab {
  listeners: Listeners
  visibility: 'visible' | 'hidden'
}

export function openBrowser(): Browser {
  vi.useFakeTimers()
  const tabs = new Set<OpenTab>()
  const current = (): OpenTab => {
    const tab = running.getStore() as OpenTab | undefined
    if (!tab) throw new Error('No window is running: ask through a tab.')
    return tab
  }
  const others = (): OpenTab[] => [...tabs].filter((t) => t !== running.getStore())
  const fire = (tab: OpenTab, type: string, event: object = {}): void =>
    tab.run(() => {
      for (const heard of [...(tab.listeners.get(type) ?? [])]) heard(event as never)
    })

  // A timer belongs to the window that set it, and never fires once that is gone.
  for (const name of ['setTimeout', 'setInterval'] as const) {
    const set = globalThis[name] as (fn: () => void, ms?: number) => unknown
    vi.stubGlobal(name, (fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      const tab = running.getStore()
      return set(() => (tab ? tab.alive && tab.run(() => fn(...args)) : fn(...args)), ms)
    })
  }
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const late = new AbortController()
    setTimeout(() => late.abort(new DOMException('Too long.', 'TimeoutError')), ms)
    return late.signal
  })

  const target = {
    addEventListener(type: string, heard: Listener): void {
      const { listeners } = current()
      listeners.set(type, (listeners.get(type) ?? new Set()).add(heard))
    },
    removeEventListener: (type: string, heard: Listener): void => void current().listeners.get(type)?.delete(heard),
  }
  const locks = webLocks(current)
  vi.stubGlobal('window', target)
  vi.stubGlobal('document', {
    ...target,
    get visibilityState() {
      return current().visibility
    },
  })
  vi.stubGlobal('navigator', { language: 'en', locks })
  vi.stubGlobal(
    'localStorage',
    sharedStorage(
      () => running.getStore()?.alive !== false,
      (key, newValue) => {
        for (const tab of others()) setTimeout(() => tab.alive && fire(tab, 'storage', { key, newValue }), 0)
      },
    ),
  )
  const channels = new Set<Channel>()
  class Channel {
    readonly #heard = new Set<Listener>()
    readonly #tab = current()
    constructor(readonly name: string) {
      channels.add(this)
    }
    postMessage(data: unknown): void {
      for (const c of channels)
        if (c !== this && c.name === this.name)
          setTimeout(() => c.#tab.alive && c.#tab.run(() => [...c.#heard].forEach((heard) => void heard({ data } as never))), 0)
    }
    addEventListener(_: string, heard: Listener): void {
      this.#heard.add(heard)
    }
    removeEventListener(_: string, heard: Listener): void {
      this.#heard.delete(heard)
    }
  }
  vi.stubGlobal('BroadcastChannel', Channel)

  return {
    tab(): Tab {
      const tab: OpenTab = {
        alive: true,
        listeners: new Map(),
        visibility: 'visible',
        run: (fn) => running.run(tab, fn),
        hide() {
          tab.visibility = 'hidden'
          fire(tab, 'visibilitychange')
        },
        show() {
          tab.visibility = 'visible'
          fire(tab, 'visibilitychange')
        },
        close() {
          fire(tab, 'pagehide')
          tab.crash()
        },
        crash() {
          tab.alive = false
          tabs.delete(tab)
          locks.letGoOf(tab)
        },
      }
      tabs.add(tab)
      return tab
    },
  }
}

export function closeBrowser(): void {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
}

function sharedStorage(alive: () => boolean, changed: (key: string, value: string | null) => void): Storage {
  const entries = new Map<string, string>()
  return {
    get length() {
      return entries.size
    },
    key: (i) => [...entries.keys()][i] ?? null,
    getItem: (key) => entries.get(key) ?? null,
    setItem(key, value) {
      if (!alive() || entries.get(key) === value) return
      entries.set(key, value)
      changed(key, value)
    },
    removeItem(key) {
      if (alive() && entries.delete(key)) changed(key, null)
    },
    clear: () => entries.clear(),
  }
}

interface Ask {
  tab: Tab
  name: string
  granted: boolean
  grant(): void
  refuse(why: unknown): void
}

/** Exclusive locks alone: waiting with a signal to stop, stealing, asking only for a free one, and asking which are held. */
function webLocks(current: () => Tab) {
  let asks: Ask[] = []
  const next = (name: string): void => {
    const first = asks.find((a) => a.name === name)
    if (first && !first.granted) first.grant()
  }
  const drop = (ask: Ask): void => {
    asks = asks.filter((a) => a !== ask)
    next(ask.name)
  }
  return {
    request(
      name: string,
      options: { signal?: AbortSignal; steal?: boolean; ifAvailable?: boolean },
      use: (lock: object | null) => Promise<unknown>,
    ): Promise<unknown> {
      const tab = current()
      if (options.ifAvailable && asks.some((a) => a.name === name)) return tab.run(async () => use(null))
      return new Promise((resolve, reject) => {
        const ask: Ask = {
          tab,
          name,
          granted: false,
          grant() {
            ask.granted = true
            void tab
              .run(async () => use({ name }))
              .then(resolve, reject)
              .finally(() => drop(ask))
          },
          refuse(why) {
            asks = asks.filter((a) => a !== ask)
            reject(why)
          },
        }
        if (options.steal) {
          asks.find((a) => a.name === name && a.granted)?.refuse(new DOMException('Stolen.', 'AbortError'))
          asks.unshift(ask)
        } else asks.push(ask)
        options.signal?.addEventListener('abort', () => {
          if (ask.granted || !asks.includes(ask)) return
          ask.refuse(options.signal!.reason)
          next(name)
        })
        next(name)
      })
    },
    query: async () => ({
      held: asks.filter((a) => a.granted).map(({ name }) => ({ name })),
      pending: asks.filter((a) => !a.granted).map(({ name }) => ({ name })),
    }),
    letGoOf(tab: Tab): void {
      const names = new Set(asks.map((a) => a.name))
      asks = asks.filter((a) => a.tab !== tab)
      for (const name of names) next(name)
    },
  }
}

// For tests: one window of the app, down to its saving. The hooks, the stores and the lock are the app's own, and this
// file is loaded anew for each window, so none shares memory with another (testWindows.ts).
//
// What is still copied, being woven into the screens: from App, saveFirst, how a section is opened, left and taken, and
// which piece this window is taken to hold when words put aside are settled;
// from Page, what its text and title fields hold, going on as the day the journal lists (onDayListed), what stands before the calm line at its foot, putting words aside before another
// section (leaveFor), telling the names store what is typed (nameTyped), and taking a name given elsewhere while it is open (takeName).

import { createElement, Fragment, type ReactElement, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { render } from 'react-dom'
import { writerLock } from '../../adapters/writer-lock'
import { parse, serialize } from '../../domain/markdown'
import type { Piece } from '../../domain/model'
import { type Deps, sectionIn, storedPiece } from '../../domain/pieces'
import type { Store } from '../../domain/ports'
import type { Editor } from '../../page/editor'
import { useCannotSave } from '../library/useCannotSave'
import { fillTitleFields, keptFor, type Opened, type TitleRefs } from '../page/fields'
import type { Held, Saving } from '../page/saving'
import { useOutline } from '../page/useOutline'
import { useSaving } from '../page/useSaving'
import { useToSayLine } from '../page/useToSayLine'
import { names } from '../stores/names'
import { unsaved } from '../stores/unsaved'
import { onDayListed } from './openAt'
import { settled } from './settled'
import { settleLastSession } from './settleLastSession'
import { useNames } from './useNames'
import { useSettling } from './useSettling'
import { useWriterLock, type Writer } from './useWriterLock'

/** App. */
const MAX_WAIT = 1500

/** What a page holds, or what a writer changes on it. */
export type OnPage = Partial<Pick<Held, 'title' | 'bookTitle' | 'subtitle'> & { markdown: string }>

export interface OpenPage<G> {
  gate: G
  opened: Opened
  holds(): Held
  type(what: OnPage): void
  saysCannotSave(): boolean
  /** The calm line at its foot that says other words were kept, or that a chapter is back. */
  says(): string | null
  /** The chapters its Contents lists. */
  contents(): string[]
  /** Page, leaveFor. */
  leaveFor(): void
}

export interface Desk<G> {
  page(): OpenPage<G> | null
  writer(): Writer
  open(sectionId?: string): Promise<void>
  writeHere(): Promise<void>
  leave(): Promise<void>
  rename(title: string): Promise<void>
  librarySaysCannotSave(): boolean
  /** How often the library was read again because words put aside were settled while the app ran. */
  libraryReadAgain(): number
  /** *Save a copy* in the library: the files it hands over. */
  saveCopy(): { name: string; text: string }[]
  putAside(sectionId: string): string[]
  settleLastSession(): Promise<void>
}

/** `gate` stands between a page and the store: each page asks for its own. */
export function openDesk<G extends { store: Store }>(deps: Deps, pieceId: string, gate: () => G): Desk<G> {
  const lock = writerLock()
  let page: OpenPage<G> | null = null
  let readAgain = 0
  let app!: Pick<Desk<G>, 'writer' | 'open' | 'writeHere' | 'leave' | 'librarySaysCannotSave' | 'saveCopy'> & { rename(piece: Piece, title: string): void }

  function App(): ReactElement {
    const [opened, setOpened] = useState<Opened | null>(null)
    const flushPage = useRef<(() => Promise<void>) | null>(null)
    const reshapePage = useRef<Saving['reshape'] | null>(null)
    const closing = useRef<Promise<void>>(Promise.resolve())
    const saveFirst = useCallback(
      () => Promise.race([Promise.all([flushPage.current?.(), settled(closing.current)]), new Promise((r) => setTimeout(r, MAX_WAIT))]),
      [],
    )
    const holdsPiece = useRef<(id: string) => boolean>(() => false)
    const { open } = useSettling({ deps, lock, ready: true, holds: (id) => holdsPiece.current(id), onSettled: () => void readAgain++ })
    const { writer, holds, writeHere } = useWriterLock(lock, opened?.piece.id, flushPage, closing)
    holdsPiece.current = (id) => id === opened?.piece.id && holds()
    const { rename } = useNames({ deps, ready: true, pieces: [], refresh: async () => {} })
    const { said, saveCopy } = useCannotSave()
    app = {
      writer: () => writer,
      async open(sectionId) {
        page?.leaveFor()
        await saveFirst()
        setOpened(await open(pieceId, sectionId))
      },
      writeHere: () =>
        writeHere(async () => {
          setOpened(await open(pieceId, opened?.sectionId))
        }),
      async leave() {
        await saveFirst()
        setOpened(null)
      },
      rename,
      librarySaysCannotSave: () => said,
      saveCopy() {
        const files: { name: string; text: string }[] = []
        saveCopy((name, text) => void files.push({ name, text }))
        return files
      },
    }
    const onScreen =
      opened &&
      createElement(Page, {
        key: opened.readAt,
        opened,
        writer,
        flushRef: flushPage,
        reshapeRef: reshapePage,
        closingRef: closing,
        onDayListed: (day) => setOpened((now) => (now?.readAt === opened.readAt ? onDayListed(now, day) : now)),
      })
    return createElement(Fragment, null, onScreen)
  }

  interface PageProps extends Pick<Parameters<typeof useSaving>[0], 'opened' | 'flushRef' | 'reshapeRef' | 'closingRef'> {
    writer: Writer
    onDayListed(sectionId: string): void
  }

  function Page({ opened, writer, onDayListed, ...refs }: PageProps): null {
    const { piece, sectionId } = opened
    const [mine] = useState(gate)
    const titlePage = piece.kind !== 'essay' && piece.sections[0]?.sectionId === sectionId
    // As the editor gives the words back: not always as they were written.
    const words = useRef(serialize(parse(keptFor(opened)?.markdown ?? opened.content)))
    const titles: TitleRefs = { title: useRef(null), bookTitle: useRef(null), subtitle: useRef(null) }
    const [first] = useState(titles)
    useLayoutEffect(() => {
      first.title.current = field()
      if (titlePage) {
        first.bookTitle.current = field()
        first.subtitle.current = field()
      }
      fillTitleFields(opened, { title: first.title.current, bookTitle: first.bookTitle.current, subtitle: first.subtitle.current })
    }, [first, opened, titlePage])

    const readOnly = writer !== 'here'
    const { saving, failed } = useSaving({
      deps: { ...deps, store: mine.store },
      opened,
      editor: () => ({ markdown: () => words.current }) as Editor,
      titles,
      givenName: () => null,
      readOnly,
      place: () => undefined,
      pages: () => ({ screen: 'phone', count: 1 }),
      onStored(stored) {
        live.stored(stored)
        const listed = sectionIn(stored, piece, sectionId)
        if (listed !== sectionId && words.current) onDayListed(listed)
      },
      ...refs,
    })
    const live = useOutline(deps, piece, sectionId, 0)
    const line = useToSayLine({ deps, piece, sectionId, live, writes: !readOnly, free: !failed })

    const now: OpenPage<G> = {
      gate: mine,
      opened,
      holds: () => ({
        markdown: words.current,
        title: titles.title.current?.textContent ?? null,
        bookTitle: titles.bookTitle.current?.textContent ?? null,
        subtitle: titles.subtitle.current?.textContent ?? null,
      }),
      type({ markdown, ...fields }) {
        if (readOnly || !saving) throw new Error('This page is read-only.')
        if (markdown !== undefined) words.current = markdown
        for (const [name, text] of Object.entries(fields)) {
          const el = titles[name as keyof typeof fields].current
          if (!el || (name === 'title' && piece.kind === 'journal')) throw new Error(`This page has no ${name} to write in.`)
          el.textContent = text
        }
        const name = piece.kind === 'essay' ? fields.title : fields.bookTitle
        if (name !== undefined && name !== null) {
          names.typed(piece.id, name)
          saving.nameTyped(name)
        }
        saving.touch()
      },
      // The foot says that another window writes before it says this (StatusLine).
      saysCannotSave: () => failed && writer !== 'elsewhere',
      says: () => line,
      contents: () => live.outline.sections.map((s) => s.sectionId),
      leaveFor: () => saving?.journal(),
    }
    const taking = useRef(saving)
    taking.current = saving
    useLayoutEffect(
      () =>
        names.onGiven((k) => {
          const el = piece.kind === 'essay' ? first.title.current : first.bookTitle.current
          if (k.piece.id !== piece.id || k.title === el?.textContent) return
          if (el) el.textContent = k.title
          taking.current?.named(k.title)
        }),
      [first, piece],
    )
    const latest = useRef(now)
    latest.current = now
    if (page?.opened.readAt === opened.readAt) page = now
    // Last, so it is closed after its saving: only then do the title fields go, as the page's elements do.
    useLayoutEffect(() => {
      page = latest.current
      return () => {
        page = null
        first.title.current = null
        first.bookTitle.current = null
        first.subtitle.current = null
      }
    }, [first])
    return null
  }

  render(createElement(App, null), {} as HTMLElement)

  return {
    page: () => page,
    writer: () => app.writer(),
    open: (sectionId) => app.open(sectionId),
    writeHere: () => app.writeHere(),
    leave: () => app.leave(),
    async rename(title) {
      app.rename((await storedPiece(deps, pieceId))!, title)
    },
    librarySaysCannotSave: () => app.librarySaysCannotSave(),
    libraryReadAgain: () => readAgain,
    saveCopy: () => app.saveCopy(),
    putAside: (sectionId) => unsaved.of(sectionId).map((u) => u.markdown),
    settleLastSession: () => settleLastSession(deps, lock),
  }
}

/** A title field, as far as filling and reading it goes. */
function field(): HTMLHeadingElement {
  return { textContent: '', childNodes: [{ nodeName: 'BR' }], firstChild: { nodeName: 'BR' }, toggleAttribute() {} } as unknown as HTMLHeadingElement
}

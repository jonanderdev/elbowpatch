import { type ComponentProps, type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
import { keepCopy } from '../../domain/copies'
import { pieceAsMarkdown } from '../../domain/export'
import { libraryReader, type SectionWords, shown } from '../../domain/libraryWords'
import type { Moment } from '../../domain/lookBack'
import type { Kind, Piece } from '../../domain/model'
import { type Deps, neverStored, newPiece, openPiece, putAway, type Removed, recover, restore, withChapter, withDay } from '../../domain/pieces'
import type { WriterLock } from '../../domain/ports'
import { forgetPutAway, thin } from '../../domain/thinning'
import { isoDay } from '../../domain/words'
import { download } from '../files/download'
import { downloadEverything } from '../files/everything'
import { savePdf } from '../files/pdfFile'
import { Library } from '../library/Library'
import { titleOf } from '../page/fields'
import { type OpenAt, type Opened, Page } from '../page/Page'
import { raiseKeyboard } from '../page/useFocusOnOpen'
import { type Area, Settings } from '../settings/Settings'
import { readLast, writeLast } from '../stores/last'
import { named, names } from '../stores/names'
import { type BringBackLine, type BringBackRequest, type PartBack, TimeMachine } from '../timeMachine/TimeMachine'
import { bringSectionBack } from './bringBack'
import { askToPersist } from './persist'
import { replayJournal } from './replay'
import { settled, settledWithin } from './settled'
import { replayNames } from './storeNames'
import { thinningGate } from './thinningGate'
import { useBookNumbers } from './useBookNumbers'
import { useNames } from './useNames'
import { useNewDay } from './useNewDay'
import { useRoute } from './useRoute'
import { useTimeMachine } from './useTimeMachine'
import { useWriterLock } from './useWriterLock'

/** Counts the sections read from storage, so each reading opens a new page. */
let reads = 0
/** A journal's day not stored yet is asked for by its date. */
const DATE = /^\d{4}-\d{2}-\d{2}$/
/** The longest the way back to the library waits for the last words, in ms. */
const MAX_WAIT = 1500
/** The least time the launch screen shows, from its first frame, in ms. */
const MIN_LAUNCH = 1000

/** When the app has a moment to spare. */
const whenIdle = (f: () => void): void => void (window.requestIdleCallback ?? ((g: () => void) => setTimeout(g, 3000)))(() => f())

const AREAS: Record<string, Area> = {
  '/settings/export': 'export',
  '/settings/put-away': 'put-away',
  '/settings/help': 'help',
  '/settings/help/home-screen': 'home-screen',
  '/settings/about': 'about',
}

export function App({ deps, lock }: { deps: Deps; lock: WriterLock }): ReactElement | null {
  const [route, go] = useRoute()
  const [ready, setReady] = useState(false)
  const [pieces, setPieces] = useState<Piece[]>([])
  const [opened, setOpened] = useState<Opened | null>(null)
  // The day the library shows, which changes with what it has read, so its days and their words always go together.
  const [today, setToday] = useState(() => isoDay(new Date()))
  // Thinning and the end of put-away pieces' 30 days, which wait while the Time Machine is open.
  const [thinning] = useState(() => thinningGate((held) => forgetPutAway(deps).then(() => thin(deps, held)), whenIdle))

  const [everything, setEverything] = useState<Piece[]>([])
  const [words, setWords] = useState<SectionWords>(new Map())
  const [readLibrary] = useState(() => libraryReader(deps))
  const refresh = useCallback(async () => {
    // With the words of the piece that will lie open: the one this device opened last.
    const day = isoDay(new Date())
    const read = await readLibrary(shown(readLast(), day))
    setToday(day)
    setPieces(read.pieces)
    setWords(read.words)
    setEverything(await deps.store.transaction((tx) => tx.pieces()))
  }, [deps, readLibrary])

  const open = useCallback(
    /** Opens a piece: at the section asked for, else the writer's place, else the first chapter. A journal opens on the day asked for, else today. */
    async (pieceId: string, wanted?: string): Promise<Opened | null> => {
      // Asked for before the read too: stored meanwhile, a new name is gone from there, and may not be in what was read.
      const given = names.get(pieceId)
      const found = await openPiece(deps, pieceId)
      // A put-away piece waits in Settings; a URL or the Back button does not open it.
      if (!found || found.piece.putAwayAt !== undefined) return null
      // Under a new name the database has not taken yet.
      let piece = named(found.piece, names.get(pieceId) ?? given)
      let sectionId: string
      if (piece.kind === 'journal') {
        const day = piece.sections.find((s) => s.sectionId === wanted)?.title ?? (wanted && DATE.test(wanted) ? wanted : isoDay(new Date()))
        ;({ piece, sectionId } = withDay(deps, piece, day))
      } else {
        const sections = piece.sections
        const there = (id: string | undefined): boolean => sections.some((s) => s.sectionId === id)
        sectionId = [wanted, piece.place?.sectionId].find(there) ?? sections[0]!.sectionId
      }
      const section = found.sections.find((s) => s.sectionId === sectionId)
      return { piece, sectionId, content: section?.content ?? '', updatedAt: section?.updatedAt, readAt: ++reads }
    },
    [deps],
  )

  // Startup (0010): open the store and run its migrations, bring back text a
  // crash left, lay out the last piece behind the library, wait for the fonts,
  // then let the launch screen go.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per app load, with what it was started with.
  useEffect(() => {
    void (async () => {
      try {
        await recover(deps)
        await replayJournal(deps, lock)
      } catch {
        // Nothing to recover is not a reason to stop; a store that cannot open shows on the first save.
      }
      await replayNames(deps)
      await refresh().catch(() => {})
      const wanted = route.startsWith('/p/') ? route.slice(3) : readLast()
      if (wanted) setOpened(await open(wanted).catch(() => null))
      await document.fonts.ready
      // The launch screen stays a moment even when everything is ready at once: a flash reads as a glitch.
      const shown = Number(document.documentElement.dataset.launchShown ?? performance.now())
      await new Promise((r) => setTimeout(r, Math.max(0, MIN_LAUNCH - (performance.now() - shown))))
      setReady(true)
      document.getElementById('launch')?.setAttribute('hidden', '')
      // Thinning and the end of put-away pieces' 30 days run afterwards, when idle (0010).
      whenIdle(thinning.start)
    })()
  }, [])

  // The open page's save, for whoever needs it first (another window, an export, the library);
  // and its last save as it closes, which the lock is let go only after.
  const flushPage = useRef<(() => Promise<void>) | null>(null)
  const closing = useRef<Promise<void>>(Promise.resolve())
  /** The open page saved, and the last one's closing save done; never waiting long for either. */
  const saveFirst = useCallback(
    () => Promise.race([Promise.all([flushPage.current?.(), settled(closing.current)]), new Promise((r) => setTimeout(r, MAX_WAIT))]),
    [],
  )

  // The library as it stands holds what the page held. Not from the moment a page is open: left by the Back button,
  // which changes the route at once, the page is covered and saves as ever, and the library waits for that.
  const [current, setCurrent] = useState(true)

  // Following the route: a piece opens, or the library comes back over the page.
  const openedId = opened?.piece.id
  useEffect(() => {
    if (!ready) return
    if (route === '/' && !current) {
      let left = false
      void settledWithin(saveFirst().then(refresh), MAX_WAIT).then(() => {
        if (!left) setCurrent(true)
      })
      return () => {
        left = true
      }
    }
    if (route === '/' || route.startsWith('/settings')) {
      setCurrent(true)
      void refresh().catch(() => {})
      return
    }
    const id = route.startsWith('/p/') ? route.slice(3) : ''
    if (openedId === id) {
      setCurrent(false)
      return
    }
    void open(id).then((next) => {
      if (next) return setOpened(next)
      setCurrent(true)
      go('/')
    })
  }, [route, ready, openedId, current, open, refresh, go, saveFirst])

  useEffect(() => {
    if (openedId) writeLast(openedId)
  }, [openedId])

  const [counted, setCounted] = useState(0)
  useBookNumbers({
    deps,
    ready,
    openId: openedId,
    pieces,
    onCounted() {
      setCounted((n) => n + 1)
      void refresh().catch(() => {})
    },
  })

  const reshapePage = useRef<ComponentProps<typeof Page>['reshapeRef']['current']>(null)
  const { writer, holds, writeHere } = useWriterLock(lock, opened?.piece.id, flushPage, closing)

  const timeMachine = useTimeMachine(thinning, saveFirst)

  // A section brought back to a moment (#77, Bring back). The page stores what it holds and is sealed, one transaction
  // brings the text back, and the page reopens on that section by name: stored and at hand, at its opening page, with
  // the line. Until then the page stays covered, whatever closes the Time Machine meanwhile, and a second press waits for nothing.
  const [bringing, setBringing] = useState(false)
  const bringingNow = useRef(false)
  const bringBackTo = async (moment: BringBackRequest, line: BringBackLine): Promise<void> => {
    if (!opened || bringingNow.current) return
    bringingNow.current = true
    setBringing(true)
    let landed = false
    try {
      const done = await bringSectionBack(
        { deps, pieceId: opened.piece.id, pageSectionId: opened.sectionId, reshape: () => reshapePage.current, writes: holds },
        moment,
      )
      if (!done) return void timeMachine.leave()
      landed = true
      timeMachine.leave(() => {
        ++chosen.current
        going.current = ''
        setOpened({
          piece: done.piece,
          sectionId: done.sectionId,
          content: done.content,
          updatedAt: done.updatedAt,
          at: 'opening',
          line: typeof line === 'function' ? line(done.piece) : line,
          readAt: ++reads,
        })
        bringingNow.current = false
        setBringing(false)
      })
      void refresh().catch(() => {})
    } finally {
      if (!landed) {
        bringingNow.current = false
        setBringing(false)
      }
    }
  }

  // Another section of the open piece. The lock is the piece's, so it stays. The last chapter chosen
  // wins, should the writer choose again while a save runs.
  const chosen = useRef(0)
  /** Where the opening under way is going: a key held down asks again and again, and if each asking replaced the last, none would finish. */
  const going = useRef('')
  const openSection = async (draft: Piece, sectionId: string, writing: boolean, at: OpenAt): Promise<void> => {
    const where = `${sectionId}:${at}`
    if (going.current === where) return
    going.current = where
    const turn = ++chosen.current
    await saveFirst()
    const next = await open(draft.id, sectionId).catch(() => undefined)
    if (going.current === where) going.current = ''
    if (next === undefined || turn !== chosen.current) return
    // Nothing stored yet: a journal's day joins an empty draft, by its date; a book keeps its first chapter.
    const unstored = draft.kind === 'journal' ? withDay(deps, { ...draft, sections: [] }, sectionId) : { piece: neverStored(draft), sectionId }
    const there = next ?? { ...unstored, content: '', readAt: ++reads }
    setOpened({ ...there, at, writing })
  }

  // A passage brought back from the Time Machine: the Time Machine closes onto the page, and the page puts it in.
  // The page that has the section already has it in at once; another section opens first, saved as any is.
  const bringPart = ({ sectionId, passage, from }: PartBack): void => {
    if (bringingNow.current || !holds()) return
    const bringing = { passage, from }
    timeMachine.leave(() => {
      if (!opened) return
      if (opened.sectionId === sectionId) {
        setOpened((now) => now && { ...now, bringing })
        return
      }
      const turn = ++chosen.current
      void (async () => {
        await saveFirst()
        const next = await open(opened.piece.id, sectionId).catch(() => undefined)
        if (next && turn === chosen.current) setOpened({ ...next, bringing })
      })()
    })
  }

  // A new chapter at the end of the book or right after a chapter, read from what is stored once the
  // section left is saved. It is not stored yet: it joins the piece with its first words or title, so one
  // left empty is gone.
  const newChapter = async (draft: Piece, after?: string): Promise<void> => {
    const turn = ++chosen.current
    await saveFirst()
    const next = await open(draft.id).catch(() => undefined)
    if (next === undefined || turn !== chosen.current) return
    const { piece, sectionId } = withChapter(deps, next?.piece ?? neverStored(draft), after)
    setOpened({ piece, sectionId, content: '', fresh: true, readAt: ++reads })
  }

  // A chapter started in the text is already stored, and everything it opens with is at hand: reading
  // it back could fail, and leave the writer on a page that no longer writes.
  const chapterStarted = (piece: Piece, sectionId: string, content: string): void => {
    ++chosen.current
    going.current = ''
    setOpened({ piece, sectionId, content, updatedAt: piece.updatedAt, fresh: true, readAt: ++reads })
  }

  // Undo put a chapter back: the chapter before it is stored and at hand, as above, and opens at the join.
  const chapterRejoined = (piece: Piece, sectionId: string, content: string): void => {
    ++chosen.current
    going.current = ''
    setOpened({ piece, sectionId, content, updatedAt: piece.updatedAt, at: 'join', writing: true, readAt: ++reads })
  }

  // The chapter on the page left the book: the one named is stored and at hand, as above, and opens at its opening page.
  const chapterRemoved = ({ piece, sectionId, content, updatedAt }: Removed, writing: boolean): void => {
    ++chosen.current
    going.current = ''
    setOpened({ piece, sectionId, content, updatedAt, at: 'opening', writing, readAt: ++reads })
  }

  // The chapter on the page became the first: stored and at hand, as above, it opens again at the writer's place.
  const chapterReopened = (piece: Piece, sectionId: string, content: string): void => {
    ++chosen.current
    going.current = ''
    setOpened({ piece, sectionId, content, updatedAt: piece.updatedAt, readAt: ++reads })
  }

  // A moment kept as a new essay: stored whole first, so a failure leaves nothing made. It opens at once, from
  // what was just written, once the Time Machine and its history entry are gone; the route follows in the same step.
  const keepCopyOf = async (pieceId: string, from: Moment, line: string): Promise<void> => {
    const copy = await keepCopy(deps, pieceId, from)
    const section = copy.sections[0]!
    timeMachine.leave(() => {
      ++chosen.current
      going.current = ''
      setOpened({ piece: copy, sectionId: section.sectionId, content: from.content, updatedAt: copy.updatedAt, readAt: ++reads, line })
      go(`/p/${copy.id}`)
      void refresh().catch(() => {})
    })
  }

  // Save first, so the library already lists what was just written; never wait long for it, nor for the read after.
  // The first save also opens the database; a stuck one never holds the writer on the page for long.
  const toLibrary = async (): Promise<void> => {
    await settledWithin(saveFirst().then(refresh), MAX_WAIT)
    setCurrent(true)
    go('/')
  }

  const startNew = (kind: Kind) => {
    raiseKeyboard()
    let piece = newPiece(deps, kind, navigator.language || 'en')
    let sectionId = piece.sections[0]?.sectionId ?? ''
    if (kind === 'journal') ({ piece, sectionId } = withDay(deps, piece, isoDay(new Date())))
    setOpened({ piece, sectionId, content: '', fresh: true, readAt: ++reads })
    go(`/p/${piece.id}`)
  }

  const renaming = useNames({ deps, ready, pieces, saveFirst, refresh })

  useNewDay(today, () => void refresh().catch(() => {}))

  if (!ready) return null
  const inSettings = route.startsWith('/settings')
  // The library stays over the page until the piece asked for is the one open: never a frame
  // of the piece open before it.
  const wanted = route.startsWith('/p/') ? route.slice(3) : null
  const inLibrary = (!wanted || opened?.piece.id !== wanted) && !inSettings

  return (
    <>
      {opened && (
        <Page
          // A new page for each section opened, and again when it is read anew (Write here).
          key={`${opened.piece.id}:${opened.sectionId}:${opened.readAt}`}
          deps={deps}
          opened={opened}
          writer={writer}
          onWriteHere={() =>
            // The other window has saved: start from what it left.
            void writeHere(async () => {
              const fresh = opened && (await open(opened.piece.id, opened.sectionId))
              if (fresh) setOpened(fresh)
            })
          }
          flushRef={flushPage}
          reshapeRef={reshapePage}
          closingRef={closing}
          covered={inLibrary || inSettings || !!timeMachine.looking || bringing}
          counted={counted}
          onLibrary={() => void toLibrary()}
          onOpenSection={(sectionId, writing, at) => void openSection(opened.piece, sectionId, writing, at)}
          onNewChapter={(after) => void newChapter(opened.piece, after)}
          onChapterStarted={chapterStarted}
          onChapterRejoined={chapterRejoined}
          onChapterRemoved={chapterRemoved}
          onReopen={(piece, content) => chapterReopened(piece, opened.sectionId, content)}
          onTimeMachine={(now) => timeMachine.open(opened.piece, opened.sectionId, now)}
          onChange={(piece) => {
            askToPersist()
            const list = () =>
              setPieces((all) => {
                // A closing page may report a piece just put away: it leaves the library, not comes back.
                if (piece.putAwayAt !== undefined) return all.filter((p) => p.id !== piece.id)
                return all.some((p) => p.id === piece.id) ? all.map((p) => (p.id === piece.id ? piece : p)) : [piece, ...all]
              })
            // An essay is listed together with its first lines, never before them; and under the library the piece
            // that lies open, with the words on its sheets.
            if (piece.kind === 'essay' || (route === '/' && piece.id === readLast())) void refresh().catch(list)
            else list()
          }}
        />
      )}
      {timeMachine.onScreen && (
        <TimeMachine
          key={timeMachine.onScreen.key}
          deps={deps}
          looking={timeMachine.onScreen.looking}
          leaving={timeMachine.onScreen.leaving}
          writes={writer === 'here'}
          onBringBack={bringBackTo}
          onKeepCopy={(moment, line) => keepCopyOf(timeMachine.onScreen!.looking.piece.id, moment, line)}
          onBack={() => timeMachine.leave()}
          onBringPart={bringPart}
          onHome={() => timeMachine.leave(() => void toLibrary())}
        />
      )}
      {/* The page changed under a screen reader: it hears which chapter it is in. Here, for a live region
          must stand before its words do, and the page is new for each chapter. */}
      <div className="visually-hidden chapter-said" aria-live="polite">
        {opened?.at ? titleOf(opened).trim() || 'Untitled' : ''}
      </div>
      {inSettings && (
        <Settings
          deps={deps}
          area={AREAS[route] ?? 'list'}
          pieces={everything}
          go={go}
          beforeExport={async () => {
            await flushPage.current?.()
          }}
          onChanged={refresh}
        />
      )}
      {inLibrary && (current || route !== '/') && (
        <Library
          pieces={renaming.pieces}
          words={words}
          last={readLast()}
          today={today}
          onNew={startNew}
          onRename={renaming.rename}
          onSaveNames={renaming.saveCopies}
          onSettings={() => go('/settings')}
          onExportEverything={async () => {
            await flushPage.current?.()
            return downloadEverything(deps)
          }}
          onPutAway={async (piece) => {
            if (opened?.piece.id === piece.id) await flushPage.current?.()
            await putAway(deps, piece.id)
            // The page behind was this piece: it goes with it, and cannot be opened meanwhile.
            if (opened?.piece.id === piece.id) setOpened(null)
            await refresh()
          }}
          onRestore={async (piece) => {
            await restore(deps, piece.id)
            await refresh()
          }}
          onExport={async (piece) => {
            if (opened?.piece.id === piece.id) await flushPage.current?.()
            const found = await openPiece(deps, piece.id)
            if (!found) return undefined
            const file = pieceAsMarkdown(named(found.piece), found.sections)
            download(file.name, file.text)
            return file.name
          }}
          onExportPdf={async (piece) => {
            if (opened?.piece.id === piece.id) await flushPage.current?.()
            const found = await openPiece(deps, piece.id)
            if (!found) return undefined
            return savePdf(named(found.piece), found.sections)
          }}
          onOpen={(piece) => {
            // The piece behind the library is already laid out: opening it is instant. Not a journal left
            // on another day: opening one lands on today (DESIGN.md, The journal).
            const elsewhere = piece.kind === 'journal' && opened?.piece.sections.find((s) => s.sectionId === opened.sectionId)?.title !== isoDay(new Date())
            if (opened?.piece.id === piece.id && !elsewhere) go(`/p/${piece.id}`)
            else
              void open(piece.id).then((next) => {
                if (!next) return
                setOpened(next)
                go(`/p/${piece.id}`)
              })
          }}
        />
      )}
    </>
  )
}

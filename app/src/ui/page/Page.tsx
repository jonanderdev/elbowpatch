import { TextSelection } from 'prosemirror-state'
import { type CSSProperties, type ReactElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type Day, dayBeyond, journalDays } from '../../domain/days'
import { countWords } from '../../domain/markdown'
import type { Piece } from '../../domain/model'
import {
  type BookCount,
  bookCount,
  contents,
  type Deps,
  type Joined,
  type Removed,
  removableChapters,
  savePages,
  storedPiece,
  withOpenSection,
} from '../../domain/pieces'
import { dayShort, dayYear, isoDay, pageLine } from '../../domain/words'
import { caretRect, showCaret, toOpeningPage } from '../../page/caret'
import { type Editor, selectionBox } from '../../page/editor'
import { type Pager, screenOf } from '../../page/pager'
import { placeOf } from '../../page/place'
import { closeUndo, takeUndo } from '../../page/undoMemory'
import { settled } from '../app/settled'
import { ExportSheet } from '../components/ExportSheet'
import { Path } from '../components/Path'
import { usePhone } from '../components/usePhone'
import { useScrolled } from '../components/useScrolled'
import { download } from '../files/download'
import { pdfNote, savedAs } from '../files/exportCopy'
import { copyOfPage, markdownFile, type PageTitles, pieceAsPageHolds } from '../files/markdownFile'
import { savePdf } from '../files/pdfFile'
import { names } from '../stores/names'
import { useSettings } from '../stores/settings'
import { useToSay } from '../stores/toSay'
import { useUnsaved } from '../stores/unsaved'
import type { Today } from '../timeMachine/TimeMachine'
import { ContentsRail, ContentsSheet, NewChapter, RailToggle, RunningHeadControl } from './Contents'
import { DaysRail, DaysSheet } from './Days'
import { fieldOf, fillName, fillTitleFields, keptFor, type OpenAt, type Opened, type TitleRefs } from './fields'
import { PageFoot, StatusLine } from './PageFoot'
import { SectionTitle, TitlePage } from './Titles'
import { HeadTools, TextSettings } from './Tools'
import { isTimeMachineKey } from './timeMachineKey'
import { useBringPart } from './useBringPart'
import { useCaretFollowing, useCaretKeys } from './useCaret'
import { useChapterStart } from './useChapterStart'
import { useClearOfCard } from './useClearOfCard'
import { useEditor } from './useEditor'
import { raiseKeyboard, useFocusOnOpen } from './useFocusOnOpen'
import { useHeldStill } from './useHeldStill'
import { useJoin } from './useJoin'
import { useLongPath } from './useLongPath'
import { useOpenAtPlace } from './useOpenAtPlace'
import { useOutline } from './useOutline'
import { usePager } from './usePager'
import { usePageTurns } from './usePageTurns'
import { useRail } from './useRail'
import { useRejoin } from './useRejoin'
import { heldFor, useRemoveChapter } from './useRemoveChapter'
import { useSaving } from './useSaving'
import { useTitleAway } from './useTitleAway'
import { LINE_STAYS, useToSayLine } from './useToSayLine'
import { FieldBar, SelectionMenu, useKeyboard, WritingBar } from './Writing'

export type { OpenAt, Opened } from './fields'

interface Props {
  deps: Deps
  opened: Opened
  /** Who writes this piece (0010): until the lock answers, and while another window writes it, nothing changes here. */
  writer: 'waiting' | 'here' | 'elsewhere'
  onWriteHere(): void
  /** Lets the app ask the page to save now, before another window takes the piece. */
  flushRef: { current: (() => Promise<void>) | null }
  /** Lets the app reshape the section the page holds, as a bring back does: stored first, the page sealed while it runs. */
  reshapeRef: { current: ((change: (whole: string) => Promise<Piece | undefined>) => Promise<boolean>) | null }
  /** The closing pages' last saves, so the app lets go of the piece only after them. */
  closingRef: { current: Promise<void> }
  /** Settles what is put aside for a section, as far as it can be, before the section is reshaped. */
  settle(sectionIds?: string[]): Promise<void>
  /** The library shows over the page; the page stays laid out behind it, inert. */
  covered: boolean
  /** Changes when a chapter's page count was measured or forgotten, away from this page. */
  counted: number
  onLibrary(): void
  /** The journal has got the day on the page under another id: this page is that day's from now on. */
  onDayListed(sectionId: string): void
  /** Opens another section of this piece, once this one is saved. `writing`: the caret goes with the writer. */
  onOpenSection(sectionId: string, writing: boolean, at: OpenAt): void
  /** Opens a new chapter once this section is saved: at the end of the book, or right after the section given. */
  onNewChapter(after?: string): void
  /** A chapter started in this section's text is stored: it opens, with `content` as its text. */
  onChapterStarted(piece: Piece, sectionId: string, content: string): void
  /** Undo put this chapter back: the chapter before it opens at the join, with `content` as its text. */
  onChapterRejoined(piece: Piece, sectionId: string, content: string): void
  /** Backspace at the start of the chapter's text joined it to the one before, or found it was never in the book. */
  onChapterJoined(joined: Joined): void
  /** The chapter on the page left the book: the one named opens, at its opening page. */
  onChapterRemoved(removed: Removed, writing: boolean): void
  /** The chapter before this one left the book, and this one is now the first: its page opens again, with the title page. */
  onReopen(piece: Piece, content: string): void
  /** Opens the Time Machine on this section, from what the page holds now. */
  onTimeMachine(today: Today): void
  onChange(piece: Piece): void
}

/** A window that is not writing removes nothing. */
const NOTHING: ReadonlySet<string> = new Set()

interface SelectionState {
  /** Where a selection is, for the selection menu; null for a caret. */
  rect: DOMRect | null
  active: ReturnType<Editor['active']>
}

/**
 * The writing page: one section of a piece, paged (DESIGN.md, The page). The app makes a new page
 * for each section it opens. Each hook below owns one part; this component lays out the page.
 */
export function Page({
  deps,
  opened,
  writer,
  onWriteHere,
  flushRef,
  reshapeRef,
  closingRef,
  settle,
  covered,
  counted,
  onLibrary,
  onDayListed,
  onOpenSection,
  onNewChapter,
  onChapterStarted,
  onChapterRejoined,
  onChapterJoined,
  onChapterRemoved,
  onReopen,
  onTimeMachine,
  onChange,
}: Props): ReactElement {
  const { piece, sectionId } = opened
  const readOnly = writer !== 'here'
  // A book or a journal opens on its title page: its name, then chapter 1 or the first day on the next page.
  const titlePage = piece.kind !== 'essay' && piece.sections[0]?.sectionId === sectionId
  // A journal day's title is its date.
  const titleEditable = piece.kind !== 'journal' && !readOnly
  // Words kept for this section, newer than what is stored, start the page.
  const [content] = useState(() => keptFor(opened)?.markdown ?? opened.content)
  // The section's undo history, from when its page last closed.
  const [resume] = useState(() => takeUndo(sectionId, content))

  const settings = useSettings()
  const keyboard = useKeyboard()
  const phone = usePhone()
  const book = piece.kind === 'book'
  const journal = piece.kind === 'journal'
  const live = useOutline(deps, piece, sectionId, counted)
  const rail = useRail()
  const waiting = useUnsaved()
  const unsaid = useToSay()
  /** On a book's or a journal's page, on desktop: Contents or Days is the rail. */
  const railed = (book || journal) && !phone
  const [tools, setTools] = useState(false)
  /** How many times the writer has opened the tools or a sheet: a file saved late closes nothing opened since. */
  const opens = useRef(0)
  const [sheet, setSheet] = useState<'text' | 'export' | 'contents' | null>(null)
  /** Contents was opened by keyboard, so it takes the focus. */
  const [contentsFocus, setContentsFocus] = useState(false)
  /** Where Days was opened from, which is where it stands. */
  const [daysFrom, setDaysFrom] = useState<'head' | 'tools'>('head')
  const [line, setLine] = useState<string | null>(opened.line ?? null)
  /** The line said after a passage was brought back (Brought back from Sunday evening.): calm, as the line a page opens with is. */
  const [brought, setBrought] = useState<string | null>(null)
  /** Said at the foot when a passage could not come back because another window writes the piece now. */
  const [refused, setRefused] = useState<string | null>(null)
  const [words, setWords] = useState(() => countWords(content))
  const [blank, setBlank] = useState(() => !content.trim())
  const today = isoDay(new Date(deps.clock.now()))
  const days = journal ? journalDays(live.outline, today, { sectionId, words }) : []
  /** The day on the page, in a journal. One listed under another id is still this date. */
  const dayOpen = days.find((d) => d.sectionId === sectionId)?.iso ?? piece.sections.find((s) => s.sectionId === sectionId)?.title ?? today
  /** That day's year, when it is not this one: desktop shows it with the date. */
  const year = journal ? dayYear(dayOpen, deps.clock.now()) : undefined
  const [heading, setHeading] = useState('')
  // A book's or a journal's name, as on its title page: the desktop path shows it while it is written.
  const [name, setName] = useState(piece.title)
  const [writing, setWriting] = useState(false)
  /** The title field being written in, if any: the writing bar stands for it too. */
  const [field, setField] = useState<HTMLElement | null>(null)
  const [selection, setSelection] = useState<SelectionState | null>(null)
  /** What was last said beyond the page's own announcements, and over which one: the next turn is said over it. */
  const [said, setSaid] = useState<{ text: string; over: string } | null>(null)
  // What the page opens with for a screen reader alone: put in once the region is there, so it is a change to say.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `opened` is the section this page was made for.
  useEffect(() => {
    if (opened.say) setSaid({ text: opened.say, over: '' })
  }, [])
  // Where a sheet opened from the desktop head drops: under its control, right-aligned to it.
  const [anchor, setAnchor] = useState<CSSProperties | undefined>(undefined)

  const screen = useRef<HTMLDivElement>(null)
  /** The page's scroller: it scrolls while the phone keyboard is up (DESIGN.md, Control). */
  const scroller = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const flow = useRef<HTMLDivElement>(null)
  const mount = useRef<HTMLDivElement>(null)
  const pageButton = useRef<HTMLButtonElement>(null)
  const railToggle = useRef<HTMLButtonElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const longPath = useLongPath(head)
  const writingBar = useRef<HTMLDivElement>(null)
  // A window smaller than the page scrolls, and the page in its scroller with the keyboard up: either
  // way the head then stands on its strip (DESIGN.md, One head). With the keyboard down the scroller no
  // longer scrolls, and may say nothing as its scroll goes.
  const windowScrolled = useScrolled()
  const pageScrolled = useScrolled(scroller)
  const scrolled = windowScrolled || (keyboard && pageScrolled)
  /** The head's control that opened the sheet: the focus goes back to it when the sheet closes. */
  const opener = useRef<HTMLElement | null>(null)
  /** What held the focus when the Time Machine opened, if not the text. */
  const backFromLooking = useRef<HTMLElement | null>(null)
  const titles: TitleRefs = {
    title: useRef<HTMLHeadingElement>(null),
    bookTitle: useRef<HTMLHeadingElement>(null),
    subtitle: useRef<HTMLParagraphElement>(null),
  }
  // The editor, for what runs outside a render (a save, a relayout).
  const editorNow = useRef<Editor | null>(null)
  /** The writer typed, clicked into the text or turned a page since the last moment: their place is kept. */
  const moved = useRef(false)

  // The title fields are uncontrolled: filled once, before the first paint, from what is stored (or kept).
  const [openedFirst] = useState(opened)
  useLayoutEffect(() => {
    setHeading(fillTitleFields(openedFirst, { title: titles.title.current, bookTitle: titles.bookTitle.current, subtitle: titles.subtitle.current }))
    if (titles.bookTitle.current) setName(titles.bookTitle.current.textContent ?? '')
  }, [openedFirst, titles.title, titles.bookTitle, titles.subtitle])

  function reported(stored: Piece, day?: string): void {
    live.stored(stored)
    // This page's words are stored as a day listed under another id: it is that day's from now on (0020). Until then it
    // is not, for that day's words are not here: Days opens that one.
    if (day !== undefined && day !== sectionId) onDayListed(day)
    onChange(stored)
  }

  // The numbers beside the page, at a page of this section: a book's are the whole book's.
  function numbers(at: number, total: number): BookCount {
    if (!book) return { page: at + 1, pages: total, words }
    return bookCount(live.outline, phone ? 'phone' : 'desktop', { sectionId, title: heading, pages: total, words }, at)
  }

  // The pages were laid out again: the caret stays in view. `behind`: the page is covered, and they were writing in it.
  function followWords(p: Pager, behind = false): void {
    const e = editorNow.current
    if (!e) return
    showCaret(e.view, p, behind)
    // The words moved, and the selection menu with them.
    setSelection((now) => now && { ...now, rect: selectionBox(e.view, viewport.current) })
  }

  const { pager, page, count, laidOut, announcement } = usePager({
    screen,
    viewport,
    flow,
    columns: mount,
    kind: piece.kind,
    settings,
    keyboard,
    onRelayout: (p) => {
      rail.laidOut(p.g.side)
      followWords(p)
      clearNow.current.again()
    },
    say: (at, total) => {
      const { page: n, pages } = numbers(at, total)
      return pageLine(n, pages) || 'Page turned'
    },
  })

  // The year turned with the day open: its title takes a year, and maybe a second line, which moves every page break.
  // Before paint, so the date never stands over the text. A window crossing to a phone's width is laid out by the
  // pager, with the title as that width shows it.
  const laidYear = useRef(year)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the year moves the words here; the pager lays out the rest.
  useLayoutEffect(() => {
    if (!pager || laidYear.current === year) return
    laidYear.current = year
    pager.measure()
    followWords(pager, focus.writingBehind.current === 'text')
  }, [pager, year])

  /** The title a character is being composed in, and a name given to the piece meanwhile: it waits, and what is typed there next is the newer one. */
  const composing = useRef<EventTarget | null>(null)
  const givenMeanwhile = useRef<string | null>(null)
  /** How often the name on this page changed, by typing or from elsewhere. */
  const nameTurns = useRef(0)
  const { saving, failed } = useSaving({
    deps,
    opened,
    editor: () => editorNow.current,
    titles,
    givenName: () => givenMeanwhile.current,
    readOnly,
    elsewhere: writer === 'elsewhere',
    place: () => {
      const e = editorNow.current
      const place =
        moved.current && e && pager ? placeOf(e.view, sectionId, pager.page, phone ? 'phone' : 'desktop', viewport.current, focus.writing()) : undefined
      // Once kept, it stays until they move again: a later save, as the page closes behind the
      // library, would read a page no longer laid out as they left it.
      moved.current = false
      return place
    },
    pages: () => (pager && laidOut && screen.current ? { screen: screenOf(screen.current.clientWidth), count: pager.count } : null),
    onStored: reported,
    flushRef,
    reshapeRef,
    closingRef,
  })

  // A name given to the piece in the library, here or in another window, is put in place: read again, the page could
  // lose words typed meanwhile.
  const nameTyped = (text: string): void => {
    nameTurns.current++
    names.typed(piece.id, text)
    saving?.nameTyped(text)
    givenMeanwhile.current = null
  }
  const takeName = (given: string): void => {
    const essay = piece.kind === 'essay'
    const el = essay ? titles.title.current : titles.bookTitle.current
    nameTurns.current++
    if (el && composing.current === el) {
      givenMeanwhile.current = given
      saving?.named(given)
      return
    }
    const waited = givenMeanwhile.current !== null
    givenMeanwhile.current = null
    if (!waited && given === (el ? el.textContent : name)) return
    if (el) fillName(el, given)
    if (essay) setHeading(given)
    else setName(given)
    saving?.named(given)
    requestAnimationFrame(() => pager?.measure())
  }
  const takeNameNow = useRef(takeName)
  takeNameNow.current = takeName
  useLayoutEffect(() => {
    const { id, title } = openedFirst.piece
    const off = names.onGiven((k) => k.piece.id === id && takeNameNow.current(k.title))
    // One given while the page was being read: still waiting, or stored by now, before this page could hear of it.
    const kept = names.get(id)
    if (kept) takeNameNow.current(kept.title)
    else {
      const turn = nameTurns.current
      void storedPiece(deps, id)
        .then((found) => {
          if (found && found.title !== title && turn === nameTurns.current) takeNameNow.current(found.title)
        })
        .catch(() => {})
    }
    return () => {
      // Closed, it takes no more names, not even the one being read.
      nameTurns.current++
      off()
    }
  }, [deps, openedFirst])

  // The count is kept with the piece whenever it changes (a turn of the text settings, a first reading
  // on this kind of screen), so the library shows a book's pages without laying it out (DESIGN.md).
  useEffect(() => {
    if (readOnly || !pager || !laidOut || !screen.current || saving?.sealed()) return
    void savePages(deps, piece.id, screenOf(screen.current.clientWidth), sectionId, count).catch(() => {})
  }, [deps, piece.id, sectionId, count, pager, laidOut, readOnly, saving])

  const shown = numbers(page, count)

  // A sheet over the page: the phone's, which a tap outside closes. The focus can stay in the text under it,
  // to keep the keyboard up, and iOS paints its caret above the sheet, so the page's fields hide it (styles.css).
  // A sheet from the desktop head stands beside the page while the writer types, and leaves the caret alone.
  const sheetOver = sheet === 'contents' ? phone : sheet !== null && !anchor
  // Said once, so not while the foot is out of sight, behind the library, a sheet, or the phone's keyboard and its bar;
  // nor while the tools bar is there, which would lift it onto the text.
  const kept = useToSayLine({
    deps,
    piece,
    sectionId,
    live,
    writes: !readOnly,
    free: !failed && line === null && !covered && !tools && !sheetOver && !keyboard,
  })

  const caretKeys = useCaretKeys(pager, flow)
  const clear = useClearOfCard({
    screen,
    scroller,
    flow,
    head,
    writingBar,
    editor: editorNow,
    keyboard,
    writer,
    failed,
    line: line ?? kept,
    note: refused,
    tools,
  })
  // Read when the visible height changes, long after this render.
  const clearNow = useRef(clear)
  clearNow.current = clear
  // Typed in a title: in the text, the editor asks for its caret to be seen (onCaret). Never by an input listener
  // around the text: with one, the editor would answer before Chromium has scrolled, which then has the last word.
  // On the next frame Return may have gone on to the text, which this leaves alone.
  const titleClear = (): void => clearNow.current.keepClear(clearNow.current.inTitle())
  const putBack = useHeldStill(mount, () => (keyboard ? scroller.current : document.scrollingElement))
  const editor = useEditor(mount, content, piece.lang, resume, {
    editable: () => !readOnly,
    onChange(markdown) {
      moved.current = true
      setWords(countWords(markdown))
      setBlank(!markdown.trim())
      saving?.touch()
      requestAnimationFrame(() => pager?.measure())
    },
    onCaret(view) {
      putBack()
      if (pager) showCaret(view, pager)
      clear.keepClear(caretRect(view))
    },
    onFocusChange(focused) {
      if (focused) moved.current = true
      setWriting(focused)
      const e = editorNow.current
      setSelection(focused && e ? { rect: selectionBox(e.view, viewport.current), active: e.active() } : null)
      // The library took the focus, not the writer: they were writing, and the place kept says so.
      if (!focused && screen.current?.inert) focus.writingBehind.current = 'text'
      if (!focused) void saving?.flush()
    },
    onChapterLine: (at) => chapter.line(at),
    onUndoPast: () => undoPast(),
    onBackspaceAtStart: () => joinBefore(),
    onClose(state) {
      // A page split or rejoined holds text that is no longer the section's: its history goes with it.
      closeUndo(sectionId, state, !!saving?.sealed())
    },
    onSelection(view, tr) {
      const e = editorNow.current
      if (e) setSelection({ rect: selectionBox(view, viewport.current), active: e.active() })
      caretKeys.onSelection(tr, view.state.selection)
    },
    onKey: caretKeys.onKey,
  })
  editorNow.current = editor

  useCaretFollowing(editor, pager, flow, mount, caretKeys.memory)
  // The keyboard coming up folds the tools bar back into the page button, with any sheet from it.
  // The focus stays in the text.
  useEffect(() => {
    if (!keyboard) return
    setTools(false)
    setSheet(null)
  }, [keyboard])
  // With the keyboard down the page no longer scrolls: it stands at its top again. A selection made
  // while writing goes with the keyboard; the next tap places the caret anew.
  const keyboardWasUp = useRef(false)
  useEffect(() => {
    if (!keyboard && scroller.current) scroller.current.scrollTop = 0
    const view = editorNow.current?.view
    if (!keyboard && keyboardWasUp.current && view && !view.state.selection.empty) {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.selection.head)))
      window.getSelection()?.removeAllRanges()
    }
    keyboardWasUp.current = keyboard
  }, [keyboard])
  // As the keyboard comes up, the browser shows the caret just above it, under the writing bar and any card: once
  // they have moved with it, the caret is scrolled clear. Only on a resize, so a scroll by the writer stays.
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv || !editor) return
    let frame = 0
    const on = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        // With the keyboard down the pager lays the page out again, and asks for itself (onRelayout).
        if (screen.current?.hasAttribute('data-keyboard')) clearNow.current.keepClear(clearNow.current.beingWritten())
      })
    }
    vv.addEventListener('resize', on)
    return () => {
      vv.removeEventListener('resize', on)
      cancelAnimationFrame(frame)
    }
  }, [editor])
  // The selection menu stays over its words as the window scrolls, by the writer or for a line at the foot (as usePart does).
  useEffect(() => {
    if (!editor) return
    const look = (): void => setSelection((now) => (now?.rect ? { ...now, rect: selectionBox(editor.view, viewport.current) } : now))
    window.addEventListener('scroll', look, { passive: true })
    return () => window.removeEventListener('scroll', look)
  }, [editor])
  useOpenAtPlace(editor, pager, opened, covered)
  usePageTurns({
    screen,
    viewport,
    bookTitle: titles.bookTitle,
    editor,
    pager,
    covered,
    readOnly,
    onTurn: () => {
      moved.current = true
    },
    beyond: chapterBeyond,
    onCross: (dir) => {
      const next = chapterBeyond(dir)
      if (next) leaveFor(next, !!editor?.view.hasFocus() || keyboard, dir > 0 ? 'turned-on' : 'last')
    },
  })
  // With no caret to take it: the page button, or on desktop the chapter in the rail, or its toggle.
  const noCaret = (): HTMLElement | null =>
    phone ? pageButton.current : (screen.current?.querySelector<HTMLElement>('.contents-rail:not([data-folded]) [aria-current="true"]') ?? railToggle.current)
  const focus = useFocusOnOpen({ opened, editor, saving, titles, covered, readOnly, titlePage, titleEditable, noCaret })
  // Back from the library, a line that waited there comes before the caret, which the effects above just placed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: what places the caret is the trigger.
  useEffect(() => clearNow.current.again(), [covered, readOnly, editor, saving])

  // A chapter chosen in Contents: the writer's place follows, once the page they left has had its
  // last save, so its place never lands after this one. Once, as the page opens.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `opened` and the closing save are this page's, fixed while it is open.
  useEffect(() => {
    if (!opened.at || !saving || !pager || !editor || readOnly) return
    let alive = true
    void settled(closingRef.current).then(() => {
      if (!alive) return
      moved.current = true
      void saving.flush()
    })
    return () => {
      alive = false
    }
  }, [saving, pager, editor])

  // Writing here or not changed (the lock arrived, another window took the piece, or Write here): the
  // editor asks `editable` again at once, and before any effect, for it takes no focus until it knows.
  useLayoutEffect(() => {
    editor?.view.setProps({ editable: () => !readOnly })
  }, [editor, readOnly])

  // Always in view, so read as it opens: a window that is not writing is not told of what changes.
  useEffect(() => {
    if (railed && rail.open) live.reread()
  }, [railed, rail.open, live.reread])

  // Closing the tools closes what was opened from them; the focus goes back to the page button, unless it is in the text:
  // looked at again a frame later, as a sheet's is, so a caret there stays and the keyboard with it.
  const closeTools = useCallback((): void => {
    setSheet(null)
    setTools(false)
    if (fromTools()) requestAnimationFrame(() => (fromTools() ? pageButton.current?.focus() : undefined))
  }, [])

  // A sheet from the phone's tools bar sits above it; one from the desktop head drops under the control
  // that opened it, and closing it gives that control the focus back.
  function openSheet(which: 'text' | 'export', from?: HTMLElement): void {
    if (from && sheet === which) {
      closeSheet()
      return
    }
    opener.current = from ?? null
    setAnchor(from ? below(from) : undefined)
    opens.current++
    setSheet(which)
  }
  const closeSheet = useCallback((): void => {
    setSheet(null)
    const back = opener.current
    opener.current = null
    // Only from the sheet: the focus left in the text stays there, and the keyboard with it. Looked at again a
    // frame later, when the sheet has gone: a caret put in the text since is kept, and no key typed there is lost.
    if (back && fromSheet()) requestAnimationFrame(() => (fromSheet() ? back.focus() : undefined))
  }, [])

  // Contents drops under the head; pressed again, the running head closes it.
  function openContents(from: HTMLElement): void {
    if (sheet === 'contents') {
      closeSheet()
      return
    }
    opener.current = from
    setContentsFocus(document.activeElement === from)
    setDaysFrom(from.closest('.tools') ? 'tools' : 'head')
    setAnchor(undefined)
    opens.current++
    setSheet('contents')
    live.reread()
  }

  // A day not begun has no section yet: the app opens it by its date.
  const dayId = (day: Day): string => day.sectionId ?? day.iso

  // The chapter before or after this one in the book as it stands now, or the day in the journal.
  function chapterBeyond(dir: 1 | -1): string | undefined {
    if (journal) {
      const day = dayBeyond(days, dayOpen, dir)
      return day && dayId(day)
    }
    if (!book) return undefined
    const { sections } = live.outline
    const here = sections.findIndex((s) => s.sectionId === sectionId)
    return here < 0 ? undefined : sections[here + dir]?.sectionId
  }

  // Going to another chapter: the words being left are put aside first, in case the save
  // that follows never ends.
  function leaveFor(chosen: string, writing: boolean, at: OpenAt): void {
    saving?.journal()
    if (keyboard) raiseKeyboard()
    onOpenSection(chosen, writing, at)
  }

  // The Time Machine stands over the page, which stays as it is: only the tools fold, and the focus is
  // remembered for the way back. In the text, the caret comes back by itself (useFocusOnOpen).
  function lookBack(): void {
    if (!editor) return
    focus.leaving()
    const active = document.activeElement as HTMLElement | null
    if (!editor.view.hasFocus()) backFromLooking.current = active?.closest('.tools') ? pageButton.current : active
    setTools(false)
    setSheet(null)
    const { chapters, pages } = listed(phone ? 'phone' : 'desktop')
    onTimeMachine({
      content: editor.markdown(),
      title: titles.title.current?.textContent ?? '',
      name,
      ...(titles.subtitle.current && { subtitle: titles.subtitle.current.textContent ?? '' }),
      ...(book && { contents: { chapters, ...(pages !== undefined && { pages }) } }),
    })
  }
  const lookBackNow = useRef(lookBack)
  lookBackNow.current = lookBack
  useEffect(() => {
    if (covered) return
    backFromLooking.current?.focus()
    backFromLooking.current = null
    const onKey = (e: KeyboardEvent): void => {
      // For a moment after another section opens, the page left still listens: the key is not for it.
      if (!screen.current?.isConnected || !isTimeMachineKey(e)) return
      e.preventDefault()
      lookBackNow.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [covered])

  // Words brought back from the Time Machine go in as soon as the page shows, after the focus above has gone back.
  useBringPart({
    editor,
    pager,
    bringing: opened.bringing,
    covered,
    writer,
    onBrought(from) {
      moved.current = true
      backFromLooking.current = null
      const text = `Brought back from ${from}.`
      setBrought(text)
      setLine(text)
      setSaid({ text, over: announcement })
    },
    onRefused() {
      setRefused('Couldn’t bring that back just now. Nothing has changed.')
    },
  })

  // A chapter chosen in Contents opens at its opening page.
  function openChapter(chosen: string): void {
    if (!editor || !pager) return
    const writing = editor.view.hasFocus()
    if (chosen === sectionId) {
      setSheet(null)
      opener.current = null
      toOpeningPage(editor.view, pager)
      moved.current = true
      void saving?.flush()
      return
    }
    leaveFor(chosen, writing, 'opening')
  }

  // A new chapter opens with the caret in its title: the keyboard comes up from this tap, or not at
  // all on iOS. As when choosing a chapter, the words being left are put aside first.
  function addChapter(after?: string): void {
    saving?.journal()
    raiseKeyboard()
    onNewChapter(after)
  }
  // Only the window that writes starts a chapter (0010). Whatever holds Contents places it.
  const newChapter = readOnly ? null : <NewChapter onAdd={() => addChapter()} />
  const chapter = useChapterStart({
    deps,
    pieceId: piece.id,
    sectionId,
    writes: book && !readOnly,
    editor,
    saving,
    title: titles.title,
    keyboard,
    settle,
    onAddAfter: () => addChapter(sectionId),
    onStarted: onChapterStarted,
  })
  const chapterHere = book && !readOnly ? chapter.here : undefined
  const undoPast = useRejoin({
    deps,
    pieceId: piece.id,
    sectionId,
    writes: book && !readOnly,
    chapterBefore: () => chapterBeyond(-1),
    editor,
    saving,
    keyboard,
    settle,
    onRejoined: onChapterRejoined,
  })
  const joinBefore = useJoin({
    deps,
    pieceId: piece.id,
    sectionId,
    writes: book && !readOnly,
    chapterBefore: () => chapterBeyond(-1),
    editor,
    saving,
    keyboard,
    settle,
    onJoined: onChapterJoined,
  })

  const removeChapter = useRemoveChapter({
    deps,
    pieceId: piece.id,
    sectionId,
    outline: () => live.outline,
    closing: () => closingRef.current,
    editor,
    saving,
    keyboard,
    settle,
    onRemovedHere: onChapterRemoved,
    onRemoved(stored) {
      reported(stored)
      setSaid({ text: 'Chapter removed', over: announcement })
    },
    // With the page's chapter listed, even if not stored yet: a draft that lacks it would never join it to the book.
    onReopen: (stored, text) => onReopen(withOpenSection(stored, piece, sectionId), text),
  })
  // The chapters Contents offers to take out, and the rest of what it lists, on a screen's page.
  function listed(on: 'phone' | 'desktop'): ReturnType<typeof contents> & { removable: ReadonlySet<string> } {
    const list = contents(live.outline, on, laidOut ? { sectionId, title: heading, pages: count } : undefined)
    return { ...list, removable: readOnly ? NOTHING : removableChapters(list.chapters, live.chapters, { sectionId, blank }, heldFor(waiting, unsaid)) }
  }
  // A chapter gone from under a key press: the focus goes to the chapter on the page, not to nothing.
  function remove(chosen: string): void {
    const byKey = !!document.activeElement?.closest('.contents-remove')
    void removeChapter(chosen).then(() => {
      if (byKey) requestAnimationFrame(() => screen.current?.querySelector<HTMLElement>('.contents-row[aria-current="true"]')?.focus())
    })
  }

  // Back to the library. Pressed, it leaves the caret where it is, so the place kept is the caret's.
  const home = (): void => {
    focus.leaving()
    onLibrary()
  }

  // Escape closes what is open, innermost first: a sheet, then the tools, then a rail opened over the text. With nothing open, on desktop, it
  // goes back to the library; a selection is something the writer is doing, and a held key is not a press.
  // One listener reads what is open now from a ref: re-attached on each change, an Escape pressed right
  // after one (Done, then Escape) would reach the listener from before it.
  const selected = !!selection?.rect
  const open = useRef({ tools, sheet, anchor, selected, phone, home, letGo: rail.letGo })
  open.current = { tools, sheet, anchor, selected, phone, home, letGo: rail.letGo }
  useEffect(() => {
    if (covered) return
    const onKey = (e: KeyboardEvent): void => {
      // Nor is Escape for a page just left.
      if (e.key !== 'Escape' || !screen.current?.isConnected) return
      if (open.current.sheet) closeSheet()
      else if (open.current.tools) closeTools()
      // Not by whether it was answered: the editor answers every Escape. The rail keeps its own.
      else if (open.current.phone || open.current.selected || e.repeat || e.isComposing || (e.target as Element).closest('.rail')) return
      else if (!open.current.letGo()) open.current.home()
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [covered, closeTools, closeSheet])

  // On a phone, a tap outside a sheet closes it; the tools bar beneath it is not outside. One opened
  // from the desktop head stays, so the page can be seen beside it.
  useEffect(() => {
    if (covered) return
    const onDown = (e: PointerEvent): void => {
      if (!open.current.sheet || open.current.anchor) return
      if (!(e.target as Element).closest?.('.sheet, .tools, .running-control')) closeSheet()
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [covered, closeSheet])

  /** The line the page opened with, one said after a passage was brought back, or after a save kept both, is calm: secondary, with no surface, and the folio or the day's words stand aside for it. */
  const calm = kept !== null || (line !== null && (line === opened.line || line === brought) && writer !== 'elsewhere' && !failed)

  // What was said of a passage that did not come back stays a few seconds, as any line does.
  useEffect(() => {
    if (!refused) return
    const t = setTimeout(() => setRefused(null), 8000)
    return () => clearTimeout(t)
  }, [refused])

  // A calm line at the foot for a few seconds.
  useEffect(() => {
    if (!line) return
    const t = setTimeout(() => setLine(null), LINE_STAYS)
    return () => clearTimeout(t)
  }, [line])

  /** The titles as the page holds them, for a file made from it. */
  const titlesHeld = (): PageTitles => ({
    title: titles.title.current?.textContent ?? undefined,
    name: titles.bookTitle.current?.textContent ?? undefined,
    subtitle: titles.subtitle.current?.textContent ?? undefined,
    reads: readOnly,
  })

  async function saveMarkdown(made: typeof markdownFile): Promise<string | undefined> {
    if (!editor) return undefined
    const file = await made(deps, piece, sectionId, editor.markdown(), titlesHeld())
    download(file.name, file.text)
    return file.name
  }

  /** The whole piece as a PDF, with the words as the page holds them now. Makes no moment, and writes nothing. */
  async function exportPdf(): Promise<string | undefined> {
    if (!editor) return undefined
    const held = await pieceAsPageHolds(deps, piece, sectionId, editor.markdown(), titlesHeld())
    return savePdf(held.piece, held.sections, held.whole)
  }

  /**
   * Once the file is saved the sheet closes, and the line says the file's name. On a phone the tools bar closes too,
   * so the card covers no text, and the page button takes the focus. What the writer opened meanwhile stays open.
   */
  async function fileSaved(made: Promise<string | undefined>): Promise<void> {
    const before = opens.current
    const name = await made
    if (opens.current === before) {
      if (name && open.current.phone && open.current.tools) closeTools()
      else closeSheet()
    }
    if (name) setLine(savedAs(name))
  }

  async function keepMoment(): Promise<void> {
    if (await saving?.keep()) setSaid({ text: 'Moment kept', over: announcement })
  }

  // Return in a title field: on to the text, at its start.
  function toText(): void {
    if (!editor) return
    const view = editor.view
    view.dispatch(view.state.tr.setSelection(TextSelection.atStart(view.state.doc)))
    view.focus()
  }

  const openingAt = titlePage ? 1 : 0
  const openingPage = page === openingAt
  // On a phone with the keyboard up, the opening page's head is a later page's once the title has slid away.
  const titleAway = useTitleAway({ scroller, head, title: titles.title, watched: phone && keyboard && openingPage })
  const titleInHead = !openingPage || titleAway
  // A journal's count goes by the day on the page.
  const dayShown = journal ? { day: dayShort(dayOpen, deps.clock.now()) } : {}

  return (
    <div
      ref={screen}
      className={journal ? 'page-screen journal' : 'page-screen'}
      data-keyboard={keyboard || undefined}
      data-tools={tools || undefined}
      data-sheet={sheetOver || undefined}
      inert={covered}
      aria-hidden={covered}
    >
      <div ref={head} className="head" data-scrolled={scrolled || undefined} data-long-path={longPath || undefined}>
        {/* On desktop § and *Library*, then the piece's name; a phone shows § alone. */}
        <div className="head-path">
          <Path crumbs={[{ word: (piece.kind === 'essay' ? heading : name).trim() || 'Untitled' }]} keepFocus onHome={home} />
          {railed ? <RailToggle label={journal ? 'Days' : 'Contents'} open={rail.open} onToggle={rail.toggle} buttonRef={railToggle} /> : null}
        </div>
        {/* In the head, so the toggle's next stop is what it opens, then the tools. */}
        {railed && journal ? (
          <DaysRail
            days={days}
            current={dayOpen}
            today={today}
            open={rail.open}
            onOpen={(day) => openChapter(dayId(day))}
            onLeave={() => {
              rail.letGo()
              railToggle.current?.focus()
            }}
          />
        ) : railed ? (
          <ContentsRail
            {...listed('desktop')}
            current={sectionId}
            open={rail.open}
            onOpen={openChapter}
            onRemove={remove}
            onLeave={() => {
              rail.letGo()
              railToggle.current?.focus()
            }}
          >
            {newChapter}
          </ContentsRail>
        ) : null}
        {phone && (book || journal) && !(titlePage && page === 0) ? (
          // A chapter's or a day's opening page carries its title or date already: its head names the book or the
          // journal, and Contents or Days stays in reach (DESIGN.md, Books and chapters, The journal). Slid away, it is the head's.
          <RunningHeadControl title={titleInHead ? heading : name} label={journal ? 'Days' : 'Contents'} open={sheet === 'contents'} onOpen={openContents} />
        ) : page >= openingAt && titleInHead ? (
          <div className="running-head">{year ? `${heading} ${year}` : heading}</div>
        ) : null}
        <HeadTools
          page={shown.page}
          count={shown.pages}
          words={shown.words}
          journal={journal}
          sheet={anchor && sheet !== 'contents' ? sheet : null}
          onTextSettings={(from) => openSheet('text', from)}
          onExport={(from) => openSheet('export', from)}
          onTimeMachine={lookBack}
        />
      </div>

      <div ref={scroller} className="page-scroll">
        <div ref={viewport} className="pager">
          {/* biome-ignore lint/a11y/noStaticElementInteractions: it only hears the focus of the fields inside it. */}
          <div
            ref={flow}
            className="flow"
            lang={piece.lang}
            data-title-page={titlePage || undefined}
            onFocus={(e) => {
              if (fieldOf(e.target, titles)) moved.current = true
              setField(e.target === editor?.view.dom ? null : (e.target as HTMLElement))
            }}
            onCompositionStart={(e) => {
              composing.current = e.target
            }}
            onCompositionEnd={() => {
              composing.current = null
              // It ended with nothing typed since.
              if (givenMeanwhile.current !== null) takeName(givenMeanwhile.current)
            }}
            onBlur={(e) => {
              setField(null)
              const left = fieldOf(e.target, titles)
              if (!left) return
              // Out of a title, the place kept says so; as in the text, the library taking the focus is not the writer leaving.
              moved.current = true
              if (screen.current?.inert) focus.writingBehind.current = left
            }}
          >
            {titlePage ? (
              <TitlePage
                nameRef={titles.bookTitle}
                subtitleRef={titles.subtitle}
                kind={piece.kind === 'book' ? 'book' : 'journal'}
                readOnly={readOnly}
                onFocus={() => pager?.turnTo(0)}
                onInput={() => {
                  const typed = titles.bookTitle.current?.textContent ?? ''
                  // The subtitle comes through here too.
                  if (typed !== name) nameTyped(typed)
                  setName(typed)
                  saving?.touch()
                  requestAnimationFrame(titleClear)
                }}
                onDone={() => (titleEditable ? titles.title.current?.focus() : editor?.focus())}
              />
            ) : null}
            <SectionTitle
              titleRef={titles.title}
              editable={titleEditable}
              placeholder={piece.kind === 'book' ? 'Chapter title' : 'Untitled'}
              year={year}
              afterTitlePage={titlePage}
              onFocus={(el) => pager?.show(el.getBoundingClientRect().left)}
              onInput={(text) => {
                // A new chapter can be stored by its title alone: the place follows the writer there.
                moved.current = true
                if (piece.kind === 'essay') nameTyped(text)
                setHeading(text)
                saving?.touch()
                requestAnimationFrame(() => {
                  pager?.measure()
                  titleClear()
                })
              }}
              onDone={toText}
              onUndoPast={undoPast}
            />
            <div ref={mount} />
          </div>
        </div>
      </div>
      <div className="scroll-mark" aria-hidden="true" />

      {editor && !readOnly && writing && keyboard && selection ? (
        <WritingBar editor={editor} active={selection.active} barRef={writingBar} onChapter={chapterHere} />
      ) : null}
      {!readOnly && keyboard && field ? <FieldBar field={field} barRef={writingBar} onUndoPast={undoPast} /> : null}
      {editor && !readOnly && !keyboard && selection?.rect ? (
        <SelectionMenu editor={editor} rect={selection.rect} active={selection.active} onKeep={() => void keepMoment()} onChapter={chapterHere} />
      ) : null}

      <PageFoot
        page={shown.page}
        count={shown.pages}
        words={shown.words}
        {...dayShown}
        journal={journal}
        titlePage={titlePage && page === 0}
        tools={tools}
        keyboard={keyboard}
        quiet={calm}
        pageButtonRef={pageButton}
        onOpenTools={() => {
          opens.current++
          setTools(true)
        }}
        onCloseTools={closeTools}
        onTextSettings={() => openSheet('text')}
        onExport={() => openSheet('export')}
        onTimeMachine={lookBack}
        onContents={book || journal ? openContents : undefined}
        contentsOpen={sheet === 'contents'}
      />

      {sheet === 'contents' && phone && journal ? (
        <DaysSheet
          days={days}
          current={dayOpen}
          today={today}
          last={today}
          from={daysFrom}
          takeFocus={contentsFocus}
          onOpen={(day) => openChapter(dayId(day))}
          onDone={closeSheet}
        />
      ) : sheet === 'contents' && phone ? (
        <ContentsSheet
          {...listed('phone')}
          name={name}
          current={sectionId}
          takeFocus={contentsFocus}
          onOpen={openChapter}
          onRemove={remove}
          onDone={closeSheet}
        >
          {newChapter}
        </ContentsSheet>
      ) : null}
      {sheet === 'text' ? <TextSettings onDone={closeSheet} style={anchor} /> : null}
      {sheet === 'export' ? (
        <ExportSheet
          title={heading || (journal ? name : 'Untitled')}
          style={anchor}
          pdf={{
            note: pdfNote(piece.kind),
            make: () => fileSaved(exportPdf()),
          }}
          onMarkdown={() => void fileSaved(saveMarkdown(markdownFile))}
          onDone={closeSheet}
        />
      ) : null}

      <StatusLine
        writer={writer}
        failed={failed}
        line={line ?? kept}
        note={refused}
        calm={calm}
        onWriteHere={onWriteHere}
        onSaveCopy={() => void saveMarkdown(copyOfPage)}
      />

      <div className="visually-hidden" aria-live="polite">
        {said?.over === announcement ? said.text : announcement}
      </div>
    </div>
  )
}

/** A sheet's place under the head control that opened it, right-aligned to it. */
/** The focus is on nothing, or still on the sheet that is closing. */
function fromSheet(): boolean {
  const active = document.activeElement
  return !active || active === document.body || !!active.closest('.sheet')
}

function fromTools(): boolean {
  const active = document.activeElement
  return fromSheet() || !!active?.closest('.tools')
}

function below(control: HTMLElement): CSSProperties {
  const box = control.getBoundingClientRect()
  return {
    top: box.bottom + 8,
    right: document.documentElement.clientWidth - box.right,
    bottom: 'auto',
    left: 'auto',
    maxHeight: `calc(100dvh - ${box.bottom + 24}px)`,
  }
}

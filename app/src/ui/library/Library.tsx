import { type ReactElement, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { lyingOpen, type SectionWords } from '../../domain/libraryWords'
import type { Kind, Piece } from '../../domain/model'
import { ExportSheet } from '../components/ExportSheet'
import { IconButton } from '../components/Icon'
import { ScrollMark } from '../components/ScrollMark'
import { ThemeButton } from '../components/ThemeButton'
import { usePhone } from '../components/usePhone'
import { useScrolled } from '../components/useScrolled'
import { pdfNote, savedAs } from '../files/exportCopy'
import { useKeptNames } from '../stores/names'
import { useSettings } from '../stores/settings'
import { useUnsaved } from '../stores/unsaved'
import { useUpdateWaiting } from '../stores/updates'
import { ClosedPiece } from './ClosedPiece'
import { FootLinks } from './Colophon'
import { Empty, EmptyKind } from './Empty'
import { LineBeside } from './LineBeside'
import { WriteFoot, WriteMenu } from './NewPiece'
import { ExportReminder, exportDue, PutAwayLine, SafariNote, UnsavedLine, UpdateLine } from './Notes'
import { OpenPiece } from './OpenPiece'
import { PieceMenu } from './PieceMenu'
import { useLong } from './useLong'
import { useRoom } from './useRoom'
import { type View, Words } from './Words'

interface Props {
  pieces: Piece[]
  /** The words its objects show, by section. */
  words: SectionWords
  /** The piece this device opened last: it lies open under All, if it is here and has a place. */
  last: string | undefined
  today: string
  onOpen(piece: Piece): void
  onNew(kind: Kind): void
  /** Keeps the new name at once, for the library may close with this. */
  onRename(piece: Piece, title: string): void
  /** Downloads each piece whose new name could not be stored. */
  onSaveNames(): Promise<void>
  /** Downloads the piece as one .md file; gives the file name. */
  onExport(piece: Piece): Promise<string | undefined>
  /** Downloads the piece as a PDF; gives the file name. */
  onExportPdf(piece: Piece): Promise<string | undefined>
  onPutAway(piece: Piece): Promise<void>
  onRestore(piece: Piece): Promise<void>
  onSettings(): void
  /** Downloads everything as one zip; gives its file name. */
  onExportEverything(): Promise<string>
}

export function Library({
  pieces,
  words,
  last,
  today,
  onOpen,
  onNew,
  onRename,
  onSaveNames,
  onExport,
  onExportPdf,
  onPutAway,
  onRestore,
  onSettings,
  onExportEverything,
}: Props): ReactElement | null {
  const settings = useSettings()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const scroller = useRef<HTMLElement>(null)
  const scrolled = useScrolled(scroller)
  const phone = usePhone()
  useEffect(() => headingRef.current?.focus(), [])
  const empty = pieces.length === 0
  const [chosen, setChosen] = useState<View>('all')
  // With one piece there is nothing to choose between: no words, and the piece shows whatever was chosen before.
  const choosing = pieces.length > 1
  const view = choosing ? chosen : 'all'
  const shown = view === 'all' ? pieces : pieces.filter((p) => p.kind === view)
  // Under All the piece the writer was in lies open, and the rest stand in a row under it, without it. Under its
  // kind it is closed with the others, so every piece is found there.
  const open = view === 'all' ? lyingOpen(pieces, last) : undefined
  const closed = open ? shown.filter((p) => p.id !== open.id) : shown
  // The piece whose menu is open, and the one being renamed, by id.
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const asked = shown.find((p) => p.id === menuFor)
  // Put away from another window, a piece takes its menu with it: brought back, it does not open by itself.
  useEffect(() => {
    if (menuFor && !asked) setMenuFor(null)
  }, [menuFor, asked])
  // On a phone the rest goes quiet while a piece is held: out of reach, under the page colour (PieceMenu).
  const held = phone && asked !== undefined
  // The piece the focus goes back to, once its menu or its field has gone; after a new title, until that has arrived,
  // for it can move the piece, and a moved piece loses the focus.
  const back = useRef<{ id: string; title: string | null } | null>(null)
  useLayoutEffect(() => {
    const to = back.current
    if (!to || menuFor || renaming) return
    // Not taken from what the writer pressed meanwhile.
    if (document.activeElement === document.body)
      scroller.current?.querySelector<HTMLElement>(`[data-piece="${to.id}"]`)?.focus({ preventScroll: to.title === null })
    if (to.title === null || pieces.find((p) => p.id === to.id)?.title === to.title) back.current = null
  }, [menuFor, renaming, pieces])
  const closeMenu = (id: string): void => {
    back.current = { id, title: null }
    setMenuFor(null)
  }
  /** What the open piece and the closed ones share: opening, the menu, and the name. */
  const pieceProps = (piece: Piece) => ({
    piece,
    today,
    asked: asked?.id === piece.id,
    inert: held && asked.id !== piece.id,
    renaming: renaming === piece.id,
    onOpen: () => onOpen(piece),
    onMenu: () => setMenuFor(piece.id),
    onRenamed: (title: string | null) => {
      back.current = { id: piece.id, title }
      setRenaming(null)
      if (title !== null) onRename(piece, title)
    },
  })
  const [exporting, setExporting] = useState<Piece | null>(null)
  const [line, setLine] = useState<string | null>(null)
  // "Put away for 30 days. Undo", for about 6 seconds; ⌘/Ctrl + Z undoes it too while it shows.
  const [awayNow, setAwayNow] = useState<Piece | null>(null)
  // The undo as it is now, for the key listener below (made once per put-away, not per render).
  const undoNow = useRef<() => Promise<void>>(async () => {})
  // As the line shows, not a moment after: its key works as soon as it can be read.
  useLayoutEffect(() => {
    if (!awayNow) return
    const t = setTimeout(() => setAwayNow(null), 6000)
    const undo = (e: KeyboardEvent) => {
      // In a text field, ⌘/Ctrl + Z is that field's own undo.
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [contenteditable]')) return
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        void undoNow.current()
      }
    }
    window.addEventListener('keydown', undo)
    return () => {
      clearTimeout(t)
      window.removeEventListener('keydown', undo)
    }
  }, [awayNow])
  const undoPutAway = async (): Promise<void> => {
    if (!awayNow) return
    const piece = awayNow
    setAwayNow(null)
    await onRestore(piece)
  }
  undoNow.current = undoPutAway
  // Its 4 seconds start once the line before it has gone, so it is never missed.
  useEffect(() => {
    if (!line || awayNow) return
    const t = setTimeout(() => setLine(null), 4000)
    return () => clearTimeout(t)
  }, [line, awayNow])

  const waiting = useUnsaved()
  const refused = useKeptNames().some((k) => k.failed && !k.copied)
  const restart = useUpdateWaiting()
  const emptyKind = view !== 'all' && shown.length === 0
  // One line at a time beside Write, the most important first (spec #127, decision 14).
  let said: ReactNode = null
  if (waiting.length > 0 || refused) said = <UnsavedLine waiting={waiting} onSaveNames={onSaveNames} />
  else if (awayNow) said = <PutAwayLine onUndo={() => void undoPutAway()} />
  else if (line)
    said = (
      <div className="library-line" role="status">
        {line}
      </div>
    )
  else if (restart) said = <UpdateLine onRestart={restart} />
  else if (!emptyKind && exportDue(pieces)) said = <ExportReminder onExport={onExportEverything} onDone={setLine} />

  useRoom(scroller, open ? closed.length : 0, renaming !== null)
  const long = useLong(scroller, empty ? 'nothing' : emptyKind ? 'no kind' : 'pieces')
  const lineBeside = said && (
    <LineBeside phone={phone} over={long}>
      {said}
    </LineBeside>
  )

  const settingsButton = <IconButton icon="settings" label="Settings" quiet onClick={onSettings} />

  return (
    <main ref={scroller} className="library">
      {/* For screen readers, and where the focus starts: the head and the pieces say the rest. */}
      <h1 ref={headingRef} tabIndex={-1} className="visually-hidden" inert={held}>
        Library
      </h1>
      {/* One head on every screen (DESIGN.md, Layout): § and on desktop the name, the words, the screen's actions at the right. */}
      <div className="library-top" data-scrolled={scrolled || undefined} data-words={choosing || undefined} inert={held}>
        <p className="library-mark">
          <span className="home" aria-hidden="true">
            §
          </span>
          {!phone && 'Elbowpatch'}
        </p>
        {choosing && (
          <Words
            view={view}
            onView={(next) => {
              setChosen(next)
              setMenuFor(null)
              scroller.current?.scrollTo(0, 0)
            }}
          />
        )}
        <div className="library-actions">
          {!phone && lineBeside}
          {/* In an empty library the start objects are the way in. */}
          {!phone && !empty && <WriteMenu today={today} onNew={onNew} />}
          {/* Paper / night is in the corner on desktop; on a phone, settings is. */}
          {!phone && settingsButton}
          <ThemeButton />
          {phone && settingsButton}
        </div>
      </div>
      {empty ? (
        <Empty onNew={onNew} firstRun={!settings.firstRunDone} />
      ) : emptyKind ? (
        <EmptyKind kind={view} onNew={onNew} />
      ) : (
        <div className="library-view" data-open={open ? '' : undefined} data-alone={open && !choosing ? '' : undefined}>
          {open && <OpenPiece {...pieceProps(open)} words={words} />}
          {closed.length > 0 && (
            <ul className={open ? 'pieces in-row' : 'pieces'}>
              {closed.map((piece) => (
                <ClosedPiece key={piece.id} {...pieceProps(piece)} opening={words.get(piece.sections[0]?.sectionId ?? '')} />
              ))}
            </ul>
          )}
          <div className="library-notes" inert={held}>
            {!settings.firstRunDone && <SafariNote atFoot />}
          </div>
          {/* Only at the end of a list that scrolls. Everywhere else they are in Settings, one tap away. */}
          {!phone && long && <FootLinks />}
        </div>
      )}
      {phone && <WriteFoot today={today} onNew={onNew} line={lineBeside} write={!empty} inert={held} />}
      {asked && (
        <PieceMenu
          id={asked.id}
          name={asked.title.trim() || 'Untitled'}
          phone={phone}
          scroller={scroller}
          onClose={() => closeMenu(asked.id)}
          onRename={() => {
            setMenuFor(null)
            setRenaming(asked.id)
          }}
          onExport={() => {
            setMenuFor(null)
            setExporting(asked)
          }}
          onPutAway={async () => {
            setMenuFor(null)
            // Never asks first: nothing is lost, and Undo is right there (0006).
            await onPutAway(asked)
            setAwayNow(asked)
          }}
        />
      )}
      {exporting && (
        <ExportSheet
          title={exporting.title.trim() || 'Untitled'}
          pdf={{
            note: pdfNote(exporting.kind),
            make: async () => {
              const name = await onExportPdf(exporting)
              setExporting(null)
              if (name) setLine(savedAs(name))
            },
          }}
          onMarkdown={async () => {
            const name = await onExport(exporting)
            setExporting(null)
            if (name) setLine(savedAs(name))
          }}
          onDone={() => setExporting(null)}
        />
      )}
      <ScrollMark scroller={scroller} />
    </main>
  )
}

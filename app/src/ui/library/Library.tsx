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
import { useLong } from './useLong'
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
  onRename(piece: Piece, title: string): void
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
  const [menuFor, setMenuFor] = useState<string | null>(null)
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
  const restart = useUpdateWaiting()
  const emptyKind = view !== 'all' && shown.length === 0
  // One line at a time beside Write, the most important first (spec #127, decision 14).
  let said: ReactNode = null
  if (waiting.length > 0) said = <UnsavedLine waiting={waiting} />
  else if (awayNow) said = <PutAwayLine onUndo={() => void undoPutAway()} />
  else if (line)
    said = (
      <div className="library-line" role="status">
        {line}
      </div>
    )
  else if (restart) said = <UpdateLine onRestart={restart} />
  else if (!emptyKind && exportDue(pieces)) said = <ExportReminder onExport={onExportEverything} onDone={setLine} />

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
      <h1 ref={headingRef} tabIndex={-1} className="visually-hidden">
        Library
      </h1>
      {/* One head on every screen (DESIGN.md, Layout): § and on desktop the name, the words, the screen's actions at the right. */}
      <div className="library-top" data-scrolled={scrolled || undefined} data-words={choosing || undefined}>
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
        <div className="library-view" data-open={open ? '' : undefined}>
          {open && <OpenPiece piece={open} words={words} today={today} onOpen={() => onOpen(open)} />}
          {closed.length > 0 && (
            <ul className={open ? 'pieces in-row' : 'pieces'}>
              {closed.map((piece) => (
                <ClosedPiece
                  key={piece.id}
                  piece={piece}
                  opening={words.get(piece.sections[0]?.sectionId ?? '')}
                  today={today}
                  menuOpen={menuFor === piece.id}
                  onMenu={(open) => setMenuFor(open ? piece.id : null)}
                  onOpen={() => onOpen(piece)}
                  onRename={(title) => onRename(piece, title)}
                  onExport={() => {
                    setMenuFor(null)
                    setExporting(piece)
                  }}
                  onPutAway={async () => {
                    setMenuFor(null)
                    // Never asks first: nothing is lost, and Undo is right there (0006).
                    await onPutAway(piece)
                    setAwayNow(piece)
                  }}
                />
              ))}
            </ul>
          )}
          <div className="library-notes">{!settings.firstRunDone && <SafariNote atFoot />}</div>
          {/* Only at the end of a list that scrolls. Everywhere else they are in Settings, one tap away. */}
          {!phone && long && <FootLinks />}
        </div>
      )}
      {phone && <WriteFoot today={today} onNew={onNew} line={lineBeside} write={!empty} />}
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

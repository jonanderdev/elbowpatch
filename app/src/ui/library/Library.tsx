import { type ReactElement, useEffect, useRef, useState } from 'react'
import type { SectionWords } from '../../domain/libraryWords'
import type { Kind, Piece } from '../../domain/model'
import { ExportSheet } from '../components/ExportSheet'
import { IconButton } from '../components/Icon'
import { ScrollMark } from '../components/ScrollMark'
import { ThemeButton } from '../components/ThemeButton'
import { usePhone } from '../components/usePhone'
import { useScrolled } from '../components/useScrolled'
import { pdfNote, savedAs } from '../files/exportCopy'
import { useSettings } from '../stores/settings'
import { ClosedPiece } from './ClosedPiece'
import { FootLinks } from './Colophon'
import { Empty, EmptyKind, NewPiece, WriteMenu } from './NewPiece'
import { ExportReminder, SafariNote, UnsavedLine, UpdateLine } from './Notes'
import { type View, Words } from './Words'

interface Props {
  pieces: Piece[]
  /** The words its objects show, by section. */
  words: SectionWords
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
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [exporting, setExporting] = useState<Piece | null>(null)
  const [line, setLine] = useState<string | null>(null)
  useEffect(() => {
    if (!line) return
    const t = setTimeout(() => setLine(null), 4000)
    return () => clearTimeout(t)
  }, [line])
  // "Put away for 30 days. Undo", for about 6 seconds; ⌘/Ctrl + Z undoes it too while it shows.
  const [awayNow, setAwayNow] = useState<Piece | null>(null)
  // The undo as it is now, for the key listener below (made once per put-away, not per render).
  const undoNow = useRef<() => Promise<void>>(async () => {})
  useEffect(() => {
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
          {!phone && <WriteMenu today={today} onNew={onNew} />}
          {/* Paper / night is in the corner on desktop; on a phone, settings is. */}
          {!phone && settingsButton}
          <ThemeButton />
          {phone && settingsButton}
        </div>
      </div>
      {empty ? (
        <div className="library-inner">
          <Empty today={today} onNew={onNew} firstRun={!settings.firstRunDone} />
        </div>
      ) : view !== 'all' && shown.length === 0 ? (
        <div className="library-inner">
          <EmptyKind kind={view} today={today} onNew={onNew} />
        </div>
      ) : (
        <div className="library-view">
          <ul className="pieces">
            {shown.map((piece) => (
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
          <div className="library-notes">
            {!settings.firstRunDone && <SafariNote atFoot />}
            <ExportReminder pieces={pieces} onExport={onExportEverything} onDone={setLine} />
          </div>
          {/* On a phone they are in Settings, one tap away. */}
          {!phone && <FootLinks />}
        </div>
      )}
      <NewPiece today={today} onNew={onNew} />
      <div className="library-lines">
        <UnsavedLine />
        <UpdateLine />
        {awayNow && (
          <div className="line surface" role="status">
            <span className="quiet-text">Put away for 30 days.</span>
            <button type="button" onClick={() => void undoPutAway()}>
              Undo
            </button>
          </div>
        )}
        {line && (
          <div className="line surface" role="status">
            {line}
          </div>
        )}
      </div>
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

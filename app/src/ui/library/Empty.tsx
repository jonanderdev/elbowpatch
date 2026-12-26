import type { ReactElement } from 'react'
import type { Kind } from '../../domain/model'
import { FootLinks } from './Colophon'
import { KINDS } from './NewPiece'
import { SafariNote } from './Notes'
import { ClosedBook, ClosedJournal, EssaySheets } from './objects'

const STARTS: Record<Kind, string> = { book: 'Start a book', journal: 'Start a journal', essay: 'Start an essay' }

/** A start object: the kind's closed object, blank, with its words under it (DESIGN.md, The library). */
function Start({ kind, onNew }: { kind: Kind; onNew(kind: Kind): void }): ReactElement {
  return (
    <button type="button" className={`start ${kind}`} onClick={() => onNew(kind)}>
      {kind === 'book' && <ClosedBook grey="pale">{null}</ClosedBook>}
      {kind === 'journal' && <ClosedJournal grey="ink">{null}</ClosedJournal>}
      {kind === 'essay' && <EssaySheets>{null}</EssaySheets>}
      <span className="start-words">{STARTS[kind]}</span>
    </button>
  )
}

/** A library with nothing in it: three blank objects are the way in, with no words and no Write. */
export function Empty({ onNew, firstRun }: { onNew(kind: Kind): void; firstRun: boolean }): ReactElement {
  return (
    <div className="empty-library">
      <p className="empty-line">Begin anywhere.</p>
      <div className="starts">
        {KINDS.map(({ kind }) => (
          <Start key={kind} kind={kind} onNew={onNew} />
        ))}
      </div>
      {firstRun && <SafariNote />}
      <FootLinks />
    </div>
  )
}

const NONE: Record<Kind, string> = { book: 'No books yet.', journal: 'No journal yet.', essay: 'No essays yet.' }

/** A kind with nothing in it: one line, and its one start object. */
export function EmptyKind({ kind, onNew }: { kind: Kind; onNew(kind: Kind): void }): ReactElement {
  return (
    <div className="empty-library empty-kind">
      <p className="empty-line">{NONE[kind]}</p>
      <div className="starts">
        <Start kind={kind} onNew={onNew} />
      </div>
    </div>
  )
}

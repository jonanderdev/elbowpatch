import type { ReactElement, ReactNode } from 'react'
import { type CoverGrey, coverGrey } from '../../domain/covers'
import type { Kind } from '../../domain/model'

// The library's objects (DESIGN.md, The library; the design file, Components). The shape says the kind, and
// nothing is on them but the title, given as children: a line of text, or the field that renames it.

/** A closed book: a cover with a spine, its pages showing at the fore-edge. */
export function ClosedBook({ grey, children }: { grey: CoverGrey; children: ReactNode }): ReactElement {
  return (
    <span className="object closed-book" data-grey={grey}>
      <span className="cover">{children}</span>
    </span>
  )
}

/** A closed journal: rounded outer corners, and a band down the right. */
export function ClosedJournal({ grey, children }: { grey: CoverGrey; children: ReactNode }): ReactElement {
  return (
    <span className="object closed-journal" data-grey={grey}>
      <span className="cover">{children}</span>
    </span>
  )
}

/** An essay: loose sheets, one on another. */
export function EssaySheets({ children }: { children: ReactNode }): ReactElement {
  return (
    <span className="object essay-sheets">
      <span className="sheet-under" />
      <span className="sheet-under" />
      <span className="sheet-top">{children}</span>
    </span>
  )
}

/** A piece's closed object, of its kind; a cover's grey comes from the piece's id. */
export function ClosedObject({ kind, id, children }: { kind: Kind; id: string; children: ReactNode }): ReactElement {
  if (kind === 'essay') return <EssaySheets>{children}</EssaySheets>
  const Cover = kind === 'book' ? ClosedBook : ClosedJournal
  return <Cover grey={coverGrey(id)}>{children}</Cover>
}

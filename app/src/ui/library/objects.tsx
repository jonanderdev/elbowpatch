import { Fragment, type ReactElement, type ReactNode } from 'react'
import { type CoverGrey, coverGrey } from '../../domain/covers'
import type { Block, Span } from '../../domain/markdown'
import type { Kind } from '../../domain/model'

// The library's objects (DESIGN.md, The library; the design file, Components). The shape says the kind, and
// nothing is on them but the title, given as children: a line of text, or the field that renames it. An essay's
// sheets show its first lines too.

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

/** An essay: loose sheets, one on another, with its first lines under its title. */
export function EssaySheets({ opening = [], children }: { opening?: Block[]; children: ReactNode }): ReactElement {
  return (
    <span className="object essay-sheets">
      <span className="sheet-under" />
      <span className="sheet-under" />
      <span className="sheet-top">
        <span className="sheet-words">
          {children}
          {opening.length > 0 && <FirstLines blocks={opening} />}
        </span>
      </span>
    </span>
  )
}

/** A picture of the text, never meant to be read, so assistive tech does not hear it. */
function FirstLines({ blocks }: { blocks: Block[] }): ReactElement {
  return (
    <span className="first-lines" aria-hidden="true">
      {blocks.map((block, i) => (
        <span key={i} className={block.type}>
          {block.type === 'raw' ? block.text : block.spans.map(marked)}
        </span>
      ))}
    </span>
  )
}

function marked({ text, marks }: Span, i: number): ReactElement {
  const words = marks.includes('em') ? <em>{text}</em> : text
  return marks.includes('strong') ? <strong key={i}>{words}</strong> : <Fragment key={i}>{words}</Fragment>
}

/** A piece's closed object, of its kind; a cover's grey comes from the piece's id, an essay's first lines from its text. */
export function ClosedObject({ kind, id, opening, children }: { kind: Kind; id: string; opening?: Block[]; children: ReactNode }): ReactElement {
  if (kind === 'essay') return <EssaySheets opening={opening}>{children}</EssaySheets>
  const Cover = kind === 'book' ? ClosedBook : ClosedJournal
  return <Cover grey={coverGrey(id)}>{children}</Cover>
}

import { Fragment, type ReactElement, type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { type CoverGrey, coverGrey } from '../../domain/covers'
import type { Block, Span } from '../../domain/markdown'
import type { Kind, Place } from '../../domain/model'
import { number } from '../../domain/words'
import { columnOf, lastColumn, type SheetChapter, sheetFlow, showColumn } from '../../page/sheets'
import { usePhone } from '../components/usePhone'

// The library's objects (DESIGN.md, The library; the design file, Components). The shape says the kind, and
// nothing is on a closed one but the title, given as children: a line of text, or the field that renames it. An
// essay's sheets show its first lines too. An open book shows the words at the writer's place.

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

/** What a sheet carries besides its text: its chapter in small italic, unless the chapter opens on it. */
interface Sheet {
  head?: string
  /** The sheet holds text, so it can carry a number. */
  text: boolean
}
interface Sheets {
  left: Sheet & { titlePage: boolean }
  right: Sheet
}
const BLANK: Sheets = { left: { text: false, titlePage: false }, right: { text: false } }

/** The chapters an open book shows, as they were read; none where the text could not be. */
export interface OpenBookText {
  /** The chapter that holds the writer's place, and where in it; no place, and it lies at the chapter's start. */
  at?: SheetChapter
  place?: Pick<Place, 'paragraph' | 'offset' | 'snippet'>
  /** The chapter before it, whose last sheet may lie on the left. */
  before?: SheetChapter
  /** The book's first chapter: before it comes the title page. */
  first: boolean
}

/**
 * An open book: two sheets on a board, with the words at the writer's place on the right and the ones before on
 * the left (DESIGN.md, The library). The text is set in columns as the page's is, one per sheet, so only whole
 * lines show; at the library's own sizes, which text settings do not reach. A picture, for the eye only.
 */
export function OpenBook(props: {
  title: string
  subtitle?: string
  text: OpenBookText
  /** The page the writer left, as its foot says it; none while it is not known. */
  page?: number
  /** Whether the left sheet turned out to be the book's title page. */
  onTitlePage?(titlePage: boolean): void
}): ReactElement {
  const { at, place, before, first } = props.text
  const phone = usePhone()
  const spread = useRef<HTMLSpanElement>(null)
  const leftWords = useRef<HTMLSpanElement>(null)
  const [sheets, setSheets] = useState(BLANK)
  const onTitlePage = useRef(props.onTitlePage)
  onTitlePage.current = props.onTitlePage

  // Before the first paint, so the book is never seen with blank sheets first; again when a face arrives late and
  // moves the lines, and when the sheets change size. Laid out anew only when what they show has changed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the place by what finds it, and `phone` for the sheets' size.
  useLayoutEffect(() => {
    const [across, left] = [spread.current, leftWords.current]
    if (!across || !left) return
    const lay = (): void => {
      across.replaceChildren()
      left.replaceChildren()
      let next = BLANK
      if (at) {
        const { flow, at: found } = sheetFlow(at, place ?? { paragraph: 0, offset: 0, snippet: '' })
        across.append(flow)
        const column = found ? columnOf(flow, found) : 0
        const right: Sheet = { text: true, ...(column > 0 && { head: at.title }) }
        if (column > 0) {
          // The column before it, of the same chapter.
          showColumn(flow, column - 1)
          next = { left: { text: true, titlePage: false, ...(column > 1 && { head: at.title }) }, right }
        } else {
          showColumn(flow, 0, 1)
          if (first) next = { left: { text: false, titlePage: true }, right }
          else if (before) {
            // Across the chapter's start: the last sheet of the chapter before.
            const ended = sheetFlow(before).flow
            left.append(ended)
            const last = lastColumn(ended)
            showColumn(ended, last)
            next = { left: { text: true, titlePage: false, ...(last > 0 && { head: before.title }) }, right }
          } else next = { left: BLANK.left, right }
        }
      }
      setSheets(next)
      onTitlePage.current?.(next.left.titlePage)
    }
    lay()
    document.fonts.addEventListener('loadingdone', lay)
    return () => document.fonts.removeEventListener('loadingdone', lay)
  }, [at?.blocks, at?.title, at?.lang, before?.blocks, before?.title, first, place?.paragraph, place?.offset, place?.snippet, phone])

  const { page } = props
  const title = props.title.trim()
  return (
    <span className="open-book" aria-hidden="true">
      <span className="open-sheet left">
        {sheets.left.head?.trim() && <span className="open-head">{sheets.left.head}</span>}
        {sheets.left.titlePage && (
          <span className="open-title-page">
            <span className="open-book-title" data-empty={!title || undefined}>
              {title || 'Untitled'}
            </span>
            {props.subtitle?.trim() && <span className="open-subtitle">{props.subtitle}</span>}
          </span>
        )}
        <span ref={leftWords} className="open-left-words" />
        {/* The page before the one left; a number that is not known stands aside. */}
        {sheets.left.text && page !== undefined && page > 1 && <span className="open-folio">{number(page - 1)}</span>}
      </span>
      <span className="open-sheet right">
        {sheets.right.head?.trim() && <span className="open-head">{sheets.right.head}</span>}
        {sheets.right.text && page !== undefined && <span className="open-folio">{number(page)}</span>}
      </span>
      {/* One window over both sheets' text: the place's column and the one before it are neighbours in one flow. */}
      <span ref={spread} className="open-spread" />
    </span>
  )
}

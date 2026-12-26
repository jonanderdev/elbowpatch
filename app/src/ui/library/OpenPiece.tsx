import { type ReactElement, type ReactNode, useState } from 'react'
import { openPlace } from '../../domain/captions'
import { openChapters, openDays, type SectionWords } from '../../domain/libraryWords'
import type { OutlineSection, Piece } from '../../domain/model'
import { placePage } from '../../domain/pieces'
import { dayTitle } from '../../domain/words'
import type { SheetChapter } from '../../page/sheets'
import { usePhone } from '../components/usePhone'
import { KINDS } from './NewPiece'
import { OpenBook, type OpenBookText, type OpenDay, OpenEssay, OpenJournal } from './objects'
import { RenameField } from './RenameField'
import { shorter } from './shorter'
import { usePress } from './usePress'

interface Props {
  piece: Piece
  /** The words its sheets show, by section; a section not there could not be read, and its sheets stay blank. */
  words: SectionWords
  today: string
}

/**
 * The piece the writer was in, lying open, with its name and where they were under it: all one button, which
 * opens it at their place, a journal at today (DESIGN.md, The library). It has the closed ones' menu, and is renamed in
 * its caption's place.
 */
export function OpenPiece({
  asked,
  inert,
  renaming,
  onOpen,
  onMenu,
  onRenamed,
  ...props
}: Props & {
  /** Its menu is open. */
  asked: boolean
  /** Another piece is held on a phone: this one is out of reach. */
  inert: boolean
  renaming: boolean
  onOpen(): void
  onMenu(): void
  /** The new title, or none. */
  onRenamed(title: string | null): void
}): ReactElement {
  const { piece } = props
  const phone = usePhone()
  const screen = phone ? 'phone' : 'desktop'
  const [titlePage, setTitlePage] = useState(false)
  const name = piece.title.trim() || 'Untitled'
  const kind = KINDS.find((k) => k.kind === piece.kind)!.word
  const place = openPlace(piece, screen, props.today, Date.now())
  const essay = piece.kind === 'essay' ? openEssay(props) : undefined
  const days = piece.kind === 'journal' ? openJournal(props) : undefined
  // The name is not said twice: an essay's is on its page, and on desktop a book's or a journal's on its title page. A
  // phone's left sheet is off the screen.
  const said = essay !== undefined || (!phone && (piece.kind === 'journal' ? days !== undefined && !days.before : piece.kind === 'book' && titlePage))
  const titles = { title: piece.title, ...(piece.subtitle && { subtitle: piece.subtitle }) }
  const page = placePage(piece, screen)
  const press = usePress(onOpen, onMenu)
  const whole = (caption: ReactNode): ReactElement => (
    <>
      {piece.kind === 'book' && <OpenBook {...titles} text={openBook(props)} {...(page !== undefined && { page })} onTitlePage={setTitlePage} />}
      {piece.kind === 'journal' && <OpenJournal {...titles} {...(days && { days })} />}
      {piece.kind === 'essay' && <OpenEssay {...(essay && { page: essay })} />}
      <span className="open-caption">{caption}</span>
    </>
  )
  // A field cannot stand in a button. It takes the name's line; with no name there, the only line's place.
  if (renaming)
    return (
      <div className="open-piece" data-kind={piece.kind}>
        {whole(
          <>
            <RenameField title={piece.title} className="open-name" onDone={onRenamed} />
            {!said && <span className="open-place">{shorter(place)}</span>}
          </>,
        )}
      </div>
    )
  return (
    <button
      type="button"
      className="open-piece"
      data-kind={piece.kind}
      data-piece={piece.id}
      data-menu={asked || undefined}
      inert={inert}
      aria-label={[name, kind, ...place.split(' · ')].join(', ')}
      aria-haspopup="menu"
      {...press}
    >
      {whole(
        <>
          {!said && <span className="open-name">{name}</span>}
          <span className="open-place">{shorter(place)}</span>
        </>,
      )}
    </button>
  )
}

/** A section as a sheet shows it, under its own title or another; none if its text could not be read. */
function sheetOf({ piece, words }: Props, section: OutlineSection | undefined, title = section?.title ?? ''): SheetChapter | undefined {
  const blocks = section && words.get(section.sectionId)
  return blocks && { title, blocks, lang: piece.lang }
}

function openBook(props: Props): OpenBookText {
  const { piece } = props
  const { at, before, first } = openChapters(piece)
  const [here, earlier] = [sheetOf(props, at), sheetOf(props, before)]
  return {
    ...(here && { at: here }),
    ...(earlier && { before: earlier }),
    // A place in a chapter that has left the book lies at the first chapter's start.
    ...(piece.place?.sectionId === at.sectionId && { place: piece.place }),
    first,
  }
}

/** An essay's first page. */
const openEssay = (props: Props): SheetChapter | undefined => sheetOf(props, props.piece.sections[0], props.piece.title)

const NOTHING_YET: SheetChapter['blocks'] = []

/** Today and the last written day before it; none if either could not be read, and then both sheets are blank. */
function openJournal(props: Props): { before?: OpenDay; today: OpenDay } | undefined {
  const { piece, today } = props
  const days = openDays(piece, today)
  const day = (section: OutlineSection): OpenDay | undefined => {
    const sheet = sheetOf(props, section, dayTitle(section.title))
    return sheet && { ...sheet, words: piece.words?.[section.sectionId] ?? 0 }
  }
  const right = days.today ? day(days.today) : { title: dayTitle(today), blocks: NOTHING_YET, lang: piece.lang, words: 0 }
  const left = days.before && day(days.before)
  if (!right || (days.before && !left)) return undefined
  return { today: right, ...(left && { before: left }) }
}

import { type ReactElement, useState } from 'react'
import { openPlace } from '../../domain/captions'
import { openChapters, type SectionWords } from '../../domain/libraryWords'
import type { Piece } from '../../domain/model'
import { placePage } from '../../domain/pieces'
import { usePhone } from '../components/usePhone'
import { OpenBook, type OpenBookText } from './objects'

/**
 * The piece the writer was in, lying open at their place, with its name and where they were under it: all one
 * button, which opens it there (DESIGN.md, The library).
 */
export function OpenPiece(props: {
  piece: Piece
  /** The words its sheets show, by section; a section not there could not be read, and its sheets stay blank. */
  words: SectionWords
  today: string
  onOpen(): void
}): ReactElement {
  const { piece, words } = props
  const phone = usePhone()
  const screen = phone ? 'phone' : 'desktop'
  const [titlePage, setTitlePage] = useState(false)
  const name = piece.title.trim() || 'Untitled'
  const place = openPlace(piece, screen, props.today, Date.now())
  const { at, before, first } = openChapters(piece)
  const chapter = (section: typeof at | undefined) => {
    const blocks = section && words.get(section.sectionId)
    return blocks && { title: section.title, blocks, lang: piece.lang }
  }
  const [here, earlier] = [chapter(at), chapter(before)]
  const text: OpenBookText = {
    ...(here && { at: here }),
    ...(earlier && { before: earlier }),
    // A place in a chapter that has left the book lies at the first chapter's start.
    ...(piece.place?.sectionId === at.sectionId && { place: piece.place }),
    first,
  }
  const page = placePage(piece, screen)
  return (
    <button type="button" className="open-piece" aria-label={[name, ...place.split(' · ')].join(', ')} onClick={props.onOpen}>
      <OpenBook
        title={piece.title}
        {...(piece.subtitle && { subtitle: piece.subtitle })}
        text={text}
        {...(page !== undefined && { page })}
        onTitlePage={setTitlePage}
      />
      <span className="open-caption">
        {/* On desktop a title page already says the name; a phone's left sheet is off the screen. */}
        {(phone || !titlePage) && <span className="open-name">{name}</span>}
        <span className="open-place">{place}</span>
      </span>
    </button>
  )
}

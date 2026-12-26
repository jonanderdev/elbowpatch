import { type ReactElement, useRef } from 'react'
import { pieceDate, pieceSize } from '../../domain/captions'
import type { Block } from '../../domain/markdown'
import type { Piece } from '../../domain/model'
import { KINDS } from './NewPiece'
import { ClosedObject } from './objects'
import { RenameField } from './RenameField'
import { shorter } from './shorter'
import { useFitTitle } from './useFitTitle'
import { usePress } from './usePress'

/**
 * One closed piece: its object, and under it its size and its date, all one button. Press and hold, right-click, or
 * the menu key / Shift + F10 asks for its menu (PieceMenu). It is renamed on its own cover.
 */
export function ClosedPiece(props: {
  piece: Piece
  /** An essay's first blocks, for its sheets; none while they are not known. */
  opening: Block[] | undefined
  today: string
  /** Its menu is open. */
  asked: boolean
  /** Another piece is held on a phone: this one is out of reach. */
  inert: boolean
  renaming: boolean
  onMenu(): void
  onOpen(): void
  /** The new title, or none. */
  onRenamed(title: string | null): void
}): ReactElement {
  const { piece } = props
  const name = piece.title.trim() || 'Untitled'
  const size = pieceSize(piece)
  const date = pieceDate(piece, props.today, Date.now())
  const press = usePress(props.onOpen, props.onMenu)

  const caption = (
    <span className="piece-caption">
      <span className="piece-size">{size}</span>
      <span>{shorter(date)}</span>
    </span>
  )

  return (
    <li className="piece" data-menu={props.asked || undefined} inert={props.inert}>
      {props.renaming ? (
        <div className="closed-piece">
          <ClosedObject kind={piece.kind} id={piece.id} opening={props.opening}>
            <RenameField title={piece.title} className="object-title" onDone={props.onRenamed} />
          </ClosedObject>
          {caption}
        </div>
      ) : (
        <button
          type="button"
          className="closed-piece"
          data-piece={piece.id}
          aria-label={[name, KINDS.find((k) => k.kind === piece.kind)?.word, size, date].join(', ')}
          aria-haspopup="menu"
          {...press}
        >
          <ClosedObject kind={piece.kind} id={piece.id} opening={props.opening}>
            <Title>{name}</Title>
          </ClosedObject>
          {caption}
        </button>
      )}
    </li>
  )
}

/** The writer's title on its object: up to five lines, and smaller where a word is too long. */
function Title({ children }: { children: string }): ReactElement {
  const title = useRef<HTMLSpanElement>(null)
  useFitTitle(title, children)
  return (
    <span ref={title} className="object-title">
      {children}
    </span>
  )
}

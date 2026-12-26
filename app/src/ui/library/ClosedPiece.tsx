import { type ReactElement, useEffect, useRef, useState } from 'react'
import { pieceDate, pieceSize } from '../../domain/captions'
import type { Block } from '../../domain/markdown'
import type { Piece } from '../../domain/model'
import { IconButton } from '../components/Icon'
import { KINDS } from './NewPiece'
import { ClosedObject } from './objects'
import { useFitTitle } from './useFitTitle'

/**
 * One closed piece: its object, and under it its size and its date, all one button. Press and hold,
 * right-click, or the menu key / Shift + F10 opens the piece menu over it (DESIGN.md, The library).
 */
export function ClosedPiece(props: {
  piece: Piece
  /** An essay's first blocks, for its sheets; none while they are not known. */
  opening: Block[] | undefined
  today: string
  menuOpen: boolean
  onMenu(open: boolean): void
  onOpen(): void
  onRename(title: string): void
  onExport(): void
  onPutAway(): void
}): ReactElement {
  const { piece, menuOpen, onMenu } = props
  const [renaming, setRenaming] = useState(false)
  const name = piece.title.trim() || 'Untitled'
  const size = pieceSize(piece)
  const date = pieceDate(piece, props.today, Date.now())
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const held = useRef(false)
  const renamed = useRef<string | null>(null)

  useEffect(() => {
    if (menuOpen) menu.current?.querySelector('button')?.focus()
  }, [menuOpen])
  useEffect(() => {
    if (!renaming) return
    input.current?.focus()
    input.current?.select()
  }, [renaming])
  // A new title can move the piece, and a moved piece loses focus: it takes it back once the library has settled.
  useEffect(() => {
    if (piece.title !== renamed.current) return
    renamed.current = null
    if (document.activeElement === document.body) button.current?.focus()
  }, [piece.title])
  // The parent's onMenu as it is now, for the listeners below (attached while the menu is open).
  const onMenuNow = useRef(onMenu)
  onMenuNow.current = onMenu
  useEffect(() => {
    if (!menuOpen) return
    const away = (e: Event): void => {
      if (!menu.current?.contains(e.target as Node)) onMenuNow.current(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      onMenuNow.current(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [menuOpen])

  const finishRename = (keep: boolean) => {
    // Enter commits, then the field leaves and blurs: only the first counts, and a missing field renames nothing.
    if (!input.current || !renaming) return
    const title = input.current.value.trim()
    setRenaming(false)
    if (keep && title !== piece.title.trim()) {
      renamed.current = title
      props.onRename(title)
    }
    requestAnimationFrame(() => button.current?.focus())
  }

  const caption = (
    <span className="piece-caption">
      <span className="piece-size">{size}</span>
      <span>{date}</span>
    </span>
  )

  return (
    <li className="piece">
      {renaming ? (
        <div className="closed-piece">
          <ClosedObject kind={piece.kind} id={piece.id} opening={props.opening}>
            <input
              ref={input}
              className="object-title rename"
              defaultValue={piece.title}
              aria-label="Title"
              onKeyDown={(e) => {
                if (e.key === 'Enter') finishRename(true)
                if (e.key === 'Escape') finishRename(false)
              }}
              onBlur={() => finishRename(true)}
            />
          </ClosedObject>
          {caption}
        </div>
      ) : (
        <button
          ref={button}
          type="button"
          className="closed-piece"
          aria-label={[name, KINDS.find((k) => k.kind === piece.kind)?.word, size, date].join(', ')}
          aria-haspopup="menu"
          onClick={() => {
            if (held.current) held.current = false
            else props.onOpen()
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            onMenu(true)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
              e.preventDefault()
              onMenu(true)
            }
          }}
          onPointerDown={(e) => {
            if (e.pointerType !== 'touch') return
            clearTimeout(hold.current)
            hold.current = setTimeout(() => {
              held.current = true
              onMenu(true)
            }, 500)
          }}
          onPointerUp={() => clearTimeout(hold.current)}
          onPointerCancel={() => clearTimeout(hold.current)}
          onPointerMove={() => clearTimeout(hold.current)}
        >
          <ClosedObject kind={piece.kind} id={piece.id} opening={props.opening}>
            <Title>{name}</Title>
          </ClosedObject>
          {caption}
        </button>
      )}
      {menuOpen && (
        <div
          ref={menu}
          className="bar surface piece-menu"
          role="menu"
          aria-label={name}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
            if (!step) return
            e.preventDefault()
            const box = menu.current
            if (!box) return
            const items = [...box.querySelectorAll('button')]
            const at = items.indexOf(document.activeElement as HTMLButtonElement)
            items[(at + step + items.length) % items.length]?.focus()
          }}
          onBlur={(e) => {
            // Tabbing out closes it, as a press elsewhere does. (Safari does not focus a clicked
            // button, so a click inside blurs to nothing: that is not leaving.)
            const to = e.relatedTarget as Node | null
            if (to && !menu.current?.contains(to)) onMenu(false)
          }}
        >
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              onMenu(false)
              setRenaming(true)
            }}
          >
            Rename
          </button>
          <button type="button" role="menuitem" className="menu-item" onClick={props.onExport}>
            Export
          </button>
          <span className="tooltip-anchor">
            <button type="button" role="menuitem" className="menu-item" aria-describedby={`away-${piece.id}`} onClick={props.onPutAway}>
              Put away
            </button>
            <span role="tooltip" id={`away-${piece.id}`} className="tooltip surface">
              Hidden for 30 days. Bring it back from Settings.
            </span>
          </span>
          <span className="bar-separator" />
          <IconButton
            icon="close"
            label="Close"
            onClick={() => {
              onMenu(false)
              button.current?.focus()
            }}
          />
        </div>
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

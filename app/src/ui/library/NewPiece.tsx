import { type ReactElement, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import type { Kind } from '../../domain/model'
import { ordinal } from '../../domain/words'
import { IconButton } from '../components/Icon'
import { moveInMenu } from './menuKeys'

/** The three kinds, in the order the library and the Write bar show them. */
export const KINDS: { kind: Kind; group: string; word: string }[] = [
  { kind: 'book', group: 'Books', word: 'Book' },
  { kind: 'journal', group: 'Journal', word: 'Journal' },
  { kind: 'essay', group: 'Essays', word: 'Essay' },
]

/** Kinds have marks, not drawings: & for a book, today's date for the journal, ¶ for an essay. */
export function KindMark({ kind, today }: { kind: Kind; today: string }): ReactElement {
  if (kind === 'book')
    return (
      <span className="mark" aria-hidden="true">
        &amp;
      </span>
    )
  if (kind === 'essay')
    return (
      <span className="mark" aria-hidden="true">
        ¶
      </span>
    )
  const day = Number(today.slice(8, 10))
  return (
    <span className="mark" aria-hidden="true">
      {day}
      <sup>{ordinal(day)}</sup>
    </span>
  )
}

/**
 * Opens and closes what Write offers: the first kind takes the focus, and Escape or a press elsewhere closes it.
 * The focus then goes back to Write, unless the press gave it to something else.
 */
function useWrite(box: RefObject<HTMLElement | null>): { open: boolean; toggle(): void } {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    box.current?.querySelector<HTMLElement>('.menu-item')?.focus()
    const away = (e: Event): void => {
      const pressed = e.target as Element
      if (box.current?.contains(pressed)) return
      // The library's line moves back as this closes: only once the press on it is done, or it would leave from under it.
      if (e.type === 'pointerdown' && pressed.closest('.line-beside')) return
      setOpen(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('click', away)
    window.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('click', away)
      window.removeEventListener('keydown', esc)
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) box.current?.querySelector<HTMLElement>('.write')?.focus({ preventScroll: true })
      })
    }
  }, [open, box])
  return { open, toggle: () => setOpen((o) => !o) }
}

/** The one word that stands in a shape (DESIGN.md, Control): flat, 44px tall on a phone, 30px in a 44px tap area on desktop. */
function Write({ open, onClick }: { open: boolean; onClick(): void }): ReactElement {
  return (
    <button type="button" className="write" aria-expanded={open} onClick={onClick}>
      <span className="write-shape surface flat">Write</span>
    </button>
  )
}

/** The three kinds, each its mark and its word. */
function Kinds({ today, onNew, role }: { today: string; onNew(kind: Kind): void; role?: 'menuitem' }): ReactElement {
  return (
    <>
      {KINDS.map(({ kind, word }) => (
        <button key={kind} type="button" role={role} className="menu-item" onClick={() => onNew(kind)}>
          <KindMark kind={kind} today={today} />
          {word}
        </button>
      ))}
    </>
  )
}

/**
 * Write at a phone's foot (DESIGN.md, The library), over the pieces, with the library's line at its left. Tapped, it
 * opens where it stands into a bar as flat as itself: Book, Journal, Essay, then close. Without `write`, in an empty
 * library, the line stands there alone. Inert while a piece is held.
 */
export function WriteFoot({
  today,
  onNew,
  line,
  write,
  inert,
}: {
  today: string
  onNew(kind: Kind): void
  line: ReactNode
  write: boolean
  inert: boolean
}): ReactElement {
  const box = useRef<HTMLDivElement>(null)
  const { open, toggle } = useWrite(box)
  return (
    <div className="library-foot" data-open={open || undefined} inert={inert}>
      {line}
      {write && (
        <div ref={box} className="write-anchor">
          {open ? (
            <div className="bar surface flat new-piece-bar" role="toolbar" aria-label="Write">
              <Kinds today={today} onNew={onNew} />
              <span className="bar-separator" />
              <IconButton icon="close" label="Close" onClick={toggle} />
            </div>
          ) : (
            <Write open={false} onClick={toggle} />
          )}
        </div>
      )}
    </div>
  )
}

/** Write in the desktop's head: pressed, it keeps the pressed tint and drops a small menu under itself. */
export function WriteMenu({ today, onNew }: { today: string; onNew(kind: Kind): void }): ReactElement {
  const box = useRef<HTMLDivElement>(null)
  const { open, toggle } = useWrite(box)
  return (
    <div ref={box} className="write-anchor">
      <Write open={open} onClick={toggle} />
      {open && (
        <div className="write-menu surface" role="menu" aria-label="Write" onKeyDown={(e) => void moveInMenu(e)}>
          <Kinds today={today} onNew={onNew} role="menuitem" />
        </div>
      )}
    </div>
  )
}

import { type ReactElement, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import type { Kind } from '../../domain/model'
import { ordinal } from '../../domain/words'
import { IconButton } from '../components/Icon'
import { FootLinks } from './Colophon'
import { SafariNote } from './Notes'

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
 * opens where it stands into a bar as flat as itself: Book, Journal, Essay, then close.
 */
export function WriteFoot({ today, onNew, line }: { today: string; onNew(kind: Kind): void; line: ReactNode }): ReactElement {
  const box = useRef<HTMLDivElement>(null)
  const { open, toggle } = useWrite(box)
  return (
    <div className="library-foot" data-open={open || undefined}>
      {line}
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
        <div className="write-menu surface" role="menu" aria-label="Write">
          <Kinds today={today} onNew={onNew} role="menuitem" />
        </div>
      )}
    </div>
  )
}

/**
 * The start objects: a shape for each kind, drawn with a dashed line (DESIGN.md,
 * The library). Drawn here in the current colour, so one drawing serves paper and night.
 */
const OUTLINES: Record<Kind, ReactNode> = {
  // A book: squarer corners on the spine side, and the spine line near it.
  book: (
    <>
      <path d="M2.5 0.5H93.5Q99.5 0.5 99.5 6.5V133.5Q99.5 139.5 93.5 139.5H2.5Q0.5 139.5 0.5 137.5V2.5Q0.5 0.5 2.5 0.5Z" />
      <path d="M10.5 0.5V139.5" />
    </>
  ),
  // A journal: rounded all round, with a band down the right.
  journal: (
    <>
      <rect x="0.5" y="0.5" width="99" height="139" rx="10" />
      <path d="M86.5 0.5V139.5" />
    </>
  ),
  // An essay: a sheet with its top-right corner folded.
  essay: (
    <>
      <path d="M2.5 0.5H83.5L99.5 16.5V137.5Q99.5 139.5 97.5 139.5H2.5Q0.5 139.5 0.5 137.5V2.5Q0.5 0.5 2.5 0.5Z" />
      <path d="M83.5 0.5V16.5H99.5" />
    </>
  ),
}

const STARTS: Record<Kind, string> = { book: 'Start a book', journal: 'Start a journal', essay: 'Start an essay' }

/** A start object: the kind's shape, dashed, with its words inside. The dashed shape is the button. */
export function Start({ kind, today, onNew }: { kind: Kind; today: string; onNew(kind: Kind): void }): ReactElement {
  return (
    <button type="button" className={`start ${kind}`} onClick={() => onNew(kind)}>
      <svg className="start-outline" viewBox="0 0 100 140" width="100" height="140" aria-hidden="true">
        {OUTLINES[kind]}
      </svg>
      {STARTS[kind]}
      <KindMark kind={kind} today={today} />
    </button>
  )
}

export function Empty({ today, onNew, firstRun }: { today: string; onNew(kind: Kind): void; firstRun: boolean }): ReactElement {
  return (
    <div className="empty-library">
      <div className="empty-mark" aria-hidden="true">
        §
      </div>
      <p className="empty-line">Begin anywhere.</p>
      <div className="starts">
        {KINDS.map(({ kind }) => (
          <Start key={kind} kind={kind} today={today} onNew={onNew} />
        ))}
      </div>
      {firstRun && <SafariNote />}
      {/* The large § is the mark here: the links stand alone at the foot, on Write's row on a phone. */}
      <FootLinks atFoot />
    </div>
  )
}

const NONE: Record<Kind, string> = { book: 'No books yet.', journal: 'No journal yet.', essay: 'No essays yet.' }

/** A kind with nothing in it: the kind's mark large, one line, and its one start object. */
export function EmptyKind({ kind, today, onNew }: { kind: Kind; today: string; onNew(kind: Kind): void }): ReactElement {
  return (
    <div className="empty-library empty-kind">
      <div className="empty-mark" aria-hidden="true">
        <KindMark kind={kind} today={today} />
      </div>
      <p className="empty-line">{NONE[kind]}</p>
      <div className="starts">
        <Start kind={kind} today={today} onNew={onNew} />
      </div>
    </div>
  )
}

/**
 * Safari deletes a site's storage after 7 days away unless it is on the Home
 * Screen (0010): the one real risk, said once, there only.
 */

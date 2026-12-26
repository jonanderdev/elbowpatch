import { type ReactElement, useEffect, useRef, useState } from 'react'
import type { Kind } from '../../domain/model'
import { ordinal } from '../../domain/words'
import { IconButton } from '../components/Icon'
import { WordButton } from '../components/WordButton'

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
 * Write, on a phone (DESIGN.md, The library): a raised word at the bottom right, in the page button's
 * place. Tapped, it opens into a bar: Book, Journal, Essay, then close.
 */
export function NewPiece({ today, onNew }: { today: string; onNew(kind: Kind): void }): ReactElement {
  const [open, setOpen] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const write = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (open) bar.current?.querySelector('button')?.focus()
  }, [open])
  const close = () => {
    setOpen(false)
    requestAnimationFrame(() => write.current?.focus())
  }
  return (
    <div className="foot library-foot">
      {open ? (
        <div ref={bar} className="bar surface new-piece-bar" role="toolbar" aria-label="Write" onKeyDown={(e) => e.key === 'Escape' && close()}>
          {KINDS.map(({ kind, word }) => (
            <button key={kind} type="button" className="menu-item" onClick={() => onNew(kind)}>
              <KindMark kind={kind} today={today} />
              {word}
            </button>
          ))}
          <span className="bar-separator" />
          <IconButton icon="close" label="Close" onClick={close} />
        </div>
      ) : (
        <button ref={write} type="button" className="write surface" onClick={() => setOpen(true)}>
          Write
        </button>
      )}
    </div>
  )
}

/**
 * Write, on desktop: a word button in the head. Pressed, it keeps the pressed tint
 * and drops a small menu under itself: Book, Journal, Essay. Escape or a click elsewhere closes it.
 */
export function WriteMenu({ today, onNew }: { today: string; onNew(kind: Kind): void }): ReactElement {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const away = (e: Event): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      setOpen(false)
      box.current?.querySelector<HTMLElement>('.word-button')?.focus()
    }
    document.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <div ref={box} className="write-menu-anchor">
      <WordButton word="Write" expanded={open} onClick={() => setOpen((o) => !o)} />
      {open && (
        <div className="write-menu surface" role="menu" aria-label="Write">
          {KINDS.map(({ kind, word }) => (
            <button key={kind} type="button" role="menuitem" className="menu-item" onClick={() => onNew(kind)}>
              <KindMark kind={kind} today={today} />
              {word}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

import { type ReactElement, type ReactNode, useLayoutEffect, useRef } from 'react'
import { showCurrent } from './showCurrent'
import { useListFades } from './useListFades'

export const RAIL_ID = 'contents-rail'

interface Props {
  /** What it holds, for a screen reader. */
  label: string
  open: boolean
  /** Escape, from inside it. */
  onLeave(): void
  /** Its list (`.contents-list`), and what stands above or under it. */
  children: ReactNode
}

/**
 * The rail on desktop: words beside a page that stays where it is, open or folded (DESIGN.md, Layout). A book's Contents,
 * a journal's Days and Settings' areas stand in it. Folded, it stays out of the way of the keyboard and of a screen reader.
 */
export function Rail({ label, open, onLeave, children }: Props): ReactElement {
  const ref = useRef<HTMLElement>(null)
  // A new page opens for each chapter or day, so a long list starts at the current one; and again on opening. Before
  // paint, so it is never seen to jump there.
  useLayoutEffect(() => {
    if (open) showCurrent(ref.current, true)
  }, [open])
  useListFades(ref)
  return (
    <nav
      ref={ref}
      id={RAIL_ID}
      className="rail contents-rail"
      aria-label={label}
      data-folded={open ? undefined : ''}
      // A press in the rail leaves the focus where it is: a chapter or a day chosen while writing keeps the caret going.
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        onLeave()
      }}
    >
      {children}
    </nav>
  )
}

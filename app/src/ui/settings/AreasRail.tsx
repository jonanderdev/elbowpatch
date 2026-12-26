import { type ReactElement, useRef } from 'react'
import { RAIL_ID } from '../page/Contents'
import { useListFades } from '../page/useListFades'

export interface AreaRow<A> {
  area: A
  title: string
}

interface Props<A> {
  areas: AreaRow<A>[]
  current: A
  open: boolean
  onOpen(area: A): void
  /** Escape, from inside it. */
  onLeave(): void
}

/** Settings' areas beside the open one, on desktop: the rail a book's chapters stand in, with the same rows (DESIGN.md, Settings). */
export function AreasRail<A extends string>({ areas, current, open, onOpen, onLeave }: Props<A>): ReactElement {
  const ref = useRef<HTMLElement>(null)
  useListFades(ref)
  return (
    <nav
      ref={ref}
      id={RAIL_ID}
      className="rail contents-rail"
      aria-label="Areas"
      data-folded={open ? undefined : ''}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        onLeave()
      }}
    >
      <ul className="contents-list">
        {areas.map(({ area, title }) => (
          <li key={area} className="contents-line">
            <button type="button" className="list-choice contents-row" aria-current={area === current ? 'true' : undefined} onClick={() => onOpen(area)}>
              <span className="list-name contents-title">{title}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}

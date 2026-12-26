import type { ReactNode } from 'react'
import { NOTHING_YET, NOTHING_YET_TODAY } from '../../domain/captions'

/** A caption whose "nothing yet today" is "nothing yet" on a short phone, where the styles leave "today" out (DESIGN.md, The library). */
export function shorter(caption: string): ReactNode {
  if (!caption.endsWith(NOTHING_YET_TODAY)) return caption
  const rest = NOTHING_YET_TODAY.slice(NOTHING_YET.length)
  return (
    <>
      {caption.slice(0, -rest.length)}
      <span className="today-too">{rest}</span>
    </>
  )
}

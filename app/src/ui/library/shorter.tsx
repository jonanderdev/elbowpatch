import type { ReactNode } from 'react'

const NOTHING_YET = 'nothing yet'

/** A caption whose "nothing yet today" is "nothing yet" on a short phone, where the styles leave "today" out (DESIGN.md, The library). */
export function shorter(caption: string): ReactNode {
  if (!caption.endsWith(`${NOTHING_YET} today`)) return caption
  return (
    <>
      {caption.slice(0, -' today'.length)}
      <span className="today-too"> today</span>
    </>
  )
}

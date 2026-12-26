import { useCallback, useRef, useState } from 'react'
import { update, useSettings } from '../stores/settings'

/** The rail's width (DESIGN.md, Layout). */
export const RAIL_WIDTH = 336

/** The last layout's answer: each chapter opens a new page, which must not start from a guess and slide. */
let roomLastSeen: boolean | undefined

export interface Rail {
  open: boolean
  toggle(): void
  /** Lets go of a rail opened over the text, and says whether there was one. A rail beside the text stays. */
  letGo(): boolean
  /** The text column was laid out, this far from the window's left edge. */
  laidOut(side: number): void
}

/**
 * Whether the rail is open. Open or folded is remembered on this device. Where the window has room for
 * it, it stands beside the text, which is centred on the window either way. Where it has none it starts
 * folded, and opens over the text for this page alone. `known`: whether there is room, for a column whose
 * width never changes; a page's is asked for as it is laid out.
 */
export function useRail(known?: boolean): Rail {
  const { railFolded } = useSettings()
  const [seen, setRoom] = useState(() => roomLastSeen ?? window.innerWidth >= 1280)
  const room = known ?? seen
  const [over, setOver] = useState(false)
  // Read by a key as it comes, which can be before the next render.
  const overText = useRef(false)
  overText.current = over && !room
  const toggle = useCallback(() => {
    if (room) update({ railFolded: !railFolded })
    else setOver((o) => !o)
  }, [room, railFolded])
  const letGo = useCallback(() => {
    const was = overText.current
    overText.current = false
    setOver(false)
    return was
  }, [])
  const laidOut = useCallback((side: number) => {
    roomLastSeen = side >= RAIL_WIDTH
    setRoom(roomLastSeen)
  }, [])
  return { open: room ? !railFolded : over, toggle, letGo, laidOut }
}

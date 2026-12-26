import { type ReactElement, type ReactNode, useLayoutEffect, useRef } from 'react'

/** Left clear between the line and the head's words, as between two of the words. */
const CLEAR = 24

/**
 * Where the library's one line stands: left of Write, as plain words (DESIGN.md, The library). Over a phone's longer
 * list it takes a flat surface. In a desktop's head with no room for it, it stands under Write on that same surface,
 * so it never covers the words.
 */
export function LineBeside({ phone, over, children }: { phone: boolean; over: boolean; children: ReactNode }): ReactElement {
  const box = useRef<HTMLDivElement>(null)
  // After every render, for the line's words may be others; written to the DOM, since only measuring in place can tell.
  useLayoutEffect(() => {
    const line = box.current
    if (!line || phone) return
    const place = (): void => {
      line.removeAttribute('data-under')
      const head = line.closest('.library-top')
      const before = head?.querySelector('.library-words') ?? head?.querySelector('.library-mark')
      if (before && line.getBoundingClientRect().left < before.getBoundingClientRect().right + CLEAR) line.setAttribute('data-under', '')
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  })
  return (
    <div ref={box} className="line-beside" data-over={(phone && over) || undefined}>
      {children}
    </div>
  )
}

import { type ReactElement, useLayoutEffect, useRef } from 'react'

/**
 * The field that renames a piece where its title stands. Enter or leaving it gives the new title, Escape none; a
 * title left as it was is none too.
 */
export function RenameField({ title, className, onDone }: { title: string; className: string; onDone(title: string | null): void }): ReactElement {
  const input = useRef<HTMLInputElement>(null)
  // Enter commits, then the field leaves and blurs: only the first counts.
  const done = useRef(false)
  useLayoutEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const finish = (keep: boolean): void => {
    if (!input.current || done.current) return
    done.current = true
    const next = input.current.value.trim()
    onDone(keep && next !== title.trim() ? next : null)
  }
  return (
    <input
      ref={input}
      className={`${className} rename`}
      defaultValue={title}
      aria-label="Title"
      onKeyDown={(e) => {
        // Enter in the middle of a composition ends that, not the name.
        if (e.key !== 'Escape' && (e.key !== 'Enter' || e.isComposing)) return
        // The focus goes to the piece at once, and the same press must not open it.
        e.preventDefault()
        finish(e.key === 'Enter')
      }}
      onBlur={() => finish(true)}
    />
  )
}

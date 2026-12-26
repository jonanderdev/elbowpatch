import { type ReactElement, useLayoutEffect, useRef } from 'react'

/**
 * The field that renames a piece where its title stands. Enter or leaving it gives the new title, Escape none; a
 * title left as it was is none too. Leaving is also Back, a reload, closing the tab or the app going to the
 * background: then the name is given in the same breath, for nothing later may run.
 */
export function RenameField({ title, className, onDone }: { title: string; className: string; onDone(title: string | null): void }): ReactElement {
  const input = useRef<HTMLInputElement>(null)
  // Enter commits, then the field leaves and blurs: only the first counts.
  const done = useRef(false)
  const finish = (field: HTMLInputElement, keep: boolean): void => {
    if (done.current) return
    done.current = true
    const next = field.value.trim()
    onDone(keep && next !== title.trim() ? next : null)
  }
  // As it is now, for what stays while the field does.
  const leave = useRef(finish)
  leave.current = finish
  useLayoutEffect(() => {
    const field = input.current
    if (!field) return
    field.focus()
    field.select()
    const left = (): void => leave.current(field, true)
    const hidden = (): void => {
      if (document.visibilityState === 'hidden') left()
    }
    window.addEventListener('pagehide', left)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', left)
      document.removeEventListener('visibilitychange', hidden)
      // Taken away with the library, by Back: no blur comes that could be heard.
      left()
    }
  }, [])
  return (
    <input
      ref={input}
      className={`${className} rename`}
      defaultValue={title}
      aria-label="Title"
      onKeyDown={(e) => {
        // In the middle of a composition either key ends that, not the name. Safari says the composition is over before
        // the key that ended it: only its code, 229, still tells.
        if (e.isComposing || e.keyCode === 229 || (e.key !== 'Escape' && e.key !== 'Enter')) return
        // The focus goes to the piece at once, and the same press must not open it.
        e.preventDefault()
        finish(e.currentTarget, e.key === 'Enter')
      }}
      onBlur={(e) => finish(e.currentTarget, true)}
    />
  )
}

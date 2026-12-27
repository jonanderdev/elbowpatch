import { type ReactElement, type ReactNode, useLayoutEffect, useRef } from 'react'
import type { Kind } from '../../domain/model'

// What the Settings areas share.

export const KIND_WORD: Record<Kind, string> = { book: 'Book', journal: 'Journal', essay: 'Essay' }

/** A short answer under a small italic heading. */
export function Answer({ heading, children }: { heading: string; children: ReactNode }): ReactElement {
  return (
    <section className="answer">
      <h2>{heading}</h2>
      {children}
    </section>
  )
}

/** One row like a place in Backup & sync: a name, its word at the right, a status line. */
export function Row(props: {
  name: string
  action: string
  status: string
  onAction(): void
  busy?: boolean
  announce?: boolean
  /** The status says what is being done: it takes no less room than what it stands in for, so nothing below moves. */
  working?: boolean
}): ReactElement {
  const line = useRef<HTMLParagraphElement>(null)
  const resting = useRef(0)
  useLayoutEffect(() => {
    if (!props.working) resting.current = line.current?.getBoundingClientRect().height ?? 0
  })
  return (
    <div className="area-row">
      <div className="area-top">
        <span className="area-name">{props.name}</span>
        <button type="button" className="area-action" aria-label={`${props.action} ${props.name}`} onClick={props.onAction} disabled={props.busy}>
          {props.action}
        </button>
      </div>
      {/* Only a result is announced, not what is already there. */}
      <p ref={line} className="area-status" role={props.announce ? 'status' : undefined} style={props.working ? { minHeight: resting.current } : undefined}>
        {props.status}
      </p>
    </div>
  )
}

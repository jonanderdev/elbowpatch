import type { ReactElement } from 'react'
import type { Kind } from '../../domain/model'
import { KINDS } from './NewPiece'

/** What the library shows: every piece, or one kind alone. */
export type View = 'all' | Kind

const WORDS: { view: View; word: string }[] = [{ view: 'all', word: 'All' }, ...KINDS.map(({ kind, group }) => ({ view: kind, word: group }))]

/** The library's words, in its head: All, Books, Journal, Essays (DESIGN.md, The library). */
export function Words({ view, onView }: { view: View; onView(view: View): void }): ReactElement {
  return (
    <nav className="library-words" aria-label="Library">
      {WORDS.map((w) => (
        <button
          key={w.view}
          type="button"
          className="list-choice library-word"
          aria-current={view === w.view ? 'true' : undefined}
          onClick={() => onView(w.view)}
        >
          <span className="list-name">{w.word}</span>
        </button>
      ))}
    </nav>
  )
}

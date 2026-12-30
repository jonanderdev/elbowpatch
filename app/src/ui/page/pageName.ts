// The piece's name on one page: an essay's title, or the name on a book's or a journal's title page. It goes by the
// rule of 0020 as `savePage` asks it: a name replaces only one it was written from. So a page has to know which those
// are, and that is all this keeps: what it read or last found stored, and its own names that may be stored since.

import type { PageName } from '../../domain/savePage'

export interface NameTry {
  /** What the save has to say of the name, asked as it lands: nothing if none was typed here, or once a newer one was given. */
  asked(): PageName | undefined
  /** A name was given elsewhere since the save began. */
  overtaken(): boolean
  /**
   * The save is done, and this name is stored. True when it is another than the one typed here, which then waits:
   * written from this one now, it goes with the next save. Never on a page that no longer writes: that one takes
   * nothing from what it finds, or a save still behind this one would go over it.
   */
  found(stored: string, writes: boolean): boolean
}

export interface PageNames {
  /** What this page's name was written from. */
  from(): string[]
  /** Whether what the page holds may not be what is stored. */
  changed(holds: string): boolean
  /** One is typed here. It may be stored from the library's waiting names, at any step of the typing (names.ts), and is new even where the page showed it already. */
  typed(title: string): void
  /** A save begins with this name. */
  trying(holds: string): NameTry
  /** A name was given elsewhere, and is the page's now: it has none of its own left, to store or to put aside, until one is typed. */
  given(title: string): void
}

export function pageName(opened: string): PageNames {
  /** What this page takes to be stored. */
  let read = opened
  /** What may be stored instead, for a name typed here goes over it: each this page tried to store, each typed since, and what it read before one was given. */
  let maybe: { title: string; at: number }[] = []
  let count = 0
  /** How many of those there were as a name was last given: they are no longer this page's own. */
  let countGiven = 0
  let given = 0

  const add = (title: string): void => {
    const last = maybe.at(-1)
    if (last?.title !== title || last.at <= countGiven) maybe = [...maybe, { title, at: ++count }]
  }
  const from = (): string[] => [read, ...maybe.map((m) => m.title)]
  const changed = (holds: string): boolean => holds !== read || maybe.some((m) => m.at > countGiven && m.title !== holds)

  return {
    from,
    changed,
    typed: add,
    trying(holds) {
      const name: PageName | undefined = changed(holds) ? { holds, from: from() } : undefined
      const givenThen = given
      // The newest of them, though typed before: an earlier save heard of late then takes nothing of this one along.
      if (name) maybe = [...maybe.filter((m) => m.title !== holds), { title: holds, at: ++count }]
      const countThen = count
      return {
        asked: () => (given === givenThen ? name : undefined),
        overtaken: () => given !== givenThen,
        found(stored, writes) {
          if (given !== givenThen) return false
          // Nobody typed here, or the page writes no more: it goes on from what it read, and never goes over the name it found.
          if (stored !== holds && !(name && writes)) return false
          maybe = maybe.filter((m) => m.at > countThen)
          read = stored
          return stored !== holds
        },
      }
    },
    given(title) {
      add(read)
      countGiven = count
      read = title
      given++
    },
  }
}

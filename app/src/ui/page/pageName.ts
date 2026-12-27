// The piece's name on one page: an essay's title, or the name on a book's or a journal's title page. It goes by the
// rule of 0020 as `savePage` asks it: a name replaces only one it was written from. So a page has to know which those
// are, and that is all this keeps: what it read or last found stored, and its own names that may be stored since.

import type { PageName } from '../../domain/savePage'

export interface NameTry {
  /** What the save has to say of the name, asked as it lands: nothing once a newer one was given. */
  asked(): PageName | undefined
  /**
   * The save is done, and this name is stored. True when it is another than the one typed here, which then waits:
   * written from this one now, it goes with the next save. Never on a page that no longer writes: that one takes
   * nothing from what it finds, or a save still behind this one would go over it.
   */
  found(stored: string, writes: boolean): boolean
}

export interface GivenName {
  /** This page's own names that may have been stored over it. */
  over: string[]
  /** No newer one was given since. */
  still(): boolean
}

export interface PageNames {
  /** What this page's name was written from. */
  from(): string[]
  /** Whether what the page holds may not be what is stored. */
  changed(holds: string): boolean
  /** One typed here waits with the library's names too, and may be stored from there at any step of the typing. */
  waits(title: string): void
  /** A save begins with this name. */
  trying(holds: string): NameTry
  /** A name was given elsewhere, and is the page's now: it has none of its own left, to store or to put aside, until one is typed. */
  given(title: string): GivenName
}

export function pageName(opened: string): PageNames {
  /** What this page takes to be stored. */
  let read = opened
  /** It was this page that stored the name it takes to be stored. */
  let own = false
  /** Names of this page that may be stored: each it tried to store, and each typed that waits with the library's (names.ts). */
  let mine: { title: string; at: number }[] = []
  /** Those from before a name was given: they may still have been stored over it. */
  let before: string[] = []
  let count = 0
  let given = 0

  const add = (title: string): void => {
    if (mine.at(-1)?.title !== title) mine = [...mine, { title, at: ++count }]
  }
  const from = (): string[] => [read, ...mine.map((m) => m.title)]

  return {
    from,
    changed: (holds: string): boolean => holds !== read || mine.some((m) => m.title !== holds),
    waits: add,
    trying(holds) {
      const written = from()
      const givenThen = given
      if (holds !== read) add(holds)
      const countThen = count
      return {
        asked: () => (given === givenThen ? { holds, from: written } : undefined),
        found(stored, writes) {
          if (given !== givenThen) return false
          mine = mine.filter((m) => m.at > countThen)
          const typed = holds !== written[0]
          // Nobody typed here, or the page writes no more: it goes on from what it read, and never goes over the name it found.
          if (stored !== holds && !(typed && writes)) return false
          own = stored === holds && (typed || own)
          read = stored
          return stored !== holds
        },
      }
    },
    given(title) {
      if (own) add(read)
      own = false
      read = title
      before = [...before, ...mine.map((m) => m.title)]
      mine = []
      const now = ++given
      return { over: before, still: () => given === now }
    },
  }
}

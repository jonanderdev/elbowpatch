// The product's words are the code's words (docs/decisions/0009).

export type Kind = 'journal' | 'essay' | 'book'

/** The two pages a piece is laid out on: a phone's and a larger screen's (DESIGN.md, Layout). */
export type Screen = 'phone' | 'desktop'

export interface OutlineSection {
  sectionId: string
  title: string
}

/** The piece record: what the library lists, plus the outline being written. */
export interface Piece {
  id: string
  kind: Kind
  lang: string
  createdAt: number
  updatedAt: number
  /** The current title and sections, saved as you type; a moment turns a change into an outline version. */
  title: string
  /** A book's subtitle, on its title page under the title. */
  subtitle?: string
  sections: OutlineSection[]
  /** The outline version the current title and sections were last kept as. */
  outlineId: string | null
  putAwayAt?: number
  place?: Place
  /** Each section's word count as last written, so the library never counts the text. */
  words?: Record<string, number>
  /** Each section's page count as last laid out, on each screen's page, so the library never lays the text out. */
  pages?: Partial<Record<Screen, Record<string, number>>>
  /** Imported beside a different piece with the same id: which export copy it was (archive). */
  copyOf?: string
  /**
   * A book's chapters that are not in it now, and how each left: what history alone cannot tell (0008). A chapter
   * that left before this was kept has none, and how it left is not known. Gone once the chapter is back.
   */
  left?: Record<string, Left>
}

/** How a chapter left its book: the writer removed it, joined it to the one before with Backspace, or undid the split that made it. */
export type Leaving = 'removed' | 'joined' | 'unsplit'

export interface Left {
  how: Leaving
  /** The stamp of the book's last moment before it left: a tick at that very time is the book as it stood then. */
  at: number
}

/** Where the writer was: a paragraph, an offset and a few words, so it survives edits made elsewhere. */
/** A page's title fields: a section's title, and on a title page its name and subtitle. */
export type TitleField = 'title' | 'bookTitle' | 'subtitle'

export interface Place {
  sectionId: string
  paragraph: number
  offset: number
  /** The paragraph's opening words: finds the place again after edits. */
  snippet: string
  /** The page in its section, from 1, for orientation only. Not known after a rejoin or a change to the text settings. */
  page?: number
  /** Whose page that is: pages break differently on each. Without it, only page 1 is known, a section's opening page on both. */
  screen?: Screen
  /** True when the caret was there; otherwise it is the first line on screen. */
  caret: boolean
  /** The title field the caret was in, for a caret not in the text; the position above is then the first line on screen. */
  field?: TitleField
  at: number
}

/** One section's full Markdown at a moment. Immutable once written (0001). */
export interface Version {
  id: string
  pieceId: string
  sectionId: string
  parentId: string | null
  /** The parent's seq plus one. Order comes from the parent, never the clock, and survives thinning. */
  seq: number
  createdAt: number
  content: string
  kept?: boolean
  /** The text a "bring back" replaced, written as its own moment before it: never thinned, nor the outline in force then (0005). */
  beforeBringBack?: boolean
}

/** The piece's structure at a moment: its title and its sections' titles. Immutable. */
export interface Outline {
  id: string
  pieceId: string
  parentId: string | null
  seq: number
  createdAt: number
  title: string
  subtitle?: string
  sections: OutlineSection[]
}

/** The one mutable copy of a section's text, saved about a second after typing stops. */
export interface Working {
  sectionId: string
  pieceId: string
  content: string
  baseVersionId: string | null
  updatedAt: number
}

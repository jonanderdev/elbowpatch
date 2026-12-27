import type { Piece } from './model'
import type { OpenSection } from './pieces'
import { dayTitle, oneLine } from './words'

/**
 * One piece as one `.md` file, with no history (docs/decisions/0007): an
 * essay under its title; a book or journal opens with its title as the `# `
 * heading and its subtitle as an italic line, then a `## ` heading per chapter
 * or day, a day's heading carrying the year. Import reads this back (archive).
 */
export function pieceAsMarkdown(piece: Piece, sections: OpenSection[]): { name: string; text: string } {
  const title = piece.title.trim() || 'Untitled'
  const parts =
    piece.kind === 'essay'
      ? [`# ${title}`, sections[0]?.content ?? '']
      : [
          `# ${title}`,
          subtitleLine(piece.subtitle),
          ...sections.flatMap((s) => [`## ${piece.kind === 'journal' ? dayTitle(s.title, true) : s.title.trim() || 'Untitled'}`, s.content]),
        ]
  return {
    name: fileName(piece.title, 'md'),
    text: `${parts.filter((p) => p !== '').join('\n\n')}\n`,
  }
}

/** The PDF's code or one of its font files could not be fetched. Offline, the writer is told so; any other failure is not this. */
export class PdfLoadError extends Error {}

/** The name a piece's file has: its title without what a file name cannot hold, and the extension. */
export function fileName(title: string, extension: 'md' | 'pdf'): string {
  return `${inFileName(title) || 'Untitled'}.${extension}`
}

/** The name of a file that holds one chapter or day of a piece that has others: "The harbour in winter, The ferry.md". */
export function oneSectionName(piece: Piece, title: string): string {
  const part = inFileName(piece.kind === 'journal' ? dayTitle(title, true) : title) || (piece.kind === 'journal' ? 'one day' : 'one chapter')
  return `${inFileName(piece.title) || 'Untitled'}, ${part}.md`
}

/** A title without what a file name cannot hold. */
const inFileName = (title: string): string => title.replace(/[\\/:*?"<>|]/g, '').trim()

/** The subtitle as one italic line, with what would end it early escaped; nothing when there is none. */
function subtitleLine(subtitle: string | undefined): string {
  const text = oneLine(subtitle)
  return text === '' ? '' : `*${text.replace(/[\\*_]/g, '\\$&')}*`
}

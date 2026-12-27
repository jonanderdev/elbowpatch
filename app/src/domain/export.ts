import type { Piece } from './model'
import type { OpenSection } from './pieces'
import { dayTitle, oneLine } from './words'

/**
 * One piece as one `.md` file, with no history (docs/decisions/0007): an
 * essay under its title; a book or journal opens with its title as the `# `
 * heading and its subtitle as an italic line, then a `## ` heading per chapter
 * or day, a day's heading carrying the year. Import reads this back (archive).
 * `whole`: these sections are all it has, or the file's name says otherwise.
 */
export function pieceAsMarkdown(piece: Piece, sections: OpenSection[], whole: boolean): { name: string; text: string } {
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
    name: fileName(piece, sections, 'md', whole),
    text: `${parts.filter((p) => p !== '').join('\n\n')}\n`,
  }
}

/** The PDF's code or one of its font files could not be fetched. Offline, the writer is told so; any other failure is not this. */
export class PdfLoadError extends Error {}

/**
 * The name of a file made from a piece: its title. When a book's or a journal's file may not hold all of it (`whole`
 * is false), also what it holds: its one chapter or day ("The harbour in winter, The ferry.md"), or "some chapters"
 * (DESIGN.md, When a save fails).
 */
export function fileName(piece: Piece, sections: OpenSection[], extension: 'md' | 'pdf', whole: boolean): string {
  const name = inFileName(piece.title) || 'Untitled'
  const [only, ...more] = sections
  if (whole || !only || piece.kind === 'essay') return `${name}.${extension}`
  const journal = piece.kind === 'journal'
  if (more.length > 0) return `${name}, ${journal ? 'some days' : 'some chapters'}.${extension}`
  return `${name}, ${inFileName(journal ? dayTitle(only.title, true) : only.title) || 'one chapter'}.${extension}`
}

/** A title without what a file name cannot hold. */
const inFileName = (title: string): string => title.replace(/[\\/:*?"<>|]/g, '').trim()

/** A name no other has, ignoring case: "Notes" and "notes" are one file, or one folder, on most disks. */
export function unique(name: string, used: Set<string>): string {
  let candidate = name
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${name} (${n})`
  used.add(candidate.toLowerCase())
  return candidate
}

/** The subtitle as one italic line, with what would end it early escaped; nothing when there is none. */
function subtitleLine(subtitle: string | undefined): string {
  const text = oneLine(subtitle)
  return text === '' ? '' : `*${text.replace(/[\\*_]/g, '\\$&')}*`
}

/** The four greys of a closed book's or journal's cover (DESIGN.md, Colour). */
export type CoverGrey = 'pale' | 'mid' | 'dark' | 'ink'

const GREYS: readonly CoverGrey[] = ['pale', 'mid', 'dark', 'ink']

/**
 * A cover's grey, from the piece's id alone: nothing is stored, and it is the same on every device and
 * after a rename or an export (docs/decisions/0015). FNV-1a, its high bits folded in so two near ids part.
 */
export function coverGrey(id: string): CoverGrey {
  let hash = 0x811c9dc5
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193)
  hash ^= hash >>> 16
  return GREYS[hash & 3]!
}

import { type Deps, storedSection } from '../../domain/pieces'
import type { WriterLock } from '../../domain/ports'
import { type PageSaved, savePage } from '../../domain/savePage'
import { toSay } from '../stores/toSay'
import { type Unsaved, unsaved } from '../stores/unsaved'
import { settledWithin } from './settled'

/** Where the app stands to settle words put aside. */
export interface SettleSeams {
  deps: Deps
  lock: WriterLock
  /** Whether this window holds the piece right now: its lock is then not asked for again. */
  holds?(pieceId: string): boolean
  /** An entry went, its words stored or kept. */
  settled?(u: Unsaved): void
}

/** How long one entry may take before the next is tried. A save that lands later still settles it. */
const WAIT = 5000

/** Entries being settled now, by where they wait: a stuck one is not asked again on top of itself. */
const under = new Set<string>()

/**
 * Settles words put aside (0020): each entry goes through `savePage`, as a page's save does, so its words become the
 * text if they were written from what is stored, and a kept moment otherwise. Then the entry goes. At launch, when a
 * section opens, and again while any wait, the newest first: dates decide that order and nothing else.
 *
 * Left alone: an entry of a page still open, in this window or another, which settles it by saving; one whose
 * piece another window holds; one that went, or was written again, since it was read here; and an odd one, whose
 * draft could not be stored safely (unsaved.ts), which stays for *Save a copy*. A closed page's last save and this do the same by the rule, in either order, and
 * neither keeps the words twice.
 *
 * Refused by storage, an entry stays and the library says so. Never throws. `only`: the entries of these sections.
 */
export async function settleAside(seams: SettleSeams, only?: string[]): Promise<void> {
  const waiting = unsaved.all().filter((u) => !only || only.includes(u.sectionId))
  if (waiting.length === 0) return
  const openElsewhere = await unsaved.openElsewhere()
  for (const u of waiting) {
    // Read a while ago by now: one that went since, or holds other words, is not this copy's to settle.
    if (u.odd || !unsaved.still(u) || unsaved.ofOpenPage(u) || (u.page && openElsewhere.has(u.page)) || under.has(u.key)) continue
    under.add(u.key)
    const settling = settle(seams, u).finally(() => under.delete(u.key))
    await settledWithin(settling, WAIT)
  }
}

async function settle({ deps, lock, holds, settled }: SettleSeams, u: Unsaved): Promise<void> {
  // One writer at a time (0010): while another window holds the piece, its words are that window's to settle.
  const held = holds?.(u.pieceId) ? undefined : await lock.hold(u.pieceId, async () => {}).catch(() => null)
  if (held === null) return
  try {
    const saved = await store(deps, u)
    const went = (saved.stored || saved.kept) && unsaved.settled(u)
    // An entry its page's last save settled first is said by that save.
    if (saved.back || went) toSay.add(u.pieceId, u.sectionId, saved)
    if (went) settled?.(u)
  } catch {
    unsaved.failed(u)
  } finally {
    held?.release()
  }
}

function store(deps: Deps, u: Unsaved): Promise<PageSaved> {
  const book = u.piece.kind === 'book'
  const name = u.piece.kind === 'essay' ? u.title : u.bookTitle
  // Asked inside the transaction: an entry its page settled or wrote again while this waited writes nothing.
  const save = { draft: u.piece, sectionId: u.sectionId, ...(name == null ? {} : { name }), replaced: () => !unsaved.still(u) }
  if (u.from) return savePage(deps, { ...save, holds: { words: u.markdown, ...u.titles }, from: u.from, open: () => false })
  return storeFromBefore(deps, u, {
    ...save,
    holds: { words: u.markdown, ...(book && u.title !== null ? { title: u.title } : {}), ...(u.subtitle == null ? {} : { subtitle: u.subtitle }) },
  })
}

/**
 * An entry from the version before does not say what it was written from. The newer of the two stays the text, by
 * date, as that version had it, and now the other is kept as a moment.
 */
async function storeFromBefore(
  deps: Deps,
  u: Unsaved,
  save: Pick<Parameters<typeof savePage>[1], 'draft' | 'sectionId' | 'holds' | 'name' | 'replaced'>,
): Promise<PageSaved> {
  const { working } = await storedSection(deps, u.pieceId, u.sectionId)
  const newer = !working || working.updatedAt < u.at
  return savePage(deps, { ...save, from: [], open: () => newer })
}

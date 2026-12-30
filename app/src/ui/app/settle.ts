import { type Deps, sectionIn, storedPiece, storedSection } from '../../domain/pieces'
import type { WriterLock } from '../../domain/ports'
import { type PageSave, type PageSaved, savePage } from '../../domain/savePage'
import { toSay } from '../stores/toSay'
import { nameIn, saveOf, type Unsaved, unsaved } from '../stores/unsaved'
import { inTime } from './settled'

/** Where the app stands to settle words put aside. */
export interface SettleSeams {
  deps: Deps
  lock: WriterLock
  /** Whether this window holds the piece right now: its lock is then not asked for again. */
  holds?(pieceId: string): boolean
  /** An entry went, its words stored or kept. */
  settled?(u: Unsaved): void
}

/** Entries being settled now, by where they wait: a stuck one is not asked again on top of itself. */
const under = new Set<string>()

/**
 * Settles words put aside (0020): each entry goes through `savePage`, as a page's save does, so its words become the
 * text if they were written from what is stored, and a kept moment otherwise. Then the entry goes. At launch, when a
 * section opens, and again while any wait, the newest first: dates decide that order and nothing else.
 *
 * Left alone: an entry of a page still open, in this window or another, which settles it by saving unless it has let go; one whose
 * piece another window holds; one that went, or was written again, since it was read here; and an odd one, whose
 * draft could not be stored safely (unsaved.ts), which stays for *Save a copy*. A closed page's last save and this do the same by the rule, in either order, and
 * neither keeps the words twice.
 *
 * Refused by storage, an entry stays and the library says so; so too when its save is stuck, and the next is then
 * tried. A save that lands later still settles it. Never throws. `only`: the entries of these sections.
 */
export async function settleAside(seams: SettleSeams, only?: string[]): Promise<void> {
  const waiting = unsaved.all().filter((u) => !only || only.includes(u.sectionId))
  if (waiting.length === 0) return
  const openElsewhere = await unsaved.openElsewhere()
  // Before anything of this round is settled: settling moves a piece's date, and must not pass for a later save.
  const overtaken = await overtakenAmong(seams.deps, unsaved.all()).catch(() => undefined)
  for (const u of waiting) {
    // Read a while ago by now: one that went since, or holds other words, is not this copy's to settle.
    if (u.odd || !unsaved.still(u) || unsaved.ofOpenPage(u) || (u.page && openElsewhere.has(u.page)) || under.has(u.key)) continue
    // One of the version before, when storage could not say what was stored since: it waits for the next round.
    if (!u.from && !overtaken) continue
    under.add(u.key)
    const settling = settle(seams, u, overtaken?.get(u.key)).finally(() => under.delete(u.key))
    if (!(await inTime(settling))) unsaved.failed(u)
  }
}

/** What a later save overtook of an entry the version before left: its name, its chapter's title, its subtitle. */
interface Overtaken {
  name: boolean
  title: boolean
  subtitle: boolean
}

/**
 * For each entry of the version before, what was overtaken (below): by a save stored for its piece after it, going by
 * the piece's date as it stands now, before this round; and its name or its subtitle also by a newer one that waits
 * for the same piece, so the newer is the piece's whichever is settled first.
 */
async function overtakenAmong(deps: Deps, all: Unsaved[]): Promise<Map<string, Overtaken>> {
  const found = new Map<string, Overtaken>()
  const dates = new Map<string, number | undefined>()
  for (const u of all) {
    if (u.odd || u.from) continue
    if (!dates.has(u.pieceId)) dates.set(u.pieceId, (await storedPiece(deps, u.pieceId))?.updatedAt)
    const date = dates.get(u.pieceId)
    const since = date !== undefined && date > u.at
    const newer = all.filter((o) => !o.odd && o.pieceId === u.pieceId && o.at > u.at)
    found.set(u.key, { title: since, name: since || newer.some((o) => nameIn(o) !== undefined), subtitle: since || newer.some((o) => o.subtitle != null) })
  }
  return found
}

async function settle({ deps, lock, holds, settled }: SettleSeams, u: Unsaved, overtaken?: Overtaken): Promise<void> {
  // One writer at a time (0010): while another window holds the piece, its words are that window's to settle.
  const held = holds?.(u.pieceId) ? undefined : await lock.hold(u.pieceId, async () => {}).catch(() => null)
  if (held === null) return
  try {
    const saved = await store(deps, u, overtaken)
    const went = (saved.stored || saved.kept !== undefined) && unsaved.settled(u)
    toSay.add(u.pieceId, u.sectionId, saved, went)
    if (went) settled?.(u)
  } catch {
    unsaved.failed(u)
  } finally {
    held?.release()
  }
}

function store(deps: Deps, u: Unsaved, overtaken: Overtaken = { name: false, title: false, subtitle: false }): Promise<PageSaved> {
  if (u.from) return savePage(deps, saveOf(u))
  const book = u.piece.kind === 'book'
  return storeFromBefore(deps, u, overtaken, {
    ...saveOf(u),
    holds: { words: u.markdown, ...(book && u.title !== null ? { title: u.title } : {}), ...(u.subtitle == null ? {} : { subtitle: u.subtitle }) },
  })
}

/**
 * An entry from the version before does not say what it was written from, and goes by its dates, as that version did.
 * - **Its words:** the newer of the two stays the text, by the date of the stored text, and now the other is kept as a moment.
 * - **Its name, its chapter's title and its subtitle:** only when nothing overtook them (`overtakenAmong`), as when a
 *   save was refused and the writer typed the title on. Overtaken, they are left out and what is stored stays. A
 *   chapter the piece does not list has no other title, and keeps its own.
 * - **Words kept as a moment** stand under the title and subtitle they were left with, which are not stored for it.
 */
async function storeFromBefore(
  deps: Deps,
  u: Unsaved,
  overtaken: Overtaken,
  save: Pick<PageSave, 'draft' | 'sectionId' | 'holds' | 'name' | 'replaced'>,
): Promise<PageSaved> {
  const piece = await storedPiece(deps, u.pieceId)
  const sectionId = piece ? sectionIn(piece, u.piece, u.sectionId) : u.sectionId
  const { working } = await storedSection(deps, u.pieceId, sectionId)
  const newer = !working || working.updatedAt < u.at
  const listed = piece?.sections.some((s) => s.sectionId === sectionId)
  const { words, title, subtitle } = save.holds
  const mine = {
    words,
    ...(title === undefined || (overtaken.title && listed) ? {} : { title }),
    ...(subtitle === undefined || overtaken.subtitle ? {} : { subtitle }),
  }
  return savePage(deps, {
    ...save,
    holds: newer ? mine : save.holds,
    ...(newer && !overtaken.name ? {} : { name: () => undefined }),
    from: [],
    open: () => newer,
  })
}

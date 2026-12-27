import { type Deps, recover } from '../../domain/pieces'
import type { WriterLock } from '../../domain/ports'
import { settleAside } from './settle'
import { replayNames } from './storeNames'

/** At launch (0010): text a crash left in working copies, then words put aside, then new names. */
export async function settleLastSession(deps: Deps, lock: WriterLock): Promise<void> {
  try {
    await recover(deps)
  } catch {
    // Nothing to recover is not a reason to stop; a store that cannot open shows on the first save.
  }
  await settleAside({ deps, lock })
  await replayNames(deps)
}

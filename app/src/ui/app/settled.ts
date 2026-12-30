/** How long a save may take, in ms, before it counts as refused: it is said, and tried again. It may still land (0020). */
export const STUCK = 5000

/** Whether a promise settled within `wait` ms. False means it may still land. Never rejects. */
export function settledWithin(p: Promise<unknown>, wait: number): Promise<boolean> {
  return Promise.race([
    p.then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((r) => setTimeout(() => r(false), wait)),
  ])
}

/**
 * Whether a save ended before it counts as stuck. A window that slept meanwhile, or was frozen, hears its timers before
 * the answers that came: they get a second more.
 */
export async function inTime(saving: Promise<unknown>): Promise<boolean> {
  const began = Date.now()
  if (await settledWithin(saving, STUCK)) return true
  return Date.now() - began > STUCK + 500 && settledWithin(saving, 1000)
}

/** A promise that settled, or two seconds, whichever comes first; never rejects. */
export async function settled(p: Promise<unknown>): Promise<void> {
  await settledWithin(p, 2000)
}

/** Settles once both pages have closed: a later page closing never hides an earlier one that is still writing. Never rejects. */
export async function closingAfter(earlier: Promise<unknown>, last: Promise<unknown>): Promise<void> {
  await Promise.allSettled([earlier, last])
}

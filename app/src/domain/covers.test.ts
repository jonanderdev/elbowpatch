import { describe, expect, it } from 'vitest'
import { coverGrey } from './covers'

describe('the grey of a cover', () => {
  it('is the same for the same id, on every device and after every release', () => {
    // Written down, not worked out: a change here would change the writer's covers.
    expect(coverGrey('6f1d3c1e-8f0a-4a53-9d53-0d6a5f6f2b11')).toBe('mid')
    expect(coverGrey('0b0e7f0a-2c55-4f0e-8a51-93a1b7c0d402')).toBe('ink')
  })

  it('uses all four greys, about as often', () => {
    const seen: Record<string, number> = {}
    for (let i = 0; i < 4000; i++) {
      const grey = coverGrey(`6f1d3c1e-8f0a-4a53-9d53-${String(i).padStart(12, '0')}`)
      seen[grey] = (seen[grey] ?? 0) + 1
    }
    expect(Object.keys(seen).sort()).toEqual(['dark', 'ink', 'mid', 'pale'])
    for (const n of Object.values(seen)) expect(n).toBeGreaterThan(800)
  })

  it('has a grey for any id at all', () => {
    expect(['pale', 'mid', 'dark', 'ink']).toContain(coverGrey(''))
  })
})

import { describe, expect, it } from 'vitest'
import type { PageName } from '../../domain/savePage'
import { type NameTry, pageName } from './pageName'

/** The piece's name as stored: a save lands on it as `savePage` has it, replacing only a name it was written from. */
function piece(name: string) {
  const stored = { name }
  const land = (save: NameTry): void => {
    const asked: PageName | undefined = save.asked()
    if (asked?.from.includes(stored.name)) stored.name = asked.holds
  }
  return { stored, land }
}

describe('two saves of one page under way at once', () => {
  it('in their order, the second goes over the first, whether or not the page has heard of that one', () => {
    for (const heard of [true, false]) {
      const { stored, land } = piece('First name')
      const page = pageName('First name')
      const one = page.trying('Typed')
      const two = page.trying('Typed since')
      land(one)
      if (heard) expect(one.found(stored.name, true)).toBe(false)
      land(two)
      expect(stored.name).toBe('Typed since')
      expect(two.found(stored.name, true)).toBe(false)
      expect(page.changed('Typed since')).toBe(false)
    }
  })

  it('the second typed back to the name first read: that one is stored over the first', () => {
    const { stored, land } = piece('First name')
    const page = pageName('First name')
    const one = page.trying('Typed')
    const two = page.trying('First name')
    land(one)
    land(two)
    expect(stored.name).toBe('First name')
  })

  it('one given elsewhere meanwhile: neither goes over it, and nor does the next', () => {
    const { stored, land } = piece('First name')
    const page = pageName('First name')
    const one = page.trying('Typed')
    const two = page.trying('Typed since')
    page.given('Given')
    // The library has not stored it yet as the first lands.
    land(one)
    expect(stored.name).toBe('First name')
    stored.name = 'Given'
    land(two)
    one.found(stored.name, true)
    two.found(stored.name, true)
    land(page.trying('Given'))
    expect(stored.name).toBe('Given')
  })
})

import { describe, expect, it } from 'vitest'
import { HELD_GAP, heldBackspace } from './heldBackspace'

// Holding Backspace stops at the start of a chapter, and only a new press joins it to the one before (DESIGN.md, Books
// and chapters). A keyboard with keys says which is which; a phone's does not.

function setup(touch: boolean) {
  let t = 1_000_000
  const keys = heldBackspace({ now: () => t, touch: () => touch })
  return { keys, pass: (ms: number) => (t += ms) }
}

const press = { repeat: false, isTrusted: true }
const repeat = { repeat: true, isTrusted: true }
/** The key an Android keyboard never sends, stood in for by the editor: it says nothing of being held. */
const standIn = { repeat: false, isTrusted: false }

describe('with a keyboard that has keys', () => {
  it('a press is a new one, however soon after the last, and a key held down is not', () => {
    const { keys, pass } = setup(false)
    expect(keys.key(press)).toEqual({ fresh: true, swallow: false })
    pass(40)
    expect(keys.key(press).fresh).toBe(true)
    pass(40)
    expect(keys.key(repeat)).toEqual({ fresh: false, swallow: false })
  })

  it('held on after a join, it is swallowed and deletes nothing until it is let go', () => {
    const { keys, pass } = setup(false)
    keys.key(press)
    keys.joined()
    for (let i = 0; i < 50; i++) {
      pass(40)
      expect(keys.key(repeat)).toEqual({ fresh: false, swallow: true })
      expect(keys.deletes()).toBe(false)
    }
    keys.up()
    expect(keys.deletes()).toBe(true)
    expect(keys.key(press)).toEqual({ fresh: true, swallow: false })
  })

  it('let go before the join ended, it is not held: whatever deletes next does, at once', () => {
    const { keys, pass } = setup(false)
    keys.key(press)
    pass(30)
    keys.up()
    pass(200)
    keys.joined()
    // Option+Backspace, Delete, a cut, an undo that takes words away: none of them is this key.
    expect(keys.deletes()).toBe(true)
    expect(keys.key(press)).toEqual({ fresh: true, swallow: false })
  })

  it('should the letting go go unheard, a try to delete does not restart the wait', () => {
    const { keys, pass } = setup(false)
    keys.key(press)
    keys.joined()
    pass(40)
    keys.key(repeat)
    for (let i = 0; i < 3; i++) {
      pass(400)
      keys.deletes()
    }
    expect(keys.deletes()).toBe(true)
  })

  it('a new press after a join deletes as ever, should the letting go have gone unheard', () => {
    const { keys, pass } = setup(false)
    keys.key(press)
    keys.joined()
    pass(40)
    expect(keys.key(repeat).swallow).toBe(true)
    pass(200)
    expect(keys.key(press)).toEqual({ fresh: true, swallow: false })
    expect(keys.deletes()).toBe(true)
  })
})

describe('with a phone’s keyboard', () => {
  it('a Backspace right after words were deleted is the same key still held, and one after a pause is a new press', () => {
    const { keys, pass } = setup(true)
    for (let i = 0; i < 5; i++) {
      expect(keys.deletes()).toBe(true)
      pass(50)
    }
    // At the start of the text now, and the key goes on: each one keeps it held.
    for (let i = 0; i < 40; i++) {
      expect(keys.key(press).fresh).toBe(false)
      pass(50)
    }
    pass(HELD_GAP)
    expect(keys.key(press).fresh).toBe(true)
  })

  it('a first press, with nothing deleted before it, is a new one', () => {
    expect(setup(true).keys.key(press).fresh).toBe(true)
  })

  it('held on after a join, it deletes nothing until a pause says it was let go', () => {
    const { keys, pass } = setup(true)
    keys.key(press)
    keys.joined()
    for (let i = 0; i < 40; i++) {
      pass(50)
      // However the keyboard reports it: as a key, or only as words going.
      expect(i % 2 ? keys.key(press).swallow : !keys.deletes()).toBe(true)
    }
    pass(HELD_GAP + 1)
    expect(keys.deletes()).toBe(true)
    expect(keys.key(press).swallow).toBe(false)
  })

  it('typing after a join ends the wait: what is deleted next is the writer’s', () => {
    const { keys, pass } = setup(true)
    keys.joined()
    pass(50)
    keys.typed()
    expect(keys.deletes()).toBe(true)
  })
})

it('a stand-in key goes by the pause too, whatever the screen', () => {
  const { keys, pass } = setup(false)
  expect(keys.key(standIn).fresh).toBe(true)
  pass(50)
  expect(keys.key(standIn).fresh).toBe(false)
  // Words going between two of them keep it held.
  for (let i = 0; i < 30; i++) {
    pass(50)
    keys.deletes()
  }
  pass(50)
  expect(keys.key(standIn).fresh).toBe(false)
  pass(HELD_GAP + 1)
  expect(keys.key(standIn).fresh).toBe(true)
})

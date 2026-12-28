import { expect, test } from 'vitest'

import { erase, type Items, merge, set, shown, type Write } from '../../src/vault/items'

const upTo = (end: number) => Math.floor(Math.random() * end)
const some = <T>(names: string[], make: () => T) => Object.fromEntries(names.filter(() => upTo(2)).map((name) => [name, make()]))

/** A few names and stamps only, so that any two overlap. A stamp always comes with the same value, as in life, or that was erased. */
const write = (): Write => {
  const [at, by] = [upTo(30), upTo(2) ? 'a' : 'b']
  return upTo(3) ? [at, by, `${at} ${by}`] : [at, by]
}
const vault = (): Items => some(['one', 'two'], () => some(['username', 'password', 'erased'], () => Array.from({ length: 1 + upTo(14) }, write)))

test('copies can meet in any order, and as often as they like', () => {
  const same = (one: Items, other: Items) => expect(JSON.stringify(one)).toBe(JSON.stringify(other))
  for (let round = 0; round < 3000; round += 1) {
    const [a, b, c] = [vault(), vault(), vault()].map((one) => merge(one, {})) as [Items, Items, Items]
    same(merge(a, b), merge(b, a))
    same(merge(merge(a, b), c), merge(a, merge(b, c)))
    same(merge(merge(a, b), b), merge(a, b))
  }
})

const PLACE = 'site https://clinic.example'

test('of an erased item only stamps stay, also in a file from before, and nobody brings it back', () => {
  const had = set(set({}, { one: { name: 'Clinic', [PLACE]: true } }, 'a', 10), { one: { deleted: true } }, 'b', 20)
  const gone = { one: { erased: [[20, 'b'], [10, 'a']] } }
  expect(erase(had, 'one')).toEqual(gone)
  expect(merge(erase(had, 'one'), had), 'a device that had not heard of it').toEqual(gone)
  // until 28 December 2026 the names stayed, each with its stamps
  const before: Items = { one: { name: [[10, 'a']], [PLACE]: [[10, 'a']], deleted: [[20, 'b']] } }
  expect(merge(before, {})).toEqual(gone)
  expect(merge(had, before)).toEqual(gone)
  expect(erase(gone as Items, 'one')).toEqual(gone)
})

test('what was erased comes back from a file, but not from a copy that is older than all that whoever erased it still had', () => {
  const change = (items: Items, at: number) => set(items, { one: { password: `number ${at}` } }, 'a', at)
  const numbers = Array.from({ length: 12 }, (_, at) => 1000 + at)
  const [old, all] = [numbers.slice(0, 2), numbers].map((some) => some.reduce(change, {})) as [Items, Items]
  const gone = erase(all, 'one')
  expect(merge(old, gone)).toEqual(gone)
  const back = set(gone, { one: { password: 'from a file' } }, 'b', 5)
  expect(shown(back.one!)).toEqual({ password: 'from a file' })
  expect(merge(back, all)).toEqual(back)
})

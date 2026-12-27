import { expect, test } from 'vitest'

import type { Fields } from '../../src/vault/items'
import { nested, orderFolders, suggested, toItem } from '../../src/vault/shown'

const [HERE, NEAR, BANK] = ['https://shop.example', 'https://www.shop.example', 'https://bank.example']
const place = { href: `${HERE}/sign-in`, isNear: (address: string) => address.endsWith('shop.example') }
const item = (name: string, fields: Fields, more: { used?: number, deleted?: boolean } = {}) => toItem({ id: name, deleted: false, fields: { name, ...fields }, ...more })
const at = (address: string) => ({ [`site ${address}`]: true })

test('what was used last is suggested first, then what was saved for this very page, then by name', () => {
  const items = [
    item('A', at(NEAR)), item('C', at(HERE)), item('B', at(HERE)), item('Last', at(NEAR), { used: 7 }),
    item('Card', { type: 'card' }), item('Gone', at(HERE), { used: 9, deleted: true }), item('Bank', at(BANK), { used: 9 }), item('Note', {}, { used: 9 }),
  ]
  const names = (rule: 'domain' | 'host') => suggested(items, place, rule).map(({ name }) => name)
  expect(names('domain')).toEqual(['Last', 'B', 'C', 'Card', 'A'])
  expect(names('host')).toEqual(['B', 'C', 'Card'])
})

test('a folder stands under the one that it lies in, and has its whole name where that is not there', () => {
  const folders = ['Money box', 'Money/Cards/Old', 'Zoo/Tickets', 'Money', 'Money/Cards 10', 'Money/Cards 9'].sort(orderFolders)
  expect(nested(folders).map(({ label, depth }) => '- '.repeat(depth) + label)).toEqual(['Money', '- Cards/Old', '- Cards 9', '- Cards 10', 'Money box', 'Zoo/Tickets'])
  expect(nested(folders).map(({ name }) => name)).toEqual(folders)
})

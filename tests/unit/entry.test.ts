import '../weak'

import { expect, test } from 'vitest'

import { changes, type Entry, newLineId, toEntry, toFields } from '../../src/vault/entry'
import type { Fields } from '../../src/vault/items'
import { account, computer } from '../fakes'

const BANK = 'https://bank.example'

test('sites and lines that two devices add at the same time both stay, and an edit leaves alone what it did not touch', async () => {
  const mine = account()
  const [laptop, phone] = [computer().window(), computer().window()]
  await laptop.create('correct horse battery staple')
  await laptop.set('bank', { ...toFields({ type: 'login', name: 'Bank', password: 'first', sites: [{ address: BANK }] }), unknown: ['kept'] })
  await laptop.sync(mine.fkn, null)
  await phone.unlockFrom(mine.fkn, 'correct horse battery staple')
  const open = async (device: typeof laptop) => toEntry((await device.list())[0]!.fields)

  const [form, other] = [await open(laptop), await open(phone)]
  const [pin, hotline] = [{ id: newLineId(), name: 'PIN', value: '9876', hidden: true }, { id: newLineId(), name: 'Hotline', value: '0800', hidden: false }]
  const later: Entry = { ...other, password: 'second', sites: [...other.sites, { address: 'https://login.bank.example', rule: 'exact' }], lines: [hotline] }
  await phone.set('bank', changes(other, later))
  await phone.sync(mine.fkn)
  await laptop.sync(mine.fkn)
  await laptop.set('bank', changes(form, { ...form, username: 'me', sites: [{ address: 'https://my.bank.example' }], lines: [pin] })) // the form was open all the time
  const { lines, sites, ...others } = await open(laptop)
  expect(others).toEqual({ type: 'login', name: 'Bank', username: 'me', password: 'second', unknown: ['kept'], parts: {} })
  expect(sites).toEqual([{ address: 'https://login.bank.example', rule: 'exact' }, { address: 'https://my.bank.example' }])
  expect(lines).toHaveLength(2)
  expect(lines).toEqual(expect.arrayContaining([pin, hotline]))
})

test('a rule that is taken back is gone, and so is a part of a card', () => {
  const card = toEntry(toFields({ type: 'card', parts: { number: '4242', code: '123' }, sites: [{ address: BANK, rule: 'host' }] }))
  expect(changes(card, card)).toEqual({})
  expect(changes(card, { ...card, parts: { number: '5555' }, sites: [{ address: BANK }] })).toEqual({
    'line 0 number': { name: 'Number', value: '5555', hidden: true },
    'line 0 code': null,
    [`site ${BANK}`]: true,
  })
})

test('what says nothing about itself is a login when it has anything of one', () => {
  for (const [type, fields] of [
    ['login', { username: 'me' }],
    ['login', { [`site ${BANK}`]: true }],
    ['login', { 'passkey one': {} }],
    ['login', { type: 'login', name: 'Nothing yet' }],
    ['note', { name: 'Router', password: '' }],
    ['card', { type: 'card', username: 'me' }],
  ] satisfies [string, Fields][]) expect(toEntry(fields).type).toBe(type)
})

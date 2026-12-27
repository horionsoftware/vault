// What imports made of an item until 28 December 2026. The one vault from then is in use.
import '../weak'

import { expect, test } from 'vitest'

import { toBitwarden } from '../../src/vault/bitwarden'
import { toEntry, toFields } from '../../src/vault/entry'
import type { Fields } from '../../src/vault/items'
import { computer } from '../fakes'

const line = (name: string, value: string, hidden = false) => ({ name, value, hidden })
const LOGIN: Fields = {
  name: 'Shop',
  username: 'me',
  'site https://shop.example': true,
  'site https://www.shop.example': true,
  'site https://pay.shop.example': true,
  'line 1 https://forum.example': line('Website', 'https://forum.example'),
  'line 1 https?://[a-z]+\\.shop\\.example/': line('Website', 'https?://[a-z]+\\.shop\\.example/'),
  'line 1 no address': line('Website', 'no address'),
  'line 00 Newsletter': line('Newsletter', 'false'),
  bitwarden: {
    reprompt: 1,
    passwordHistory: [{ password: 'before' }],
    login: { httpAuthenticationEnabled: true },
    rules: [
      { match: 3, uri: 'https://www.shop.example' },
      { match: 1, uri: 'pay.shop.example' },
      { match: 5, uri: 'https://forum.example' },
      { match: 4, uri: 'https?://[a-z]+\\.shop\\.example/' },
      { match: 3, uri: 'https://taken-away.example' },
    ],
    fields: [{ name: 'Newsletter', type: 2 }, { name: 'login_field', type: 3, linkedId: 100 }],
  },
}
const CARD: Fields = { name: 'Card', 'line 0 number': line('Number', '4242', true), bitwarden: { kind: 'card', type: 3 } }
const PASS: Fields = { name: 'Pass', 'line 0 surname': line('Surname', 'Person'), bitwarden: { kind: 'passport', type: 8 } }

const start = async () => {
  const one = computer().window()
  await one.create('correct horse battery staple')
  await one.add({ card: CARD, login: LOGIN, pass: PASS })
  return { one, read: async () => Object.fromEntries((await one.list()).map(({ id, fields }) => [id, toEntry(fields)])) }
}

test('an item from then shows as one from today', async () => {
  const { login, card, pass } = await (await start()).read()
  expect(login).toEqual({
    type: 'login',
    name: 'Shop',
    username: 'me',
    reprompt: true,
    sites: [
      { address: 'https://forum.example', rule: 'never' },
      { address: 'https://pay.shop.example', rule: 'host' },
      { address: 'https://shop.example' },
      { address: 'https://www.shop.example', rule: 'exact' },
      { address: 'https?://[a-z]+\\.shop\\.example/', rule: 'pattern' },
    ],
    parts: {},
    lines: [
      { id: '00 Newsletter', ...line('Newsletter', 'false'), type: 'checkbox' },
      { id: '00 login_field', ...line('login_field', 'username'), type: 'linked' },
      { id: '1 no address', ...line('Website', 'no address') },
    ],
    bitwarden: { passwordHistory: [{ password: 'before' }], login: { httpAuthenticationEnabled: true } },
  })
  expect(card).toEqual({ type: 'card', name: 'Card', sites: [], parts: { number: '4242' }, lines: [] })
  expect(pass).toEqual({ type: 'passport', name: 'Pass', sites: [], parts: { surname: 'Person' }, lines: [], bitwarden: { type: 8 } })
})

test('the next edit writes it like that, and what is taken back then stays away', async () => {
  const { one, read } = await start()
  await one.set('login', { reprompt: null, 'site https://www.shop.example': true })
  const { login } = await read()
  expect(login!.reprompt).toBeUndefined()
  expect(login!.sites).toContainEqual({ address: 'https://www.shop.example' })
  expect(login!.sites).toContainEqual({ address: 'https://pay.shop.example', rule: 'host' })
})

test('so does the same file once more, without taking a rule away', async () => {
  const { one, read } = await start()
  const before = await read()
  await one.add({ card: { ...CARD, type: 'card' }, login: toFields({ ...before.login!, type: 'login' }) })
  expect(await read()).toEqual(before)
  await one.set('login', { 'site https://www.shop.example': 'host' })
  expect((await read()).login!.sites).toContainEqual({ address: 'https://www.shop.example', rule: 'host' })
})

test('what somebody typed in place of a checkbox stays, and a linked line comes beside one of its name', async () => {
  const one = computer().window()
  await one.create('correct horse battery staple')
  const fields = [{ name: 'Newsletter', type: 2 }, { name: 'Customer', type: 3, linkedId: 101 }]
  await one.add({ shop: { 'line 00 Newsletter': line('Newsletter', 'on Fridays'), 'line 00 Customer': line('Customer', '1234'), bitwarden: { fields } } })
  expect(toEntry((await one.list())[0]!.fields).lines).toEqual([
    { id: '00 Customer', ...line('Customer', '1234') },
    { id: '00 Newsletter', ...line('Newsletter', 'on Fridays') },
    { id: '01 Customer', ...line('Customer', 'password'), type: 'linked' },
  ])
})

test('a card that somebody made a login of stays one, and nothing of it is lost on the way out', async () => {
  const { one, read } = await start()
  await one.set('card', { password: 'secret' })
  const mine = computer().window()
  await mine.create('correct horse battery staple')
  await mine.add({ card: { ...CARD, password: 'secret' } })
  expect(toEntry((await mine.list())[0]!.fields)).toMatchObject({ type: 'login', password: 'secret', parts: { number: '4242' } })
  const { items } = JSON.parse(toBitwarden(await mine.list(), []))
  expect(items).toMatchObject([{ type: 1, login: { password: 'secret' }, fields: [{ name: 'Number', value: '4242', type: 1 }] }])
  expect((await read()).card).toMatchObject({ type: 'card' })
})

import '../weak'

import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { Asked } from '../../src/extension/page/way'
import { startPasskeys } from '../../src/extension/passkeys'
import type { Fields } from '../../src/vault/items'
import { fromText, idOf, make, type Passkey, toText } from '../../src/vault/passkey'
import { toItem } from '../../src/vault/shown'

// The background's half. What a page does with it is for the browser tests

const text = (word: string) => toText(new TextEncoder().encode(word))
const user = (id: string, name: string) => ({ id: text(id), name, displayName: name })
const create = (more: Partial<PublicKeyCredentialCreationOptionsJSON> = {}): Asked =>
  ({ create: { challenge: text('new'), rp: { name: 'Shop' }, user: user('7', 'ada'), pubKeyCredParams: [{ type: 'public-key', alg: -7 }], ...more } })
const get = (more: Partial<PublicKeyCredentialRequestOptionsJSON> = {}, isQuiet = false): Asked => ({ get: { challenge: text('in'), ...more }, isQuiet })
const named = (...all: Passkey[]) => ({ allowCredentials: all.map((passkey) => ({ type: 'public-key' as const, id: idOf(passkey) })) })

const ORIGIN = 'https://login.shop.example'
const where = (origin = ORIGIN) => ({ tabId: 7, documentId: 'first', origin, href: `${origin}/account` })
const tab = { id: 7, windowId: 1 } as chrome.tabs.Tab
const passkeyFor = async (rpId: string, name = 'ada', more: Partial<Passkey> = {}): Promise<Passkey> =>
  ({ ...(await make({ challenge: text('new'), rp: { id: rpId, name: 'Shop' }, user: user(name, name), pubKeyCredParams: [] }, `https://${rpId}`, true)).passkey, ...more })
const loginWith = (passkey: Passkey, more: Fields = {}): Fields => ({ name: 'Shop', username: 'ada', [`passkey ${passkey.credentialId}`]: passkey, ...more })

let items: Record<string, Fields>
let isOpen: boolean
let session: Record<string, unknown>
let choices: object
/** What each page was told, and what else happened, in the order of it. */
let told: { card?: string | null, passkey?: string, refused?: string, native?: true, answer?: any }[]
let did: unknown[]
let onSet: () => void

const area = (kept: () => Record<string, unknown>) => ({
  get: async (names?: string | string[] | object) => (typeof names === 'string' ? { [names]: kept()[names] } : { ...kept() }),
  set: async (values: object) => void Object.assign(kept(), values),
  remove: async (name: string) => void delete kept()[name],
})
beforeEach(() => {
  vi.useFakeTimers()
  ;[items, isOpen, session, choices, told, did, onSet] = [{}, true, {}, {}, [], [], () => {}]
  vi.stubGlobal('chrome', {
    storage: { session: area(() => session), local: area(() => choices as Record<string, unknown>) },
    tabs: { sendMessage: async (_: number, order: object, { documentId }: { documentId: string }) => {
      if (documentId !== 'first') throw new Error('Could not establish connection')
      told.push(order)
    } },
    windows: { get: async () => ({ type: 'normal' }) },
    action: { openPopup: async () => void did.push('popup') },
    publicSuffix: { getDomain: (host: string) => (['example', 'co.uk', 'github.io'].includes(host) ? null : host) },
  })
})
afterEach(() => vi.useRealTimers())

const start = () => {
  const all = async () => Object.entries(items).map(([id, fields]) => toItem({ id, fields, deleted: false }))
  return startPasskeys(
    {
      key: () => (isOpen ? new Uint8Array(32) : undefined),
      status: async () => ({ vault: true, open: isOpen, shared: true, unsent: false, passkey: undefined, last: undefined }),
      set: async (id, fields) => {
        onSet()
        items[id] = Object.fromEntries(Object.entries({ ...items[id], ...fields }).filter(([, value]) => value !== null))
        did.push(['set', told.some(({ answer }) => answer)])
      },
      use: async (id) => void did.push(['use', id]),
      folders: async () => [],
    },
    { items: all, fitting: all },
  )
}
const waits = () => session['passkey 7'] as Parameters<ReturnType<typeof start>['show']>[0] | undefined
const card = () => vi.waitFor(() => {
  const { card } = told.findLast((order) => 'card' in order)!
  expect(card).toBe(waits()!.turn)
})
const answers = () => told.filter(({ passkey }) => passkey)

test('a website gets what is for its host, or for what that is under, and for no other', async () => {
  const passkeys = start()
  const isTaken = async (origin: string, rpId?: string) => {
    const answer = await passkeys.hear('one', create({ rp: { name: 'Shop', id: rpId } }), where(origin))
    const { rpId: found } = waits() ?? {}
    await passkeys.drop(7)
    return answer ? answer : found
  }
  expect(await isTaken('https://login.shop.example')).toBe('login.shop.example')
  expect(await isTaken('https://login.shop.example', 'shop.example')).toBe('shop.example')
  expect(await isTaken('http://localhost:8080')).toBe('localhost')
  for (const [origin, rpId] of [
    ['https://shop.example', 'login.shop.example'], ['https://shop.example', 'bank.example'], ['https://myshop.example', 'shop.example'], ['https://shop.example', ''],
    ['https://shop.example', 'example'], ['https://shop.co.uk', 'co.uk'], ['https://ada.github.io', 'github.io'],
    ['https://192.168.0.1', '0.1'], ['https://192.168.0.1', undefined], ['https://[::1]', undefined],
  ]) expect(await isTaken(origin!, rpId), `${rpId} at ${origin}`).toEqual({ native: true })
})

test('what Vault cannot make, or a person who has no name, is for the browser', async () => {
  const passkeys = start()
  const of = async (more: Partial<PublicKeyCredentialCreationOptionsJSON>) => {
    const answer = await passkeys.hear('one', create(more), where())
    await passkeys.drop(7)
    return answer
  }
  expect(await of({ pubKeyCredParams: [] }), 'none named: the usual two').toBeUndefined()
  expect(await of({ pubKeyCredParams: [{ type: 'public-key', alg: -257 }, { type: 'public-key', alg: -7 }] })).toBeUndefined()
  expect(await of({ pubKeyCredParams: [{ type: 'public-key', alg: -257 }] })).toEqual({ native: true })
  expect(await of({ user: { ...user('7', 'ada'), id: toText(new Uint8Array(64)) } })).toBeUndefined()
  for (const length of [0, 65]) expect(await of({ user: { ...user('7', 'ada'), id: toText(new Uint8Array(length)) } })).toEqual({ native: true })
})

test('a new one is saved before the website hears of it, and not at all when that fails', async () => {
  const passkeys = start()
  await passkeys.hear('one', create({ rp: { name: 'Shop', id: 'shop.example' } }), where())
  await card()
  expect(await passkeys.waiting(7, 'another')).toBeUndefined()
  const asked = (await passkeys.waiting(7, waits()!.turn))!
  onSet = () => { throw new Error('the disk is full') }
  await expect(passkeys.save(asked, {})).rejects.toThrow('full')
  expect([answers(), items]).toEqual([[], {}])
  onSet = () => {}
  expect(await passkeys.save(asked, { folder: 'Work' })).toBe(true)
  expect(did).toEqual([['set', false]])
  const [fields] = Object.values(items)
  const [name, passkey] = Object.entries(fields!).find(([name]) => name.startsWith('passkey ')) as [string, Passkey]
  expect(fields).toEqual({ name: 'Shop', username: 'ada', folder: 'Work', [`site ${ORIGIN}`]: true, [name]: passkey })
  expect(passkey).toMatchObject({ rpId: 'shop.example', userName: 'ada' })
  expect(answers()).toEqual([{ passkey: 'one', answer: expect.objectContaining({ id: idOf(passkey) }) }])
  expect(waits()).toBeUndefined()
})

test('one that counted in another password manager goes on with that, and any other says nothing', async () => {
  const passkeys = start()
  const [counted, other] = [await passkeyFor('shop.example', 'ada', { counter: '7' }), await passkeyFor('shop.example', 'bob')]
  items = { one: loginWith(counted), two: loginWith(other) }
  const countIn = async (passkey: Passkey) => {
    told.length = did.length = 0
    await passkeys.hear('one', get({ rpId: 'shop.example' }), where())
    await passkeys.pick(tab, idOf(passkey))
    const { answer: { response } } = answers()[0]!
    return new DataView(fromText(response.authenticatorData).buffer).getUint32(33)
  }
  expect([await countIn(counted), did]).toEqual([8, [['set', false], ['use', 'one']]])
  expect([await countIn(counted), await countIn(other)]).toEqual([9, 0])
  expect(did).toEqual([['use', 'two']])
})

test('one that does not say whose it is signs in only where the website names it', async () => {
  const passkeys = start()
  const passkey = await passkeyFor('shop.example', 'ada', { discoverable: 'false' })
  items = { one: loginWith(passkey) }
  const asked = { rpId: 'shop.example' }
  expect(await passkeys.hear('one', get(asked), where())).toEqual({ native: true })
  expect(await passkeys.hear('one', get({ ...asked, ...named(await passkeyFor('shop.example')) }), where())).toEqual({ native: true })
  expect(await passkeys.hear('one', get({ ...asked, ...named(passkey) }), where())).toBeUndefined()
  expect(await passkeys.show(waits()!)).toMatchObject({ rows: [{ id: 'one', passkey: idOf(passkey) }] })
})

test('nobody waits for longer than five minutes, or for a page that is gone', async () => {
  const passkeys = start()
  await passkeys.hear('one', create(), where())
  await vi.advanceTimersByTimeAsync(299_000)
  expect(answers()).toEqual([])
  await vi.advanceTimersByTimeAsync(3000)
  expect([answers(), told.at(-1), waits()]).toEqual([[{ passkey: 'one', refused: 'NotAllowedError' }], expect.anything(), undefined])

  await passkeys.hear('two', create(), { ...where(), documentId: 'another' })
  await vi.advanceTimersByTimeAsync(1000)
  expect(waits()).toBeUndefined()
})

test('a tab has one at a time, and only the page itself takes its own back', async () => {
  const passkeys = start()
  await passkeys.hear('one', create(), where())
  await passkeys.hear('two', create(), where())
  expect(answers()).toEqual([{ passkey: 'one', refused: 'AbortError' }])
  await passkeys.hear('one', { gone: true }, where())
  expect(waits()).toMatchObject({ passkey: 'two' })
  await passkeys.hear('two', { gone: true }, where())
  expect(waits()).toBeUndefined()
  expect(told.at(-1), 'and its card goes').toMatchObject({ card: null })
})

test('the popup gives a passkey to a page that waits for it, once it has the main password', async () => {
  const passkeys = start()
  const passkey = await passkeyFor('shop.example')
  items = { one: loginWith(passkey, { password: 'secret', reprompt: true }), two: { name: 'Another', username: 'eve' } }
  const given = async () => [await passkeys.give(7, 'two'), await passkeys.give(7, 'one'), answers().length]
  expect(await given(), 'nobody asks').toEqual([false, false, 0])
  const asked = { rpId: 'shop.example' }
  await passkeys.hear('one', get(asked, true), where())
  expect(await given(), 'a page that waits quietly gets the password').toEqual([false, false, 0])
  await passkeys.pick(tab, idOf(passkey))
  expect([did, session.left, answers()]).toEqual([['popup'], expect.objectContaining({ place: 'fill/one' }), []])
  expect(await given(), 'but not once its passkey was picked').toEqual([false, true, 1])

  items.one = loginWith(passkey)
  await passkeys.hear('two', get(asked, true), where())
  expect(await given(), 'nor where there is no password').toEqual([false, true, 2])
})

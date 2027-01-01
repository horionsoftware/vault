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
/** When each was used for the last time. */
let used: Record<string, number>
let isOpen: boolean
let session: Record<string, unknown>
let choices: object
/** What each page was told, and what else happened, in the order of it. */
let told: { card?: string | null, passkey?: string, refused?: string, native?: true, answer?: any }[]
let did: unknown[]
let onSet: () => void

/** What is over several websites. The longer one comes first. */
const SUFFIXES = ['example', 'co.uk', 'github.io', 'up.railway.app', 'app']
const getDomain = (host: string) => {
  const suffix = SUFFIXES.find((suffix) => `.${host}`.endsWith(`.${suffix}`))
  const rest = suffix && host.slice(0, -suffix.length - 1)
  return rest ? `${rest.split('.').at(-1)}.${suffix}` : null
}
const area = (kept: () => Record<string, unknown>) => ({
  get: async (names?: string | string[] | object) => (typeof names === 'string' ? { [names]: kept()[names] } : { ...kept() }),
  set: async (values: object) => void Object.assign(kept(), values),
  remove: async (name: string) => void delete kept()[name],
})
beforeEach(() => {
  vi.useFakeTimers()
  ;[items, used, isOpen, session, choices, told, did, onSet] = [{}, {}, true, {}, {}, [], [], () => {}]
  vi.stubGlobal('chrome', {
    storage: { session: area(() => session), local: area(() => choices as Record<string, unknown>) },
    tabs: { get: async () => ({ incognito: false }), sendMessage: async (_: number, order: object, { documentId }: { documentId: string }) => {
      if (documentId !== 'first') throw new Error('Could not establish connection')
      told.push(order)
    } },
    windows: { get: async () => ({ type: 'normal' }) },
    action: { openPopup: async () => void did.push('popup') },
    publicSuffix: { getDomain },
  })
})
afterEach(() => vi.useRealTimers())

const start = () => {
  const all = async () => Object.entries(items).map(([id, { deleted, ...fields }]) => toItem({ id, fields, deleted: !!deleted, used: used[id] }))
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
/** The passkeys that a page is offered, by the names of their logins. */
const offered = async (passkeys: ReturnType<typeof start>, asked: Asked) => {
  expect(await passkeys.hear('one', asked, where())).toBeUndefined()
  const { rows } = await passkeys.show(waits()!)
  await passkeys.drop(7)
  return rows.map(({ id }) => id)
}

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
  expect(await isTaken('https://account.railway.app', 'railway.app')).toBe('railway.app')
  expect(await isTaken('http://localhost:8080')).toBe('localhost')
  for (const [origin, rpId] of [
    ['https://shop.example', 'login.shop.example'], ['https://shop.example', 'bank.example'], ['https://myshop.example', 'shop.example'], ['https://myshop.shop.example', 'shop.shop.example'], ['https://shop.example', ''],
    ['https://shop.example', 'example'], ['https://shop.co.uk', 'co.uk'], ['https://ada.github.io', 'github.io'], ['https://ada.up.railway.app', 'railway.app'],
    ['https://192.168.0.1', '0.1'], ['https://192.168.0.1', undefined], ['https://[::1]', undefined],
  ]) expect(await isTaken(origin!, rpId), `${rpId} at ${origin}`).toEqual({ native: true })
})

test('a page says what it wants, and not where it is', async () => {
  const passkeys = start()
  const more = { origin: 'https://bank.example', href: 'https://bank.example/', tabId: 8, documentId: 'another', rpId: 'bank.example', passkey: 'two' }
  for (const asked of [create(), get()]) {
    await passkeys.hear('one', { ...asked, ...more }, where())
    expect(waits()).toMatchObject({ ...where(), rpId: 'login.shop.example', passkey: 'one' })
    expect(Object.keys(session)).toEqual(['passkey 7'])
    await passkeys.drop(7)
  }
})

test('a website gets its own, and none out of the trash', async () => {
  const [shop, bank, old] = [await passkeyFor('shop.example'), await passkeyFor('bank.example'), await passkeyFor('shop.example', 'eve')]
  items = { shop: loginWith(shop), bank: loginWith(bank), old: { ...loginWith(old), deleted: true } }
  const passkeys = start()
  const asked = { rpId: 'shop.example' }
  expect(await offered(passkeys, get(asked))).toEqual(['shop'])
  expect(await offered(passkeys, get({ ...asked, ...named(bank, old) }))).toEqual([])
  // the one that was used last comes first
  items.last = loginWith(await passkeyFor('shop.example', 'zoe'))
  used.last = 5
  expect(await offered(passkeys, get(asked))).toEqual(['last', 'shop'])
})

test('what a website has in hardware keys alone is for the browser, and of the rest it hears nothing before a press', async () => {
  const passkeys = start()
  const allow = (...all: (string[] | undefined)[]) => get({ allowCredentials: all.map((transports, at) => ({ type: 'public-key', id: text(`key ${at}`), transports })) as PublicKeyCredentialDescriptorJSON[] })
  for (const isShut of [true, false]) {
    isOpen = !isShut
    expect(await passkeys.hear('one', allow(['usb', 'nfc'], ['usb']), where())).toEqual({ native: true })
    for (const asked of [allow(['usb'], ['internal', 'hybrid']), allow(['usb'], []), allow(undefined), get()]) expect(await offered(passkeys, asked)).toEqual([])
  }
})

test('a website cannot find out which of its accounts has a passkey here', async () => {
  const shop = await passkeyFor('login.shop.example', '7')
  items = { shop: loginWith(shop) }
  const passkeys = start()
  // by the menu at a field, whose height it sees
  for (const one of [shop, await passkeyFor('login.shop.example', 'eve')]) {
    await passkeys.hear('one', get(named(one), true), where())
    expect((await passkeys.beside(where())).map(({ id }) => id)).toEqual(['shop'])
  }
  // by the card, when it wants no second one
  const cards = []
  for (const excludeCredentials of [[], named(shop).allowCredentials]) {
    await passkeys.hear('two', create({ excludeCredentials }), where())
    const { rows, ...others } = await passkeys.show(waits()!)
    cards.push({ rows: rows.map((row) => ({ ...row, replaces: undefined })), ...others, login: { ...others.login, id: '' } })
    expect(rows.map(({ replaces }) => replaces)).toEqual([!excludeCredentials.length])
  }
  expect(cards[1]).toEqual(cards[0])
  // or by what it hears when somebody only closes the card
  told.length = 0
  await passkeys.decline(waits()!)
  expect(answers()).toEqual([{ passkey: 'two', refused: 'NotAllowedError' }])
  await passkeys.hear('two', create({ excludeCredentials: named(shop).allowCredentials }), where())
  told.length = 0
  expect(await passkeys.save(waits()!, { id: 'shop' })).toBe('there')
  expect([answers(), did]).toEqual([[], []])
  await passkeys.decline(waits()!)
  expect(answers()).toEqual([{ passkey: 'two', refused: 'InvalidStateError' }])
})

test('Vault signs in in a private window, and makes nothing there', async () => {
  const passkeys = start()
  for (const asked of [create(), { has: true } as const]) expect(await passkeys.hear('one', asked, where(), true)).toEqual({ native: true })
  expect(await passkeys.hear('one', { has: true }, where())).toEqual({ has: true })
  expect(await passkeys.hear('one', get(), where(), true)).toBeUndefined()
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

test('whoever presses twice makes one, which takes the place of theirs in that login and of nobody else', async () => {
  const passkeys = start()
  const twice = async (id?: string) => {
    told.length = 0
    await passkeys.hear('one', create({ rp: { name: 'Shop', id: 'shop.example' } }), where())
    const asked = waits()!
    const { rows } = await passkeys.show(asked)
    expect(await Promise.all([passkeys.save(asked, { id }), passkeys.save(asked, { id })])).toEqual([true, true])
    expect(answers()).toHaveLength(1)
    return { rows: rows.map(({ id, replaces }) => [id, replaces]), made: answers()[0]!.answer.id }
  }
  const idsIn = (fields: Fields) => Object.entries(fields).flatMap(([name, passkey]) => (name.startsWith('passkey ') ? idOf(passkey as Passkey) : []))
  const { made } = await twice()
  const [id] = Object.keys(items)
  expect(Object.values(items).map(idsIn)).toEqual([[made]])
  const [other, bob] = [await passkeyFor('bank.example', '7'), await passkeyFor('shop.example', 'bob')]
  items = { [id!]: loginWith(other, { ...items[id!], [`passkey ${bob.credentialId}`]: bob }), new: { name: 'Shop', username: 'eve' } }
  const next = await twice(id)
  expect(next.rows).toEqual([[id, true], ['new', false]])
  expect(idsIn(items[id!]!).sort()).toEqual([idOf(other), idOf(bob), next.made].sort())
})

test('one that counted in another password manager goes on with the clock, any other says nothing, and no sign-in is written into the vault', async () => {
  const passkeys = start()
  const [counted, other] = [await passkeyFor('shop.example', 'ada', { counter: '7' }), await passkeyFor('shop.example', 'bob')]
  items = { one: loginWith(counted), two: loginWith(other) }
  const countIn = async (passkey: Passkey, now: number) => {
    vi.setSystemTime(now)
    told.length = 0
    await passkeys.hear('one', get({ rpId: 'shop.example' }), where())
    await passkeys.pick(tab, idOf(passkey))
    const { answer: { response } } = answers()[0]!
    return new DataView(fromText(response.authenticatorData).buffer).getUint32(33)
  }
  expect([await countIn(counted, 1_800_000_000_999), await countIn(counted, 1_800_000_001_000), await countIn(other, 1_800_000_002_000)]).toEqual([1_800_000_000, 1_800_000_001, 0])
  expect(did).toEqual([['use', 'one'], ['use', 'one'], ['use', 'two']])
})

test('one that does not say whose it is signs in only where the website names it', async () => {
  const passkeys = start()
  const passkey = await passkeyFor('shop.example', 'ada', { discoverable: 'false' })
  items = { one: loginWith(passkey) }
  const asked = { rpId: 'shop.example' }
  expect(await offered(passkeys, get(asked))).toEqual([])
  expect(await offered(passkeys, get({ ...asked, ...named(await passkeyFor('shop.example')) }))).toEqual([])
  expect(await offered(passkeys, get({ ...asked, ...named(passkey) }))).toEqual(['one'])
})

test('nobody waits for longer than five minutes, or for a page that is gone', async () => {
  const passkeys = start()
  await passkeys.hear('one', create(), where())
  await vi.advanceTimersByTimeAsync(299_000)
  expect(answers()).toEqual([])
  await vi.advanceTimersByTimeAsync(3000)
  expect([answers(), told.at(-1), waits()]).toEqual([[{ passkey: 'one', refused: 'NotAllowedError' }], { card: null, isAsked: true }, undefined])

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

  told.length = 0
  await Promise.all([passkeys.hear('three', create(), where()), passkeys.hear('four', create(), where())])
  expect([answers(), waits()]).toEqual([[{ passkey: 'three', refused: 'AbortError' }], expect.objectContaining({ passkey: 'four' })])
  await Promise.all([passkeys.hear('five', get({}, true), where()), passkeys.hear('five', { gone: true }, where())])
  expect(waits()).toBeUndefined()
})

test('the menu has them only at the fields of the page that waits quietly', async () => {
  items = { one: loginWith(await passkeyFor('shop.example')) }
  const passkeys = start()
  const idsAt = async (at = where()) => (await passkeys.beside(at)).map(({ id }) => id)
  const asked = { rpId: 'shop.example' }
  expect(await idsAt()).toEqual([])
  await passkeys.hear('one', get(asked, true), where())
  expect([await idsAt(), await idsAt({ ...where(), documentId: 'another' })]).toEqual([['one'], []])
  await passkeys.hear('two', get(asked), where())
  expect(await idsAt(), 'the card asks already').toEqual([])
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
  await passkeys.hear('three', get(asked, true), { ...where(), documentId: 'another' })
  expect(await given(), 'a page that is gone gets nothing, and the one that is there the login').toEqual([false, false, 2])

  const bob = await passkeyFor('shop.example', 'bob')
  items.one = loginWith(passkey, { password: 'secret', reprompt: true, [`passkey ${bob.credentialId}`]: bob })
  await passkeys.hear('four', get(asked, true), where())
  await passkeys.pick(tab, idOf(bob))
  expect(await passkeys.beside(where()), 'the popup can close without it').toHaveLength(2)
  expect(await passkeys.give(7, 'one')).toBe(true)
  expect(answers().at(-1)).toMatchObject({ passkey: 'four', answer: { id: idOf(bob) } })
})

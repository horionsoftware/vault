import '../weak'

import { beforeEach, expect, test as once, vi } from 'vitest'

import { type Memory, startAccount } from '../../src/bitwarden/account'
import { keyOf, mainKey } from '../../src/bitwarden/locks'
import { meetOnce } from '../../src/bitwarden/sync'
import { BITWARDEN, type Device } from '../../src/vault/device'
import { encode, random } from '../../src/vault/file'
import { readExport } from '../../src/vault/import'
import type { Fields } from '../../src/vault/items'
import { Unreached } from '../../src/vault/vault'
import { type Bitwarden, bitwarden as standIn, PASSWORD } from '../bitwarden'
import { account, computer } from '../fakes'

const MAIN = 'correct horse battery staple'

/** Every look at the clock is a second later, here and there, so what comes later in a test is later. */
const clock = { now: 1_767_300_000_000 }
const tick = () => (clock.now += 1000)
beforeEach(() => void vi.spyOn(Date, 'now').mockImplementation(tick))

/** Everything happens with both kinds of accounts: the old one, and the one that everybody gets since November 2026. */
let isNew = false
const test = (name: string, work: () => Promise<void>, time?: number) => {
  for (const kind of [false, true]) {
    once(`${kind ? 'a new' : 'an old'} account: ${name}`, async () => {
      isNew = kind
      await work()
    }, time)
  }
}
const bitwarden = (clock: () => number) => standIn(clock, isNew)

/** Both are in step, and nothing stays out. */
const DONE = { state: 'done', stuck: {}, apart: 0 }

const memoryOf = () => {
  let kept: Memory = {}
  return { read: async () => kept, write: async (change: Memory) => void (kept = { ...kept, ...change }) }
}
/** A device whose vault is connected to that account. Each has a memory of its own. */
const connect = (there: Bitwarden, device: Device, hear?: () => Promise<unknown>) => {
  vi.stubGlobal('fetch', there.fetch)
  const memory = memoryOf()
  const go = (how: object) => meetOnce(device, (account) => startAccount(account, memory, 0), { ...how, hear })
  const meet = (isAgreed = false) => go({ isAgreed })
  return {
    device,
    meet,
    /** Somebody presses for it. */
    ask: () => go({ isAsked: true }),
    sign: async () => device.set(BITWARDEN, { kind: BITWARDEN, device: crypto.randomUUID(), ...there.account() }),
    agree: async () => {
      await device.set(BITWARDEN, { since: clock.now })
      return meet(true)
    },
  }
}
const begin = async (logins: Record<string, Fields> = {}) => {
  const device = computer().window()
  await device.create(MAIN)
  for (const [id, fields] of Object.entries(logins)) await device.set(id, fields)
  return device
}
const shows = async (device: Device, isDeleted = false) => {
  const all = (await device.list()).filter(({ deleted }) => deleted === isDeleted).map(({ id, fields }) => {
    const { bitwarden: _, ...others } = fields
    return [id, others]
  })
  return Object.fromEntries(all) as Record<string, any>
}
/** A vault and an account that are in step. */
const pair = async (logins: Record<string, Fields> = {}) => {
  const there = await bitwarden(tick)
  const mine = connect(there, await begin(logins))
  await mine.sign()
  await mine.agree()
  return { there, ...mine }
}
/** All that the account was told, with what is in the sealed item of that id. */
const sentOf = async (there: Bitwarden, id: string) => JSON.stringify([there.sent, isNew && (await there.inside(id))])
/** Once nothing is left to do, another look changes nothing. */
const settle = async (there: Bitwarden, ...all: { meet: () => Promise<unknown> }[]) => {
  for (const { meet } of all) await meet()
  const before = there.asked.length
  for (const { meet } of all) expect(await meet()).toEqual(DONE)
  expect(there.asked.slice(before).filter((asked) => !/revision-date|sync/.test(asked))).toEqual([])
}

const LOGIN = { type: 1, name: 'Bank', login: { username: 'ada', password: 'first', uris: [{ uri: 'https://bank.example', match: null }] } }
/** What every passkey has. */
const PASSKEY = { keyType: 'public-key', keyAlgorithm: 'ECDSA', keyCurve: 'P-256', keyValue: 'MIG', rpId: 'shop.example' }

once('a text that was changed, or locked with another key, does not open', async () => {
  const [bytes, other] = [random(64), random(64)]
  const key = await keyOf(bytes)
  const text = encode('longer than one block, and the change is in the first one')
  const locked = await key.lock(text)
  expect(await key.open(locked)).toEqual(text)
  await expect(key.open(locked.replace(/^2\.(.)/, (_, one) => `2.${one === 'A' ? 'B' : 'A'}`))).rejects.toThrow()
  // only the half that seals is another one
  await expect((await keyOf(new Uint8Array([...bytes.subarray(0, 32), ...other.subarray(32)]))).open(locked)).rejects.toThrow()
})

test('nothing is done before the person has seen what there is to do', async () => {
  const there = await bitwarden(tick)
  const both = await there.add(LOGIN)
  await there.add({ type: 2, name: 'Only there', secureNote: { type: 0 } })
  const { device, sign, meet, agree } = connect(there, await begin({ [both]: { type: 'login', name: 'Bank', username: 'ada', password: 'first', 'site https://bank.example': true }, mine: { name: 'Only here', notes: 'n' } }))
  expect(await meet()).toEqual({ state: 'off' })
  await sign()
  const before = await device.backup()
  const none = { made: 0, changed: 0, dropped: 0 }
  expect(await meet()).toEqual({ state: 'asks', question: { email: 'ada@mail.example', both: 1, here: { ...none, made: 1 }, there: { ...none, made: 1 } } })
  expect(await device.backup()).toBe(before)
  expect(there.asked.filter((asked) => !asked.startsWith('GET'))).toEqual([])
  expect(await agree()).toEqual(DONE)
  expect((await there.list()).map(({ name }) => name)).toEqual(['Bank', 'Only here', 'Only there'])
  expect(Object.values(await shows(device)).map(({ name }) => name).sort()).toEqual(['Bank', 'Only here', 'Only there'])
})

test('whoever imported their export and went on here and there keeps both, and only what both changed is the later one', async () => {
  const there = await bitwarden(tick)
  const id = await there.add({ ...LOGIN, notes: 'in the file', favorite: true, login: { ...LOGIN.login, totp: 'JBSWY3DPEHPK3PXP' } })
  const { device, sign, agree } = connect(there, await begin())
  await device.add({ [id]: { type: 'login', name: 'Bank', username: 'ada', password: 'first', code: 'JBSWY3DPEHPK3PXP', notes: 'in the file', 'site https://bank.example': true, favourite: true } })
  await device.set(id, { username: 'typed here', password: 'typed here', code: null, 'line a': { name: 'PIN', value: '1', hidden: true }, 'site https://pay.bank.example': true })
  // one date for the whole item, and it is the last one
  await there.edit(id, ({ login }) => ({ notes: null, favorite: false, login: { ...login, password: 'typed there', uris: [...login.uris, { uri: 'https://app.bank.example', match: null }] } }))
  await sign()
  await agree()
  expect((await shows(device))[id]).toEqual({
    type: 'login', name: 'Bank', username: 'typed here', password: 'typed there', 'line a': { name: 'PIN', value: '1', hidden: true },
    'site https://bank.example': true, 'site https://pay.bank.example': true, 'site https://app.bank.example': true,
  })
  expect((await device.earlier(id)).map(({ field, value }) => `${field} ${value}`)).toContain('password typed here')
  const [item] = await there.list()
  expect(item).toMatchObject({ notes: null, favorite: false, login: { username: 'typed here', password: 'typed there', totp: null }, fields: [{ name: 'PIN' }] })
  expect(item!.login.uris).toHaveLength(3)
  await settle(there, connect(there, device))
})

test('a change here gets there, with nothing else touched, and the other way round', async () => {
  const { there, device, meet } = await pair()
  const fields = [{ type: 0, name: 'PIN', value: '1' }, { type: 0, name: 'Code', value: '2' }]
  const long = { archivedDate: '2026-12-01T00:00:00.000Z', passwordHistory: [{ password: 'long ago', lastUsedDate: '2026-11-01T00:00:00.000Z' }] }
  const id = await there.add({ ...LOGIN, ...long, fields, login: { ...LOGIN.login, autofillOnPageLoad: true } })
  await meet()
  expect((await shows(device))[id]).toMatchObject({ name: 'Bank', username: 'ada', password: 'first', 'site https://bank.example': true })
  /** All that is there, without what has to be another one now. A sealed item is locked anew each time, and any other only where something changes. */
  const rest = async () => {
    const changed = ['revisionDate', 'password', 'passwordRevisionDate', 'passwordHistory']
    const all = { ...there.items.get(id)!, ...(isNew && { data: await there.inside(id) }) }
    return JSON.parse(JSON.stringify(all), (name, value) => (changed.includes(name) || value === null ? undefined : value))
  }
  const before = await rest()
  await device.set(id, { password: 'second' })
  await meet()
  const [item] = await there.list()
  expect(item).toMatchObject({ login: { password: 'second', autofillOnPageLoad: true }, archivedDate: long.archivedDate, passwordHistory: [{ password: 'first' }, ...long.passwordHistory] })
  expect(await rest()).toEqual(before)

  await there.edit(id, ({ login }) => ({ login: { ...login, password: 'third' }, favorite: true }))
  await meet()
  expect((await shows(device))[id]).toMatchObject({ password: 'third', favourite: true })
  expect((await device.earlier(id)).map(({ value }) => value)).toEqual(['second', 'first'])
  await settle(there, { meet })
})

test('everything that a vault can have gets there and back, and then nothing differs', async () => {
  const { there, device, meet } = await pair()
  const passkey = {
    credentialId: crypto.randomUUID(), ...PASSKEY, userHandle: 'aGk', userName: 'ada', counter: '0', rpName: 'Shop', userDisplayName: 'Ada', discoverable: 'true',
    creationDate: '2026-12-01T00:00:00.000Z', prf: 'c2VjcmV0',
  }
  const all: Record<string, Fields> = {
    a: {
      type: 'login', name: 'Shop', username: 'ada', password: 'p', code: 'JBSWY3DPEHPK3PXP', notes: 'two\nlines', folder: 'Money/Cards', favourite: true, reprompt: true,
      'site https://shop.example': true, 'site https://pay.shop.example': 'host', 'site ^https://x': 'pattern', [`passkey ${passkey.credentialId}`]: passkey,
      'line k1': { name: 'PIN', value: '1234', hidden: true }, 'line k2': { name: 'PIN', value: 'the second', hidden: false }, 'line k0': { name: 'Yes', value: 'true', hidden: false, type: 'checkbox' },
      'line k3': { name: 'user', value: 'username', hidden: false, type: 'linked' }, 'line k4': { name: 'nowhere', value: '', hidden: false, type: 'linked' },
      'line 1 no address': { name: 'Website', value: 'no address', hidden: false },
    },
    b: { type: 'card', name: 'Visa', 'line 0 number': { name: 'Number', value: '4111111111111111', hidden: true }, 'line 0 code': { name: 'Security code', value: '123', hidden: true } },
    c: { type: 'identity', name: 'Me', 'line 0 firstName': { name: 'First name', value: 'Ada', hidden: false } },
    d: {
      type: 'sshKey', name: 'Key', 'line 0 privateKey': { name: 'Private key', value: 'PRIVATE', hidden: true }, 'line 0 publicKey': { name: 'Public key', value: 'ssh-ed25519 A', hidden: false },
      'line 0 keyFingerprint': { name: 'Fingerprint', value: 'SHA256:A', hidden: false },
    },
    e: { type: 'sshKey', name: 'Half a key', 'line 0 publicKey': { name: 'Public key', value: 'ssh-ed25519 B', hidden: false } },
    f: { type: 'note', name: 'Note', notes: 'n' },
    g: { username: 'no name' },
  }
  for (const [id, fields] of Object.entries(all)) await device.set(id, fields)
  await device.setFolder('Empty')
  await meet()
  expect((await there.list()).map(({ name, type, folder }) => [name, type, folder])).toEqual([
    ['Half a key', 2, undefined], ['Key', 5, undefined], ['Me', 4, undefined], ['Note', 2, undefined], ['Shop', 1, 'Money/Cards'], ['Visa', 3, undefined], ['no name', 1, undefined],
  ])
  expect(await there.folderNames()).toEqual(['Empty', 'Money/Cards'])
  const shop = (await there.list()).find(({ name }) => name === 'Shop')!
  expect(shop.login.uris).toEqual([
    { uri: '^https://x', match: 4 }, { uri: 'https://pay.shop.example', match: 1 }, { uri: 'https://shop.example', match: null }, { uri: 'no address', match: null },
  ])
  expect(await sentOf(there, shop.id), 'what a website locked with the passkey').not.toContain('"prf"')
  expect(shop.fields).toEqual([
    { name: 'Yes', value: 'true', type: 2 }, { name: 'PIN', value: '1234', type: 1 }, { name: 'PIN', value: 'the second', type: 0 }, { name: 'user', value: null, type: 3, linkedId: 100 },
    { name: 'nowhere', value: null, type: 3, linkedId: null },
  ])
  expect(await shows(device)).toEqual(all)
  await settle(there, { meet })
  expect(await shows(device)).toEqual(all)
})

test('a kind of item that Vault only knows from a file gets there whole, and no date of it is readable', async () => {
  const parts = (issueDate: string) => ({ surname: 'Byron', dateOfBirth: '1990-12-10', issueDate, expirationDate: '2032-03-03' })
  const lines = (issueDate: string) => Object.fromEntries(Object.entries(parts(issueDate)).map(([name, value]) => [`line 0 ${name}`, { name, value, hidden: false }]))
  const { there, device, meet } = await pair({ a: { type: 'passport', name: 'Passport', ...lines('2022-03-04'), bitwarden: { type: 8 } } })
  expect(await there.list()).toMatchObject([{ type: 8, name: 'Passport', passport: parts('2022-03-04') }])
  await device.set('a', lines('2022-03-05'))
  expect(await meet()).toEqual(DONE)
  expect(await there.list()).toMatchObject([{ passport: parts('2022-03-05') }])
  await settle(there, { meet })
})

test('an item keeps the form in which it came, and one from here has that of its account', async () => {
  const { there, device, meet } = await pair()
  // programs from before had no key for each item
  const ids = [await there.add(LOGIN, { isWhole: true }), await there.add(LOGIN, { isWhole: false }), await there.add(LOGIN, { isWhole: false, hasKey: false })]
  await meet()
  const form = (id: string) => [!!there.items.get(id)!.data, there.items.get(id)!.key]
  const before = ids.map(form)
  for (const id of ids) await device.set(id, { password: 'second', 'site https://more.example': true })
  await device.set('mine', { name: 'Mine' })
  expect(await meet()).toEqual(DONE)
  expect(ids.map(form)).toEqual(before)
  const [mine, ...others] = (await there.list()).reverse()
  expect(form(mine!.id)).toEqual([isNew, expect.any(String)])
  for (const item of others) {
    expect(item).toMatchObject({ login: { username: 'ada', password: 'second', uris: [{ uri: 'https://bank.example' }, { uri: 'https://more.example' }] }, passwordHistory: [{ password: 'first' }] })
  }
  await settle(there, { meet })
})

once('an account that Bitwarden moves to the new kind goes on where it was', async () => {
  isNew = false
  const number = { name: 'Number', value: '4111111111111111', hidden: true }
  const { there, device, meet } = await pair({
    a: { type: 'login', name: 'A', username: 'ada', password: 'first', folder: 'Work', 'site https://a.example': 'host', 'line k': { name: 'PIN', value: '1', hidden: true } },
    b: { type: 'card', name: 'B', 'line 0 number': number },
    c: { name: 'C', notes: 'n' },
  })
  await device.remove('c')
  await settle(there, { meet })
  const stand = async () => [await shows(device), await shows(device, true)]
  const [before, first] = [await stand(), there.asked.length]
  await there.renew()
  expect(await meet()).toEqual(DONE)
  expect(there.asked.slice(first)).toEqual(['GET /accounts/revision-date', 'GET /sync'])
  expect(await stand()).toEqual(before)
  await device.set('a', { password: 'second' })
  await device.restore('c')
  await device.set('d', { name: 'D' })
  await settle(there, { meet })
  expect((await there.list()).map(({ name, folder, login }) => [name, folder, login?.password])).toEqual([['A', 'Work', 'second'], ['B', undefined, undefined], ['C', undefined, undefined], ['D', undefined, undefined]])
})

test('what nobody here knows stays in a sealed item, wherever it is', async () => {
  const { there, device, meet } = await pair()
  const login = { ...LOGIN.login, fido2Credentials: [{ credentialId: crypto.randomUUID(), ...PASSKEY, counter: '0', discoverable: 'true', creationDate: '2026-12-01T00:00:00.000Z' }] }
  const passwordHistory = [{ password: 'zero', lastUsedDate: '2026-12-01T00:00:00.000Z' }]
  const id = await there.add({ ...LOGIN, login, fields: [{ type: 0, name: 'PIN', value: '1' }], passwordHistory }, { isWhole: true })
  const more = (all: object[]) => all.map((one) => ({ ...one, later: [{ a: 1 }, null] }))
  await there.reseal(id, ({ typeData, fields, passwordHistory, ...others }) => ({
    ...others, later: { b: -1 }, fields: more(fields), passwordHistory: more(passwordHistory),
    typeData: { ...typeData, later: true, uris: more(typeData.uris), fido2Credentials: more(typeData.fido2Credentials) },
  }))
  there.items.get(id)!.later = 7
  await meet()
  const before = await there.inside(id)
  const line = Object.keys((await shows(device))[id]).find((name) => name.startsWith('line '))!
  await device.set(id, { name: 'The bank', password: 'second', 'site https://bank.example': 'host', [line]: { name: 'PIN', value: '2', hidden: false } })
  expect(await meet()).toEqual(DONE)
  expect(await there.inside(id)).toEqual({
    ...before,
    name: 'The bank',
    fields: [{ ...before.fields[0], value: '2' }],
    passwordHistory: [{ password: 'first', lastUsedDate: expect.any(String) }, ...before.passwordHistory],
    typeData: { ...before.typeData, password: 'second', passwordRevisionDate: expect.any(String), uris: [{ ...before.typeData.uris[0], match: 1 }] },
  })
  expect(there.sent.at(-1).later, 'and beside it').toBe(7)
})

test('what an item lacks that Bitwarden needs is there, and empty', async () => {
  const [privateKey, publicKey] = [{ name: 'Private key', value: 'PRIVATE', hidden: true }, { name: 'Public key', value: 'ssh-ed25519 A', hidden: false }]
  const { there, device, meet } = await pair({ a: { type: 'login', name: 'A' }, b: { type: 'sshKey', name: 'B', 'line 0 privateKey': privateKey, 'line 0 publicKey': publicKey } })
  const credentialId = crypto.randomUUID()
  await device.set('a', { name: null, notes: 'n', [`passkey ${credentialId}`]: { credentialId, ...PASSKEY, prf: 'c2VjcmV0' } })
  await device.set('b', { 'line 0 publicKey': null })
  expect(await meet()).toEqual(DONE)
  const all = await there.list()
  const [a, b] = [1, 5].map((type) => all.find((item) => item.type === type)!)
  expect(a).toMatchObject({ notes: 'n', login: { fido2Credentials: [{ credentialId, counter: '0', discoverable: 'false' }] } })
  expect([a!.name ?? '', b!.sshKey.privateKey, b!.sshKey.publicKey ?? '']).toEqual(['', 'PRIVATE', ''])
  expect(await sentOf(there, a!.id)).not.toContain('"prf"')
  await settle(there, { meet })

  const part = { credentialId: crypto.randomUUID(), rpId: 'shop.example', keyCurve: null }
  for (const [id, keyValue] of [['c', 'MIG'], ['d', undefined]]) await device.set(id!, { type: 'login', name: id, [`passkey ${part.credentialId}`]: { ...part, keyValue } })
  expect(await meet(), 'in an old account it would close all others, too').toEqual({ ...DONE, stuck: { d: 'Bitwarden cannot hold this item' } })
  const { keyType, keyAlgorithm, keyCurve } = PASSKEY
  expect((await there.list()).find(({ name }) => name === 'c')!.login.fido2Credentials).toMatchObject([{ keyType, keyAlgorithm, keyCurve, keyValue: 'MIG' }])
})

test('what was locked wrongly never gets there', async () => {
  const { there, device, meet, ask } = await pair({ a: { name: 'A' } })
  const before = there.asked.length
  await device.set('a', { name: 'a right one' })
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle)
  const broken = vi.spyOn(crypto.subtle, 'encrypt').mockImplementation((how, key, bytes) => {
    const text = String.fromCharCode(...bytes as Uint8Array)
    // what the device notes for itself goes nowhere
    return encrypt(how, key, text.includes('"ours"') ? bytes : Uint8Array.from(text.replace('right', 'wrong'), (letter) => letter.charCodeAt(0)))
  })
  const met = await meet().finally(() => broken.mockRestore())
  expect(met).toEqual({ ...DONE, stuck: { a: 'Bitwarden cannot hold this item' } })
  expect(await meet(), 'nothing of it has changed').toEqual(met)
  expect(there.asked.slice(before).filter((asked) => !asked.startsWith('GET'))).toEqual([])
  expect(await ask()).toEqual(DONE)
  await settle(there, { meet })
  expect((await there.list())[0]!.name).toBe('a right one')
})

test('the last five passwords stay in the history there', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', password: 'p0' } })
  for (let at = 1; at < 8; at += 1) {
    await device.set('a', { password: `p${at}` })
    await meet()
  }
  expect((await there.list())[0]).toMatchObject({ login: { password: 'p7' }, passwordHistory: ['p6', 'p5', 'p4', 'p3', 'p2'].map((password) => ({ password })) })
})

test('what is deleted on one side goes to the trash of the other, and nothing is ever deleted for good there', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A' }, b: { name: 'B' }, c: { name: 'C' }, d: { name: 'D' } })
  const names = async () => [(await there.list()).map(({ name }) => name).join(''), (await there.list(true)).map(({ name }) => name).join('')]
  const here = async () => [Object.keys(await shows(device)).join(''), Object.keys(await shows(device, true)).join('')]
  const idOf = async (name: string) => [...(await there.list()), ...(await there.list(true))].find((item) => item.name === name)!.id
  await device.remove('a')
  there.trash(await idOf('B'))
  await meet()
  expect([await here(), await names()]).toEqual([['cd', 'ab'], ['CD', 'AB']])
  await device.restore('b')
  there.untrash(await idOf('A'))
  await meet()
  expect([await here(), await names()]).toEqual([['abcd', ''], ['ABCD', '']])

  await device.remove('a')
  await device.erase('a')
  await device.erase('b')
  there.erase(await idOf('C'))
  await meet()
  expect([await here(), await names()]).toEqual([['d', 'c'], ['D', 'AB']])
  expect(there.asked.filter((asked) => asked.startsWith('DELETE'))).toEqual([])
  await device.restore('c')
  await meet()
  expect([await here(), await names()], 'it is made once more').toEqual([['cd', ''], ['CD', 'AB']])
  await settle(there, { meet })
  there.erase(await idOf('A'), await idOf('B'))
  await settle(there, { meet })
  expect([await here(), await names()]).toEqual([['cd', ''], ['CD', '']])
})

test('what somebody brings back or changes here is made once more there, when it was deleted there for good meanwhile', async () => {
  const counts = { credentialId: crypto.randomUUID(), ...PASSKEY, userName: 'ada', counter: '7', creationDate: '2026-12-01T00:00:00.000Z' }
  const { there, device, meet } = await pair({ a: { name: 'A', password: 'a' }, b: { name: 'B' }, c: { name: 'C', [`passkey ${counts.credentialId}`]: counts } })
  await device.remove('a')
  await meet()
  there.emptyTrash()
  await device.restore('a')
  expect(await meet()).toEqual(DONE)
  expect([Object.keys(await shows(device)).join(''), (await there.list()).map(({ name }) => name).join('')]).toEqual(['abc', 'ABC'])

  const idOf = async (name: string) => (await there.list()).find((item) => item.name === name)!.id
  await device.set('b', { notes: 'typed here' })
  there.erase(await idOf('B'), await idOf('C'))
  await meet()
  expect(await shows(device), 'nobody touched the other one here, whose passkey counts by the clock').toMatchObject({ a: {}, b: { notes: 'typed here' } })
  expect([Object.keys(await shows(device, true)), (await there.list()).map(({ name }) => name).join('')]).toEqual([['c'], 'AB'])
  await settle(there, { meet })
})

test('two changes of one item both stay, and of one field the later one', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', username: 'ada', password: 'first', notes: 'n' } })
  const [{ id }] = await there.list() as [{ id: string }]
  await device.set('a', { username: 'from here', password: 'the earlier one' })
  await there.edit(id, ({ login }) => ({ notes: 'from there', login: { ...login, password: 'the later one' } }))
  await meet()
  expect((await shows(device)).a).toEqual({ name: 'A', username: 'from here', password: 'the later one', notes: 'from there' })
  expect((await there.list())[0]).toMatchObject({ notes: 'from there', login: { username: 'from here', password: 'the later one' } })
  expect((await device.earlier('a')).filter(({ field }) => field === 'password').map(({ value }) => value)).toEqual(['the earlier one', 'first'])

  await there.edit(id, ({ login }) => ({ login: { ...login, password: 'the earlier one there' } }))
  await device.set('a', { password: 'the later one here' })
  await meet()
  expect((await shows(device)).a).toMatchObject({ password: 'the later one here' })
  expect((await there.list())[0]).toMatchObject({ login: { password: 'the later one here' } })
  expect((await device.earlier('a')).map(({ value }) => value), 'what it took the place of there is kept here').toContain('the earlier one there')
  await settle(there, { meet })
})

test('a value from before counts as new when somebody puts it back', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', password: 'first', favourite: true, folder: 'One' } })
  const [{ id, folderId }] = await there.list() as [{ id: string, folderId: string }]
  const two = await there.addFolder('Two')
  for (const [favourite, folder, to] of [[false, 'Two', two], [true, 'One', folderId], [false, undefined, null]] as const) {
    // neither of them is a new moment of the item
    there.star(id, favourite, to)
    await meet()
    expect((await shows(device)).a).toEqual({ name: 'A', password: 'first', ...(favourite && { favourite }), ...(folder && { folder }) })
  }
  await device.set('a', { password: 'second' })
  await meet()
  await there.edit(id, ({ login }) => ({ login: { ...login, password: 'first' } }))
  await meet()
  expect((await shows(device)).a.password).toBe('first')
  await settle(there, { meet })
})

test('a change that could not be sent outlives a later change of something else there', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', username: 'ada', password: 'first' } })
  const [{ id }] = await there.list() as [{ id: string }]
  there.trouble = () => 'away'
  await device.set('a', { password: 'from here' })
  await expect(meet()).rejects.toThrow('silent')
  there.trouble = undefined
  await there.edit(id, ({ login }) => ({ login: { ...login, username: 'from there' } }))
  await meet()
  expect((await shows(device)).a).toMatchObject({ username: 'from there', password: 'from here' })
  expect((await there.list())[0]).toMatchObject({ login: { username: 'from there', password: 'from here' } })
})

test('a folder with many items gets its new name in a few requests', async () => {
  const { there, device, meet } = await pair(Object.fromEntries(Array.from({ length: 30 }, (_, at) => [`i${at}`, { name: `I${at}`, folder: 'Work' }])))
  const before = there.asked.length
  await device.setFolder('Office', 'Work')
  expect(await meet(), 'nobody is asked about that').toEqual(DONE)
  expect(there.asked.slice(before).map((asked) => asked.replace(/[\da-f-]{36}/, 'id'))).toEqual(['GET /accounts/revision-date', 'GET /sync', 'POST /folders', 'PUT /ciphers/move', 'DELETE /folders/id'])
  expect(new Set((await there.list()).map(({ folder }) => folder))).toEqual(new Set(['Office']))
  await there.renameFolder([...there.folders.keys()][0]!, 'Work again')
  expect(await meet()).toEqual(DONE)
  expect(await device.folders()).toEqual(['Work again'])
  await device.setFolder(undefined, 'Work again')
  await device.setFolder('Empty')
  await meet()
  expect([await there.folderNames(), (await there.list()).filter(({ folder }) => folder).length]).toEqual([['Empty'], 0])
  there.dropFolder([...there.folders.keys()][0]!)
  await there.addFolder('Theirs')
  await meet()
  expect(await device.folders()).toEqual(['Theirs'])
  await settle(there, { meet })
})

test('trouble on one side empties no other', async () => {
  const logins = Object.fromEntries(Array.from({ length: 30 }, (_, at) => [`i${at}`, { name: `I${at}`, password: 'p' }]))
  const { there, device, meet } = await pair(logins)
  const none = { made: 0, changed: 0, dropped: 0 }
  there.trouble = (asked) => (asked === 'GET /sync' ? new Response('{"object":"sync","profile":null,"ciphers":[],"folders":[]}') : undefined)
  await device.set('i1', { password: 'q' })
  await expect(meet(), 'an answer without an account').rejects.toThrow('silent')
  // and one that lacks many items
  const whole = there.items
  there.trouble = (asked) => {
    there.items = asked === 'GET /sync' ? new Map([...whole].slice(21)) : whole
    return undefined
  }
  expect(await meet(), 'the one that was changed would be made once more').toMatchObject({ state: 'asks', question: { here: { ...none, dropped: 20 }, there: { ...none, made: 1 } } })
  there.trouble = undefined
  there.items = whole
  await meet()
  expect(await shows(device, true)).toEqual({})

  there.erase(...(await there.list()).slice(0, 25).map(({ id }) => id))
  expect(await meet()).toMatchObject({ state: 'asks', question: { here: { ...none, dropped: 25 } } })
  expect(Object.keys(await shows(device))).toHaveLength(30)
  expect(await meet(true)).toMatchObject({ state: 'done' })
  expect([Object.keys(await shows(device)).length, Object.keys(await shows(device, true)).length, (await there.list()).length]).toEqual([5, 25, 5])

  for (const id of Object.keys(await shows(device, true))) await device.restore(id)
  expect(await meet(), 'what is new is no danger').toMatchObject({ state: 'done' })
  expect(await there.list()).toHaveLength(30)
  for (const id of Object.keys(logins)) await device.set(id, { password: 'broken' })
  expect(await meet()).toMatchObject({ state: 'asks', question: { there: { ...none, changed: 30 } } })
  for (const id of Object.keys(logins)) await device.remove(id)
  expect(await meet()).toMatchObject({ state: 'asks', question: { there: { ...none, dropped: 30 } } })
  expect((await there.list()).filter(({ login }) => login.password === 'broken')).toHaveLength(0)
})

test('what belongs to others, or does not open, stays as it is and comes in nowhere', async () => {
  const there = await bitwarden(tick)
  const add = async (name: string, isWhole = isNew) => there.items.get(await there.add({ ...LOGIN, name }, { isWhole }))!
  const [shared, broken, later, half] = [await add('Shared'), await add('Broken'), await add('In a later form', true), await add('Only half of it came')]
  shared.organizationId = crypto.randomUUID()
  if (isNew) broken.data = shared.data
  else broken.login.password = shared.login.password
  later.data = later.data.replace('"format_version":1', '"format_version":2')
  half.partialData = '{}'
  const before = structuredClone([...there.items.values()])
  // somebody has imported them from a file
  const { sign, meet, agree, device } = connect(there, await begin({ [shared.id]: { name: 'Shared', password: 'another' }, mine: { name: 'Mine' } }))
  await sign()
  expect(await meet()).toMatchObject({ state: 'asks', question: { both: 0, here: { made: 0 }, there: { made: 1 } } })
  expect(await agree(), 'somebody hears of it').toEqual({ state: 'done', stuck: { [shared.id]: 'Shared in Bitwarden, or in a form that Vault cannot read' }, apart: 3 })
  await device.remove(shared.id)
  expect(await meet()).toEqual({ ...DONE, apart: 3 })
  expect(Object.keys(await shows(device))).toEqual(['mine'])
  expect([...there.items.values()].slice(0, 4)).toEqual(before)
  expect(there.items.size).toBe(5)
})

test('a folder whose name does not open stays as it is, and so does where its items lie', async () => {
  const [there, other] = [await bitwarden(tick), await bitwarden(tick)]
  const id = await other.addFolder('Lost')
  const lost = other.folders.get(id)!
  there.folders.set(id, lost)
  await there.addFolder('Work')
  const item = await there.add({ ...LOGIN, folderId: id })
  const { sign, meet, agree, device } = connect(there, await begin())
  await sign()
  await agree()
  await device.set(item, { password: 'second' })
  expect(await meet()).toEqual(DONE)
  expect([(await shows(device))[item].password, await device.folders()]).toEqual(['second', ['Work']])
  expect([there.folders.get(id), there.items.get(item)!.folderId]).toEqual([lost, id])
})

test('one item that the account does not take stops no other, and is not sent again before it changes', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A' }, b: { name: 'B' } })
  const tooLong = 'x'.repeat(isNew ? 400_000 : 10_000)
  const why = isNew ? 'The field Data must be a string with a maximum length of 500000.' : 'The field Notes exceeds the maximum encrypted value length of 10000 characters.'
  const stuck = { a: why, long: why }
  await device.set('a', { notes: tooLong })
  await device.set('long', { name: 'Long', notes: tooLong })
  await device.set('b', { notes: 'short' })
  expect(await meet()).toEqual({ ...DONE, stuck })
  expect((await there.list()).map(({ name, notes }) => [name, notes])).toEqual([['A', null], ['B', 'short']])
  const before = there.asked.length
  await device.set('b', { notes: 'shorter' })
  expect(await meet()).toEqual({ ...DONE, stuck })
  expect(there.asked.slice(before).filter((asked) => !asked.startsWith('GET'))).toHaveLength(1)
  expect(await meet()).toEqual({ ...DONE, stuck })
  await device.set('a', { username: 'ada' })
  await device.set('long', { username: 'ada' })
  expect(await meet(), 'another field is no reason to forget it').toEqual({ ...DONE, stuck })
  await device.set('a', { notes: 'x' })
  await device.set('long', { notes: 'x' })
  expect(await meet()).toEqual(DONE)
  expect((await there.list()).map(({ name, notes }) => [name, notes])).toEqual([['A', 'x'], ['B', 'shorter'], ['Long', 'x']])
  await settle(there, { meet })
  // and it is no other one because it went to the trash there
  await device.set('a', { notes: tooLong })
  await device.remove('a')
  await meet()
  expect(await meet()).toEqual({ ...DONE, stuck: { a: why } })
  const last = there.asked.length
  expect(await meet()).toEqual({ ...DONE, stuck: { a: why } })
  expect(there.asked.slice(last).filter((asked) => !asked.startsWith('GET'))).toEqual([])
})

test('whoever was quicker there is not written over', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', username: 'ada', password: 'first' } })
  const [{ id }] = await there.list() as [{ id: string }]
  await device.set('a', { password: 'from here' })
  // between our look and our change
  let edits = 0
  there.trouble = (asked) => {
    if (asked.startsWith('PUT') && !edits++) Object.assign(there.items.get(id)!, { revisionDate: new Date(tick() + 5000).toISOString(), favorite: true })
    return undefined
  }
  expect(await meet()).toEqual(DONE)
  expect((await there.list())[0]).toMatchObject({ favorite: true, login: { password: 'first' } })
  await meet()
  expect((await there.list())[0]).toMatchObject({ favorite: true, login: { password: 'from here' } })
  expect((await shows(device)).a).toMatchObject({ favourite: true, password: 'from here' })
  await settle(there, { meet })
})

test('the main password stays here, one sign-in lasts an hour, and each refusal says why', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A' } })
  await device.set('a', { name: 'B' })
  await meet()
  expect(there.signIns).toBe(1)
  there.tokens.clear()
  await meet()
  expect(there.signIns, 'a token that counts no more').toBe(2)
  clock.now += 3_600_000
  await meet()
  expect(there.signIns).toBe(3)
  expect(JSON.stringify(there.sent)).not.toContain(PASSWORD)

  await device.set('a', { name: 'C' })
  there.trouble = () => new Response('', { status: 429 })
  await expect(meet()).rejects.toMatchObject({ why: 'silent' })
  there.trouble = undefined
  await there.changePassword('another main password')
  await expect(meet()).rejects.toMatchObject({ why: 'password' })
  await device.set(BITWARDEN, { password: 'another main password' })
  await meet()
  expect((await there.list())[0]!.name).toBe('C')
  there.secret = 'a new one'
  there.tokens.clear()
  await expect(meet()).rejects.toMatchObject({ why: 'signed out' })
})

test('a server that never answers is not reached', async () => {
  const { there, meet } = await pair()
  const late = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const control = new AbortController()
    setTimeout(() => control.abort(), 5)
    return control.signal
  })
  vi.stubGlobal('fetch', (_: string, { signal }: RequestInit) => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason))))
  await expect(meet()).rejects.toThrow('silent')
  expect(late).toHaveBeenCalledWith(60_000)
  late.mockRestore()
  vi.stubGlobal('fetch', there.fetch)
  expect(await meet()).toEqual(DONE)
})

test('an account without a main password says so', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A' } })
  await device.set('a', { name: 'B' })
  const sync = { profile: { id: crypto.randomUUID() }, ciphers: [], folders: [], userDecryption: { masterPasswordUnlock: null } }
  there.trouble = (asked) => (asked === 'GET /sync' ? new Response(JSON.stringify(sync)) : undefined)
  await expect(meet()).rejects.toMatchObject({ why: 'empty' })
  there.trouble = undefined
  await settle(there, { meet })
})

test('an account in a form that came later is left alone', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', folder: 'Work' } })
  await device.set('a', { name: 'B' })
  const [before, [work]] = [there.asked.length, [...there.folders]]
  there.version = 3
  await expect(meet()).rejects.toMatchObject({ why: 'newer' })
  there.version = undefined
  there.folders.set(work![0], '9.AAAA')
  await expect(meet(), 'each folder would be gone').rejects.toMatchObject({ why: 'newer' })
  there.folders.set(...work!)
  there.locked = await (await mainKey(PASSWORD, 'ada@mail.example', { kdfType: 0, iterations: 5000 })).lock(random(32))
  await expect(meet()).rejects.toMatchObject({ why: 'newer' })
  expect(there.asked.slice(before).filter((asked) => !asked.startsWith('GET'))).toEqual([])
})

test('what another device has just taken there is no new item, once FKN was heard', async () => {
  const fkn = account()
  const { there, device, meet } = await pair({ a: { name: 'A' } })
  await device.sync(fkn.fkn, null)
  const window = computer().window()
  await window.unlockFrom(fkn.fkn, MAIN)
  let heard = 0
  const other = connect(there, window, async () => (heard += 1, window.sync(fkn.fkn)))
  await other.meet()
  await other.meet()
  expect(heard, 'only before both are compared').toBe(1)
  await device.set('b', { name: 'B' })
  await meet()
  await device.sync(fkn.fkn)
  const before = there.asked.length
  await other.meet()
  expect([heard, Object.keys((await window.whole()).items).sort()]).toEqual([2, ['a', 'b', BITWARDEN]])
  expect(there.asked.slice(before).filter((asked) => !asked.startsWith('GET'))).toEqual([])
})

test('what another device threw away before somebody took it back there stays, also for a device that hears of both at once', async () => {
  const fkn = account()
  const first = await pair({ a: { name: 'A' } })
  await first.device.sync(fkn.fkn, null)
  const window = computer().window()
  await window.unlockFrom(fkn.fkn, MAIN)
  const second = connect(first.there, window, async () => window.sync(fkn.fkn))
  await settle(first.there, second)
  await first.device.remove('a')
  await first.meet()
  await first.device.sync(fkn.fkn)
  first.there.untrash([...first.there.items.keys()][0]!)
  await settle(first.there, second)
  expect([await shows(window), (await first.there.list()).map(({ name }) => name)]).toEqual([{ a: { name: 'A' } }, ['A']])
})

test('what another device took there and what came in from there are one item, and the one that somebody typed stays', async () => {
  const fkn = account()
  const { there, device, meet } = await pair()
  await device.sync(fkn.fkn, null)
  const other = connect(there, computer().window())
  await other.device.unlockFrom(fkn.fkn, MAIN)
  await device.set('typed', { name: 'B', password: 'first' })
  await device.set('typed', { password: 'second' })
  await meet()
  // it looks before it hears of that from FKN, and takes it for an item of Bitwarden
  await other.meet()
  expect(Object.keys(await shows(other.device))).toEqual([(await there.list())[0]!.id])
  for (const one of [device, other.device, device]) await one.sync(fkn.fkn)
  for (const one of [other, { device, meet }]) {
    await one.meet()
    expect(Object.keys(await shows(one.device))).toEqual(['typed'])
  }
  expect((await device.earlier('typed')).map(({ value }) => value)).toEqual(['first'])
  expect((await there.list()).map(({ name }) => name)).toEqual(['B'])
  expect(await there.list(true)).toEqual([])
})

test('what was noted outlives a sync with FKN', async () => {
  const fkn = account()
  const { there, device, meet } = await pair({ a: { name: 'A' }, b: { name: 'B' } })
  await device.sync(fkn.fkn, null)
  const other = computer().window()
  await other.unlockFrom(fkn.fkn, MAIN)
  await other.set('c', { name: 'C' })
  await other.sync(fkn.fkn)
  await device.sync(fkn.fkn)
  there.erase((await there.list())[0]!.id)
  await meet()
  expect([Object.keys(await shows(device)), Object.keys(await shows(device, true))]).toEqual([['b', 'c'], ['a']])
})

test('what was noted of a connection counts for that one alone', async () => {
  const fkn = account()
  const { there, device, sign, agree } = await pair({ a: { name: 'A' }, b: { name: 'B' } })
  await device.sync(fkn.fkn, null)
  const other = connect(there, computer().window())
  await other.device.unlockFrom(fkn.fkn, MAIN)
  await other.meet()
  // the other device is away while the person ends it here, and begins anew
  await device.erase(BITWARDEN)
  await sign()
  await agree()
  await device.sync(fkn.fkn)
  await other.device.sync(fkn.fkn)
  await there.edit((await there.list())[0]!.id, () => ({ name: 'A2' }))
  await other.meet()
  expect(Object.values(await shows(other.device)).map(({ name }) => name).sort()).toEqual(['A2', 'B'])
  expect((await there.list()).map(({ name }) => name)).toEqual(['A2', 'B'])

  // and with an account that has nothing in it
  const empty = await bitwarden(tick)
  const next = connect(empty, device)
  await other.device.sync(fkn.fkn)
  await device.sync(fkn.fkn)
  await device.erase(BITWARDEN)
  await next.sign()
  await next.agree()
  await device.sync(fkn.fkn)
  await other.device.sync(fkn.fkn)
  await connect(empty, other.device).meet()
  expect(Object.values(await shows(other.device)).map(({ name }) => name).sort()).toEqual(['A2', 'B'])
  expect((await empty.list()).map(({ name }) => name)).toEqual(['A2', 'B'])
})

test('an item that is shared there for a while goes on where it was, with what changed meanwhile', async () => {
  const { there, device, meet } = await pair({ a: { type: 'login', name: 'A', username: 'ada', password: 'first' } })
  await meet()
  const raw = [...there.items.values()][0]!
  Object.assign(raw, { organizationId: crypto.randomUUID() })
  there.revision = tick()
  await device.set('a', { password: 'second' })
  expect((await meet() as { stuck: object }).stuck).toHaveProperty('a')
  expect((await there.list())[0]!.login.password).toBe('first')
  Object.assign(raw, { organizationId: null })
  await there.edit(raw.id, ({ login }) => ({ login: { ...login, username: 'eve' } }))
  expect(await meet()).toEqual(DONE)
  expect((await there.list())[0]!.login).toMatchObject({ username: 'eve', password: 'second' })
  expect((await shows(device)).a).toMatchObject({ username: 'eve', password: 'second' })
})

test('one text or folder that cannot get there stops no other', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A' } })
  const long = 'f'.repeat(1000)
  await device.set('b', { name: 'B', notes: '\uFEFFas Windows begins a text' })
  await device.set('c', { name: 'C', notes: 'half a sign \uD83D' })
  await device.set('d', { name: 'D', folder: long })
  await device.set('e', { name: 'E', folder: 'Work' })
  const stuck = { c: 'Bitwarden cannot hold this item' }
  expect(await meet()).toEqual({ ...DONE, stuck })
  expect(await meet()).toEqual({ ...DONE, stuck })
  expect((await there.list()).map(({ name, notes, folder }) => [name, notes ?? undefined, folder])).toEqual([
    ['A', undefined, undefined], ['B', '\uFEFFas Windows begins a text', undefined], ['D', undefined, undefined], ['E', undefined, 'Work'],
  ])
  await device.set('a', { folder: long })
  for (let round = 0; round < 3; round += 1) expect(await meet()).toEqual({ ...DONE, stuck })
  const now = await shows(device)
  expect([now.a.folder, now.d.folder], 'nothing of it is lost here').toEqual([long, long])
})

test('whatever says yes or no in between is no word of Bitwarden about an item', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', password: 'p' }, b: { name: 'B' }, c: { name: 'C' }, d: { name: 'D', folder: 'F' } })
  let folder = 'F'
  for (const [status, page] of [[200, '<html>Blocked by the filter of a company</html>'], [400, '{"blocked":"by the filter of a company"}']] as const) {
    for (const on of [/^POST .ciphers/, /^PUT .ciphers.[^/]{36}/, /^PUT .ciphers.delete/, /^PUT .ciphers.restore/, /^POST .folders/, /^PUT .ciphers.move/, /^DELETE .folders/]) {
      const name = `${status} ${on}`
      await device.set(name, { name })
      await device.set('a', { password: name })
      const { deleted } = (await device.list()).find(({ id }) => id === 'b')!
      for (const [id, isGone] of [['b', deleted], ['c', !deleted]] as const) await (isGone ? device.restore(id) : device.remove(id))
      await device.setFolder(name, folder)
      folder = name
      let asked = 0
      there.trouble = (now) => (on.test(now) && !(asked++) ? new Response(page, { status }) : undefined)
      await expect(meet(), name).rejects.toMatchObject({ why: 'silent' })
      there.trouble = undefined
      expect(await meet(), name).toEqual(DONE)
      const ours = Object.values(await shows(device)).map((item) => [item.name, item.password, item.folder]).sort()
      expect((await there.list()).map((item) => [item.name, item.login?.password, item.folder]).sort(), name).toEqual(ours)
      expect([(await there.list(true)).map((item) => item.name), await there.folderNames()], name).toEqual([[deleted ? 'C' : 'B'], [name]])
    }
  }
}, 20_000)

test('an item that becomes another kind stays there as it is until the new one is taken', async () => {
  const [publicKey, privateKey] = [{ name: 'Public key', value: 'ssh-rsa A', hidden: false }, { name: 'Private key', value: 'P', hidden: true }]
  const { there, device, meet } = await pair({ key: { type: 'sshKey', name: 'Key', 'line 0 publicKey': publicKey } })
  await device.set('key', { 'line 0 privateKey': privateKey, notes: 'x'.repeat(isNew ? 400_000 : 10_000) })
  for (let round = 0; round < 2; round += 1) expect((await meet() as { stuck: object }).stuck).toHaveProperty('key')
  expect([Object.keys(await shows(device)), (await there.list()).map(({ name, type }) => [name, type]), await there.list(true)]).toEqual([['key'], [['Key', 2]], []])
  await device.set('key', { notes: null })
  await settle(there, { meet })
  expect([(await there.list()).map(({ name, type }) => [name, type]), (await there.list(true)).map(({ type }) => type)]).toEqual([[['Key', 5]], [2]])
  expect(Object.keys(await shows(device))).toEqual(['key'])
})

test('an item that becomes another kind and goes to the trash at once lies in the trash there', async () => {
  const [publicKey, privateKey] = [{ name: 'Public key', value: 'ssh-rsa A', hidden: false }, { name: 'Private key', value: 'P', hidden: true }]
  const { there, device, meet } = await pair({ key: { type: 'sshKey', name: 'Key', 'line 0 publicKey': publicKey } })
  await device.set('key', { 'line 0 privateKey': privateKey })
  await device.remove('key')
  expect(await meet()).toEqual(DONE)
  await settle(there, { meet })
  expect([await there.list(), (await there.list(true)).map(({ type }) => type).sort()]).toEqual([[], [2, 5]])
  await device.restore('key')
  await settle(there, { meet })
  expect([(await there.list()).map(({ name, type }) => [name, type]), Object.keys(await shows(device))]).toEqual([[['Key', 5]], ['key']])
})

test('an item that is missing in one answer is asked for before anything of it goes to the trash', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A' }, b: { name: 'B' } })
  await meet()
  const [id] = there.items.keys()
  // a server that leaves out what it thinks nobody here knows
  const whole = there.items
  there.trouble = (asked) => {
    there.items = asked === 'GET /sync' ? new Map([...whole].filter(([other]) => other !== id)) : whole
    return undefined
  }
  await device.set('b', { notes: 'n' })
  expect(await meet()).toEqual(DONE)
  await device.set('a', { notes: 'n' })
  expect(await meet()).toEqual(DONE)
  there.trouble = undefined
  there.items = whole
  await settle(there, { meet })
  expect([Object.keys(await shows(device)), (await there.list()).map(({ name, notes }) => [name, notes])]).toEqual([['a', 'b'], [['A', 'n'], ['B', 'n']]])
})

test('an item that Vault made there is known again, whatever became of the answer and of the connection', async () => {
  const { there, device, meet, sign, agree } = await pair({ one: { type: 'login', name: 'One', password: 'first' }, two: { type: 'login', name: 'Two', password: 'first' } })
  await device.set('new', { type: 'login', name: 'New', password: 'first' })
  there.trouble = (asked) => (asked === 'POST /ciphers' ? 'lost' : undefined)
  await expect(meet()).rejects.toThrow('silent')
  there.trouble = undefined
  await device.set('new', { password: 'second' })
  await meet()
  expect((await there.list()).map(({ name, login }) => [name, login.password])).toEqual([['New', 'second'], ['One', 'first'], ['Two', 'first']])

  // somebody ends it, goes on here and there, and begins anew
  await device.erase(BITWARDEN)
  await device.noteBitwarden()
  await device.set('one', { password: 'second' })
  await there.edit((await there.list())[2]!.id, ({ login }) => ({ login: { ...login, password: 'second' } }))
  await sign()
  expect(await meet()).toMatchObject({ question: { both: 3, here: { made: 0, changed: 1 }, there: { made: 0, changed: 1 } } })
  await agree()
  await settle(there, { meet })
  expect((await there.list()).map(({ name, login }) => [name, login.password])).toEqual([['New', 'second'], ['One', 'second'], ['Two', 'second']])
  expect(Object.keys(await shows(device)).sort()).toEqual(['new', 'one', 'two'])
})

test('what was deleted for good there and is made once more is known again, also without an answer', async () => {
  const { there, device, meet } = await pair({ a: { type: 'login', name: 'A', password: 'first' } })
  await device.set('a', { password: 'second' })
  there.erase(...there.items.keys())
  there.trouble = (asked) => (asked === 'POST /ciphers' ? 'lost' : undefined)
  await expect(meet()).rejects.toThrow('silent')
  there.trouble = undefined
  await there.edit([...there.items.keys()][0]!, () => ({ notes: 'from there' }))
  await settle(there, { meet })
  expect([await shows(device), (await there.list()).length]).toEqual([{ a: { type: 'login', name: 'A', password: 'second', notes: 'from there' } }, 1])
})

test('a copy that somebody makes there is an item of its own, also with the very same key', async () => {
  const { there, device, meet } = await pair({ a: { type: 'login', name: 'A', password: 'p' } })
  const [{ id }] = await there.list() as [{ id: string }]
  const copy = await there.copy(id)
  await settle(there, { meet })
  expect(await there.list(true)).toEqual([])
  expect(await shows(device)).toMatchObject({ a: { name: 'A' }, [copy]: { name: 'A - Clone' } })
  await there.edit(copy, ({ login }) => ({ login: { ...login, password: 'q' } }))
  await settle(there, { meet })
  expect(await shows(device)).toMatchObject({ a: { password: 'p' }, [copy]: { password: 'q' } })
})

test('what two devices send there at the same moment stays once', async () => {
  const fkn = account()
  const there = await bitwarden(tick)
  const logins = Object.fromEntries(Array.from({ length: 30 }, (_, at) => [`i${at}`, { type: 'login', name: `I${at}`, password: 'p' }]))
  const first = connect(there, await begin(logins))
  await first.sign()
  await first.device.set(BITWARDEN, { since: 1 })
  await first.device.sync(fkn.fkn, null)
  const window = computer().window()
  await window.unlockFrom(fkn.fkn, MAIN)
  const second = connect(there, window, async () => window.sync(fkn.fkn))
  let late: Promise<unknown> | undefined
  there.trouble = (asked) => {
    if (asked === 'POST /ciphers' && there.items.size === 10) late ??= second.meet()
    return undefined
  }
  await first.meet()
  await late
  there.trouble = undefined
  expect(there.items.size, 'both made some of them').toBeGreaterThan(30)
  for (const one of [first, second, first, second]) {
    await one.meet()
    await one.device.sync(fkn.fkn)
  }
  await settle(there, first, second)
  expect([new Set((await there.list()).map(({ name }) => name)).size, (await there.list()).length]).toEqual([30, 30])
  for (const { device } of [first, second]) expect([Object.keys(await shows(device)).length, await shows(device, true)]).toEqual([30, {}])
})

test('whoever sees one of them there twice and throws one away keeps the other', async () => {
  const { there, device, meet } = await pair({ a: { type: 'login', name: 'A', password: 'p' } })
  const [raw] = [...there.items.values()] as [{ id: string }]
  const id = crypto.randomUUID()
  there.items.set(id, { ...raw, id, creationDate: new Date(tick()).toISOString() })
  there.trash(raw.id)
  await settle(there, { meet })
  expect([Object.keys(await shows(device)), await shows(device, true), (await there.list()).map((item) => item.id)]).toEqual([['a'], {}, [id]])
})

test('what somebody puts back stays, also when the look before that broke off', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', password: 'first' }, b: { name: 'B' }, c: { name: 'C' }, d: { name: 'D', password: 'first' } })
  const [a, b, c, d] = [...there.items.keys()] as [string, string, string, string]
  const isBack = async (why: string) => {
    await settle(there, { meet })
    expect([Object.values(await shows(device)).map(({ name, password }) => [name, password]), await shows(device, true)], why).toEqual([[['A', 'first'], ['B', undefined], ['C', undefined], ['D', 'first']], {}])
    expect((await there.list()).map(({ name, login }) => [name, login?.password ?? undefined]), why).toEqual([['A', 'first'], ['B', undefined], ['C', undefined], ['D', 'first']])
  }
  // what came in is in the vault, and the browser has stopped before any of that was noted
  await there.edit(a, ({ login }) => ({ login: { ...login, password: 'refused by the website' } }))
  there.trash(b)
  there.erase(c)
  const stopped = { ...device, noteBitwarden: () => Promise.reject(new Unreached('shut')) }
  await expect(connect(there, stopped).meet()).rejects.toThrow('shut')
  expect([(await shows(device)).a.password, Object.keys(await shows(device, true))]).toEqual(['refused by the website', ['b', 'c']])
  await device.set('a', { password: 'first' })
  await device.restore('b')
  await device.restore('c')
  await isBack('it came from there')

  // it got there, and the answer was lost
  for (const [change, back] of [[() => device.set('a', { password: 'refused by the website' }), () => device.set('a', { password: 'first' })], [() => device.remove('b'), () => device.restore('b')]] as const) {
    await change()
    there.trouble = (asked) => (asked.startsWith('PUT') ? 'lost' : undefined)
    await expect(meet()).rejects.toThrow('silent')
    there.trouble = undefined
    await back()
    await isBack('it went there')
  }

  // and somebody puts it back there, while a change of the same item waits here
  for (const kind of ['away', 'stopped'] as const) {
    await there.edit(d, ({ login }) => ({ login: { ...login, password: 'refused by the website' } }))
    await device.set('d', { notes: kind })
    await new Promise<void>((stop) => {
      there.trouble = (asked) => {
        if (!asked.startsWith('PUT')) return undefined
        setTimeout(stop)
        return kind
      }
      void meet().catch(() => {})
    })
    there.trouble = undefined
    await there.edit(d, ({ login }) => ({ login: { ...login, password: 'first' } }))
    await isBack(`it was put back there, ${kind}`)
    expect((await there.list())[3]).toMatchObject({ notes: kind })
  }
})

test('what got there without an answer does not come back over what somebody typed here since', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', password: 'first' } })
  await device.set('a', { password: 'second' })
  there.trouble = (asked) => (asked.startsWith('PUT') ? 'lost' : undefined)
  await expect(meet()).rejects.toThrow('silent')
  there.trouble = undefined
  await device.set('a', { password: 'third' })
  await there.edit([...there.items.keys()][0]!, () => ({ notes: 'later than that' }))
  await settle(there, { meet })
  expect((await shows(device)).a).toMatchObject({ password: 'third', notes: 'later than that' })
  expect(await there.list()).toMatchObject([{ notes: 'later than that', login: { password: 'third' } }])
})

test('what comes back from the trash with a change is done in one look, and takes in what somebody has changed there meanwhile', async () => {
  const { there, device, meet } = await pair({ a: { type: 'login', name: 'A', folder: 'Work' }, b: { name: 'B', folder: 'Work' } })
  const [id] = [...there.items.keys()] as [string]
  const writes = () => there.asked.filter((asked) => !asked.startsWith('GET')).length
  for (const isTouched of [false, true]) {
    await device.remove('a')
    await settle(there, { meet })
    const raw = { ...there.items.get(id)! }
    await there.edit(id, () => ({ notes: 'from there' }))
    const touched = there.items.get(id)!
    there.items.set(id, raw)
    await device.restore('a')
    await device.set('a', { password: isTouched ? 'second' : 'first' })
    there.trouble = (asked) => {
      if (isTouched && asked === `GET /ciphers/${id}`) there.items.set(id, { ...touched, deletedDate: null, revisionDate: new Date(tick()).toISOString() })
      return undefined
    }
    const before = writes()
    await meet()
    if (!isTouched) expect([writes() - before, await there.list(true)], 'out of the trash, and changed').toEqual([2, []])
    there.trouble = undefined
    await settle(there, { meet })
    expect((await shows(device)).a).toEqual({ type: 'login', name: 'A', folder: 'Work', password: isTouched ? 'second' : 'first', ...(isTouched && { notes: 'from there' }) })
  }
})

test('whoever throws away one of two that are the same keeps the other', async () => {
  for (const which of ['the one from here', 'the one from the file', 'the one from here, and there']) {
    const { there, device, meet } = await pair({ mine: { type: 'login', name: 'Bank', username: 'ada', password: 'first' } })
    const [item] = await there.list() as [{ id: string }]
    await device.add(await readExport(encode(JSON.stringify({ encrypted: false, folders: [], items: [item] }))) as Record<string, Fields>)
    expect(Object.keys(await shows(device))).toHaveLength(2)
    await device.remove(which === 'the one from the file' ? item.id : 'mine')
    const isGone = which.endsWith('there')
    if (isGone) there.trash(item.id)
    await settle(there, { meet })
    expect([Object.keys(await shows(device)), Object.keys(await shows(device, true)), (await there.list()).length], which).toEqual(isGone ? [[], ['mine'], 0] : [['mine'], [], 1])
  }
})

test('what is erased here goes to the trash there, but not what somebody has taken back or changed there later', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A' }, b: { name: 'B' }, c: { name: 'C' }, d: { name: 'D' }, e: { name: 'E' } })
  const [a, b, c, , e] = [...there.items.keys()] as [string, string, string, string, string]
  await device.remove('a')
  await meet()
  await there.edit(c, () => ({ notes: 'before it was thrown away' }))
  for (const id of ['b', 'c', 'd', 'e']) await device.remove(id)
  for (const id of ['a', 'b', 'c', 'd', 'e']) await device.erase(id)
  // the last one is as it was, and only its moment says that somebody was there
  there.trash(e)
  there.untrash(a, e)
  await there.edit(b, () => ({ notes: 'after it was thrown away' }))
  await settle(there, { meet })
  expect(Object.values(await shows(device)).map(({ name, notes }) => [name, notes]).sort()).toEqual([['A', undefined], ['B', 'after it was thrown away'], ['E', undefined]])
  expect([(await there.list()).map(({ name }) => name), (await there.list(true)).map(({ name }) => name)]).toEqual([['A', 'B', 'E'], ['C', 'D']])
})

/** Two devices of one vault. Each hears what FKN has before it looks, and tells it after that. */
const two = async (logins: Record<string, Fields>) => {
  const fkn = account()
  const first = await pair(logins)
  await first.device.sync(fkn.fkn, null)
  const window = computer().window()
  await window.unlockFrom(fkn.fkn, MAIN)
  const both = [first.device, window].map((device) => {
    const own = connect(first.there, device, async () => device.sync(fkn.fkn))
    return { ...own, meet: async () => own.meet().finally(() => device.sync(fkn.fkn)) }
  }) as [typeof first, typeof first]
  await settle(first.there, ...both, ...both)
  return { fkn: fkn.fkn, there: first.there, first: both[0], second: both[1], id: [...first.there.items.keys()][0]! }
}

test('whoever takes an item back there last keeps it, also when a device has missed some of it', async () => {
  const isBack = async ({ there, first, second }: Awaited<ReturnType<typeof two>>) => {
    await settle(there, first, second, first)
    expect([await shows(first.device), await shows(second.device), (await there.list()).map(({ name }) => name)]).toEqual([{ a: { name: 'A' } }, { a: { name: 'A' } }, ['A']])
  }
  const toAndFro = await two({ a: { name: 'A' } })
  toAndFro.there.trash(toAndFro.id)
  await settle(toAndFro.there, toAndFro.first, toAndFro.second)
  for (const move of ['untrash', 'trash'] as const) {
    toAndFro.there[move](toAndFro.id)
    await toAndFro.first.meet()
  }
  toAndFro.there.untrash(toAndFro.id)
  await toAndFro.second.meet()
  await isBack(toAndFro)

  // and the last that this one knows of it is what it did there itself
  const own = await two({ a: { name: 'A' } })
  await own.first.device.remove('a')
  await settle(own.there, own.first, own.second)
  await own.first.device.restore('a')
  await own.first.meet()
  own.there.trash(own.id)
  await own.second.meet()
  own.there.untrash(own.id)
  await own.first.meet()
  await isBack(own)

  // and this one sees it for the first time, before FKN brings what the other one had done
  const late = await two({})
  const alone = connect(late.there, late.second.device)
  const id = await late.there.add({ type: 2, name: 'A', secureNote: { type: 0 } })
  await alone.meet()
  await alone.device.remove(id)
  await alone.meet()
  late.there.untrash(id)
  await late.first.meet()
  await late.second.device.sync(late.fkn)
  await settle(late.there, late.first, late.second)
  expect([await shows(late.first.device), await shows(late.second.device), (await late.there.list()).map(({ name }) => name)]).toEqual([{ [id]: { type: 'note', name: 'A' } }, { [id]: { type: 'note', name: 'A' } }, ['A']])
})

test('whoever takes an item back here keeps it, also when it gets another date in the trash there', async () => {
  const { fkn, there, first, second } = await two({ a: { type: 'login', name: 'A', password: 'first' } })
  const isBack = async (password: string) => {
    await settle(there, first, second, first)
    const a = { type: 'login', name: 'A', password }
    expect([await shows(first.device), await shows(second.device)]).toEqual([{ a }, { a }])
    expect(await there.list()).toMatchObject([{ name: 'A', login: { password } }])
  }
  await first.device.remove('a')
  await settle(there, first, second)
  await first.device.restore('a')
  // the account gets a new key, and their programs save everything once more
  await there.renew()
  await isBack('first')

  // a look takes a change there, and somebody takes the item back after it has read the vault
  await second.device.set('a', { password: 'second' })
  await first.device.remove('a')
  await first.meet()
  let back: Promise<unknown> | undefined
  there.trouble = (asked) => {
    if (asked.startsWith('GET /sync')) back ??= second.device.restore('a')
    return undefined
  }
  await second.meet()
  await back
  there.trouble = undefined
  await second.device.sync(fkn)
  await first.meet()
  await isBack('second')
})

test('what comes back after it was erased here is alive and whole, whatever another device had written meanwhile', async () => {
  const LINE = { name: 'PIN', value: '1234', hidden: true }
  const A = { type: 'login', name: 'A', username: 'ada', password: 'first', favourite: true, 'site https://a.example': true, 'line x': LINE }
  type Two = Awaited<ReturnType<typeof two>>
  const isWhole = async ({ there, first, second }: Two, why: string, more = {}) => {
    await settle(there, first)
    await settle(there, second, first)
    const { 'line x': _, ...others } = A
    for (const { device } of [first, second]) expect(Object.values(await shows(device)), why).toEqual([{ ...others, 'line 00 PIN': LINE, ...more }])
    expect(await there.list(), why).toMatchObject([{ favorite: true, login: { username: 'ada', password: 'first', uris: [{ uri: 'https://a.example' }] }, fields: [{ name: 'PIN', value: '1234' }], name: 'A', ...more }])
    expect(await shows(first.device, true), why).toEqual({})
  }
  /** The first one erases it, and nobody has told the second one yet. */
  const begun = async () => {
    const all = await two({ a: A })
    await all.first.device.remove('a')
    await all.first.meet()
    return all
  }

  const thrown = await begun()
  // a moment later, before it heard of that
  await thrown.second.device.remove('a')
  await thrown.first.device.erase('a')
  await thrown.second.meet()
  thrown.there.untrash(thrown.id)
  await isWhole(thrown, 'the other one had thrown it away, too')

  for (const isChanged of [false, true]) {
    const taken = await begun()
    await taken.second.meet()
    taken.there.untrash(taken.id)
    if (isChanged) await taken.there.edit(taken.id, () => ({ notes: 'from there' }))
    await taken.first.device.erase('a')
    await taken.second.meet()
    await taken.first.meet()
    await isWhole(taken, 'the other one had taken in that it is back', isChanged ? { notes: 'from there' } : {})
  }

  for (const isTold of [true, false]) {
    const typed = await (isTold ? begun() : two({ a: A }))
    if (!isTold) {
      for (let more = 0; more < 11; more += 1) await typed.first.device.set('a', { password: `${more}` })
      await typed.first.device.remove('a')
    }
    await typed.second.device.set('a', { notes: 'from the other one' })
    await typed.first.device.erase('a')
    await typed.second.device.sync(typed.fkn)
    await typed.first.meet()
    await isWhole(typed, `somebody wrote in it on the other one, ${isTold}`, { notes: 'from the other one' })
  }
})

test('a field that somebody takes away stays away, also in an item that was erased here once', async () => {
  const { there, device, meet } = await pair({ a: { type: 'login', name: 'A', password: 'p', 'line x': { name: 'PIN', value: '1234', hidden: true } } })
  const backup = (await device.backup())!
  await device.remove('a')
  await meet()
  await device.erase('a')
  await device.bringBack(backup)
  await settle(there, { meet })
  await device.set('a', { 'line x': null, password: null })
  await settle(there, { meet })
  expect([await shows(device), await there.list()]).toEqual([{ a: { type: 'login', name: 'A' } }, [expect.objectContaining({ name: 'A', fields: [], login: expect.objectContaining({ password: null }) })]])
})

test('a backup brings back what was erased here, also out of the trash there', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', password: 'p' } })
  const backup = (await device.backup())!
  await device.remove('a')
  await meet()
  await device.erase('a')
  await settle(there, { meet })
  await device.bringBack(backup)
  await settle(there, { meet })
  expect([await shows(device), (await there.list()).map(({ name }) => name), await there.list(true)]).toEqual([{ a: { name: 'A', password: 'p' } }, ['A'], []])
})

test('what an item was before it became another kind never takes the place of what it is', async () => {
  const [publicKey, privateKey] = [{ name: 'Public key', value: 'ssh-rsa A', hidden: false }, { name: 'Private key', value: 'P', hidden: true }]
  const { there, device, meet, sign, agree } = await pair({ here: { type: 'sshKey', name: 'From here', 'line 0 publicKey': publicKey } })
  const id = await there.add({ type: 2, name: 'From there', secureNote: { type: 0 } })
  await meet()
  await device.set('here', { 'line 0 privateKey': privateKey })
  await device.set(id, { type: 'login', password: 'p' })
  await settle(there, { meet })
  const kinds = async (isDeleted = false) => (await there.list(isDeleted)).map(({ name, type }) => [name, type])
  expect([await kinds(), await kinds(true)]).toEqual([[['From here', 5], ['From there', 1]], [['From here', 2], ['From there', 2]]])
  const before = await shows(device)
  // somebody ends the connection, and begins anew
  await device.erase(BITWARDEN)
  await device.noteBitwarden()
  await sign()
  expect(await meet()).toMatchObject({ question: { both: 2, here: { made: 0, changed: 0, dropped: 0 }, there: { made: 0, changed: 0, dropped: 0 } } })
  await agree()
  await settle(there, { meet })
  expect([await shows(device), await kinds()]).toEqual([before, [['From here', 5], ['From there', 1]]])
  // and deletes both for good there
  there.erase(...(await there.list()).map(({ id }) => id))
  await settle(there, { meet })
  expect([await shows(device), await shows(device, true), await kinds(), await kinds(true)]).toEqual([{}, before, [], [['From here', 2], ['From there', 2]]])
})

test('what an import made of an item before 28 December is the same there', async () => {
  const there = await bitwarden(tick)
  const card = await there.add({ type: 3, name: 'Card', card: { number: '4242' } })
  const login = await there.add({
    type: 1, name: 'Shop', reprompt: 1, login: { username: 'me', password: 'p', uris: [{ uri: 'https://shop.example', match: 3 }] },
    fields: [{ name: 'Newsletter', value: 'false', type: 2 }, { name: 'login_field', value: null, type: 3, linkedId: 100 }],
  })
  const { device, sign, agree, meet } = connect(there, await begin())
  await device.add({
    [card]: { name: 'Card', 'line 0 number': { name: 'Number', value: '4242', hidden: true }, bitwarden: { kind: 'card', type: 3 } },
    [login]: {
      name: 'Shop', username: 'me', password: 'p', 'site https://shop.example': true, 'line 00 Newsletter': { name: 'Newsletter', value: 'false', hidden: false },
      bitwarden: { reprompt: 1, rules: [{ match: 3, uri: 'https://shop.example' }], fields: [{ name: 'Newsletter', type: 2 }, { name: 'login_field', type: 3, linkedId: 100 }] },
    },
  })
  const before = await shows(device)
  await sign()
  const none = { made: 0, changed: 0, dropped: 0 }
  expect(await meet()).toMatchObject({ question: { both: 2, here: none, there: none } })
  await agree()
  await settle(there, { meet })
  expect([await shows(device), there.asked.filter((asked) => !asked.startsWith('GET'))]).toEqual([before, []])
  // and what somebody changes there stays so
  await there.edit(login, ({ login }) => ({ reprompt: 0, fields: [], login: { ...login, uris: [{ uri: 'https://shop.example', match: 1 }] } }))
  await settle(there, { meet })
  await device.set(login, { password: 'q' })
  await settle(there, { meet })
  expect((await shows(device))[login]).toEqual({ name: 'Shop', username: 'me', password: 'q', 'site https://shop.example': 'host' })
  expect((await there.list())[1]).toMatchObject({ reprompt: 0, login: { password: 'q', uris: [{ match: 1 }] } })
})

test('a file of that account that somebody imports once more makes no second item, and takes nothing back', async () => {
  const counts = { credentialId: crypto.randomUUID(), ...PASSKEY, userName: 'ada', counter: '0', creationDate: '2026-12-01T00:00:00.000Z', prf: 'c2VjcmV0' }
  for (const where of ['here', 'there']) {
    const { there, device, meet } = await pair({ mine: { type: 'login', name: 'Bank', username: 'ada', password: 'first', 'line k': { name: 'PIN', value: '1', hidden: true } } })
    const [{ id }] = await there.list() as [{ id: string }]
    const [item] = await there.list()
    const file = encode(JSON.stringify({ encrypted: false, folders: [], items: [item] }))
    await device.set('mine', { notes: 'typed later', [`passkey ${counts.credentialId}`]: counts })
    await meet()
    await device.add(await readExport(file) as Record<string, Fields>)
    await meet()
    expect(Object.keys(await shows(device))).toEqual(['mine'])
    if (where === 'here') await device.set('mine', { password: 'second' })
    else await there.edit(id, ({ login }) => ({ login: { ...login, password: 'second' } }))
    await settle(there, { meet })
    expect((await shows(device)).mine, where).toMatchObject({ password: 'second', notes: 'typed later', 'line k': { value: '1' }, [`passkey ${counts.credentialId}`]: { prf: 'c2VjcmV0' } })
    expect(await there.list()).toMatchObject([{ notes: 'typed later', fields: [{ name: 'PIN' }], login: { password: 'second', fido2Credentials: [{}] } }])
  }
})

test('a further field that an import brings once more is the one that is there', async () => {
  const there = await bitwarden(tick)
  const id = await there.add(LOGIN)
  const { device, sign, agree, meet } = connect(there, await begin())
  await sign()
  await agree()
  await device.set(id, { 'line k': { name: 'PIN', value: '1234', hidden: true } })
  await meet()
  await device.add(await readExport(encode(JSON.stringify({ encrypted: false, folders: [], items: await there.list() }))) as Record<string, Fields>)
  await settle(there, { meet })
  expect(Object.keys((await shows(device))[id]).filter((name) => name.startsWith('line'))).toEqual(['line k'])
  expect((await there.list())[0]!.fields).toHaveLength(1)
})

test('what is imported there once more, with new ids, is no new item', async () => {
  const passkey = { credentialId: crypto.randomUUID(), ...PASSKEY, userName: 'ada', counter: '0', creationDate: '2026-12-01T00:00:00.000Z', prf: 'c2VjcmV0' }
  const { there, device, meet } = await pair({ a: { type: 'login', name: 'A', password: 'first', [`passkey ${passkey.credentialId}`]: passkey } })
  await device.set('a', { password: 'second' })
  await meet()
  const [{ id, creationDate: _, revisionDate: __, deletedDate: ___, folder: ____, ...rest }] = await there.list() as [{ id: string } & Record<string, unknown>]
  there.erase(id)
  await there.add(rest)
  await settle(there, { meet })
  expect(await shows(device)).toMatchObject({ a: { password: 'second', [`passkey ${passkey.credentialId}`]: { prf: 'c2VjcmV0' } } })
  expect([Object.keys(await shows(device)), await shows(device, true), (await device.earlier('a')).map(({ value }) => value)]).toEqual([['a'], {}, ['first']])
})

test('a field keeps its value when another one gets the label that it had', async () => {
  const field = (name: string, value: string) => ({ type: 0, name, value })
  const values = (item: any) => item.fields.map(({ name, value }: any) => `${name} ${value}`).sort()
  for (const [before, change, more, after] of [
    [[field('PIN', '1')], { 'line 00 PIN': { name: 'Old PIN', value: '1', hidden: false } }, field('PIN', '2'), ['Old PIN 1', 'PIN 2']],
    [[field('Code', '1'), field('Code', '2')], { 'line 00 Code': null }, field('Code', '3'), ['Code 2', 'Code 3']],
  ] as const) {
    const { there, device, meet } = await pair()
    const id = await there.add({ ...LOGIN, fields: before })
    await meet()
    await device.set(id, change)
    await meet()
    await there.edit(id, ({ fields }) => ({ fields: [...fields, more] }))
    await settle(there, { meet })
    expect(values((await there.list())[0])).toEqual(after)
    expect(Object.entries((await shows(device))[id]).flatMap(([name, line]: [string, any]) => (name.startsWith('line') ? [`${line.name} ${line.value}`] : [])).sort()).toEqual(after)
  }
})

test('a folder stays there until all of its items have got their new one', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', folder: 'Old' }, b: { name: 'B', folder: 'Old' } })
  const [id] = there.items.keys()
  await device.setFolder('New', 'Old')
  await device.set('a', { notes: 'n' })
  // somebody has just changed it there
  there.trouble = (asked) => {
    if (asked === `PUT /ciphers/${id}`) Object.assign(there.items.get(id!)!, { favorite: true, revisionDate: new Date(tick()).toISOString() })
    return undefined
  }
  await meet()
  there.trouble = undefined
  expect((await there.list()).map(({ name, folder }) => [name, folder])).toEqual([['A', 'Old'], ['B', 'New']])
  await settle(there, { meet })
  expect([await there.list(), await there.folderNames()]).toMatchObject([[{ name: 'A', folder: 'New', notes: 'n', favorite: true }, { name: 'B', folder: 'New' }], ['New']])
})

test('a folder that is gone there does not come back for what lies in the trash', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', folder: 'Work' }, b: { name: 'B', folder: 'Work' } })
  await device.remove('a')
  await meet()
  there.emptyTrash()
  there.dropFolder([...there.folders.keys()][0]!)
  await settle(there, { meet })
  expect([await there.folderNames(), (await shows(device)).b]).toEqual([[], { name: 'B' }])
})

test('what comes back from the trash lies in its folder there, also when that one had gone with it', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', folder: 'Work' } })
  await device.remove('a')
  await settle(there, { meet })
  expect(await there.folderNames()).toEqual([])
  await device.restore('a')
  await settle(there, { meet })
  expect(await there.list()).toMatchObject([{ name: 'A', folder: 'Work' }])
})

test('an item keeps its folder in the trash, and one that comes back leaves it with all others', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A', folder: 'Work' }, b: { name: 'B', folder: 'Work' }, c: { name: 'C', folder: 'Work' } })
  await device.remove('a')
  there.trash((await there.list())[1]!.id)
  await settle(there, { meet })
  expect([await shows(device, true), (await there.list(true)).map(({ name, folder }) => [name, folder])]).toEqual([
    { a: { name: 'A', folder: 'Work' }, b: { name: 'B', folder: 'Work' } }, [['A', 'Work'], ['B', 'Work']],
  ])
  // with a change, without one, and on the other side
  await device.restore('a')
  await device.set('a', { notes: 'n' })
  there.untrash((await there.list(true))[1]!.id)
  await meet()
  await device.remove('c')
  await meet()
  await device.restore('c')
  await meet()
  there.dropFolder([...there.folders.keys()][0]!)
  await settle(there, { meet })
  expect([await shows(device), (await there.list()).map(({ name, folder }) => [name, folder])]).toEqual([
    { a: { name: 'A', notes: 'n' }, b: { name: 'B' }, c: { name: 'C' } }, [['A', undefined], ['B', undefined], ['C', undefined]],
  ])
})

test('with the trash the later one counts, also for a device that was away', async () => {
  const fkn = account()
  const first = await pair({ a: { name: 'A' }, b: { name: 'B' } })
  const { there } = first
  await first.device.sync(fkn.fkn, null)
  const window = computer().window()
  await window.unlockFrom(fkn.fkn, MAIN)
  const second = connect(there, window)
  await second.meet()
  const idOf = async (name: string) => [...(await there.list()), ...(await there.list(true))].find((item) => item.name === name)!.id
  // at the first computer, which is then switched off
  for (const id of ['a', 'b']) await first.device.remove(id)
  await first.meet()
  await first.device.sync(fkn.fkn)
  // on the phone, and then at the second one
  there.untrash(await idOf('A'))
  await second.device.sync(fkn.fkn)
  await second.meet()
  expect([(await there.list()).map(({ name }) => name), Object.keys(await shows(second.device)), Object.keys(await shows(second.device, true))]).toEqual([['A'], ['a'], ['b']])
  // and a clock that is hours behind is none of its business
  clock.now -= 5 * 3_600_000
  await second.device.restore('b')
  await settle(there, second)
  expect((await there.list()).map(({ name }) => name)).toEqual(['A', 'B'])
})

test('somebody who threw an item away before they connect gets it back when they took it back there later', async () => {
  const there = await bitwarden(tick)
  const [back, gone] = [await there.add({ ...LOGIN, name: 'Back' }), await there.add({ ...LOGIN, name: 'Gone' })]
  const login = (name: string) => ({ type: 'login', name, username: 'ada', password: 'first', 'site https://bank.example': true })
  const { device, sign, agree, meet } = connect(there, await begin())
  await device.add({ [back]: login('Back'), [gone]: login('Gone') })
  for (const id of [back, gone]) await device.remove(id)
  there.trash(back)
  there.untrash(back)
  await sign()
  await agree()
  await settle(there, { meet })
  expect([Object.keys(await shows(device)), (await there.list()).map(({ name }) => name), (await there.list(true)).map(({ name }) => name)]).toEqual([[back], ['Back'], ['Gone']])
})

test('nothing of the account shows in the list, also when one device ends it while another one goes on with it', async () => {
  const fkn = account()
  const { there, device, meet } = await pair()
  await device.sync(fkn.fkn, null)
  const second = connect(there, computer().window())
  await second.device.unlockFrom(fkn.fkn, MAIN)
  await device.erase(BITWARDEN)
  await second.device.set('n', { name: 'New' })
  await second.meet()
  await second.device.sync(fkn.fkn)
  await device.sync(fkn.fkn)
  expect((await device.whole()).items[BITWARDEN]).toMatchObject({ 'pair n': [expect.anything()] })
  expect(Object.keys(await shows(device))).toEqual(['n'])
  expect(await meet()).toEqual({ state: 'off' })
})

test('a backup brings no Bitwarden account along, and two vaults that are put together wait for a yes', async () => {
  const theirs = await pair({ their: { name: 'Theirs' } })
  const mine = connect(theirs.there, await begin({ my: { name: 'Mine' } }))
  await mine.device.bringBack((await theirs.device.backup())!, MAIN)
  expect([await mine.meet(), Object.keys(await shows(mine.device)).sort()]).toEqual([{ state: 'off' }, ['my', 'their']])
  const anew = connect(theirs.there, computer().window())
  await anew.device.startFrom((await theirs.device.backup())!, MAIN)
  anew.device.lock()
  await anew.device.unlock(MAIN)
  expect([await anew.meet(), Object.keys((await anew.device.whole()).items)]).toEqual([{ state: 'off' }, ['their']])

  const fkn = account()
  await theirs.device.sync(fkn.fkn, null)
  const first = await pair({ other: { name: 'Other' } })
  const last = connect(theirs.there, await begin({ last: { name: 'Last' } }))
  const plain = account()
  await (await begin({ plain: { name: 'Plain' } })).sync(plain.fkn, null)
  const alone = await pair({ alone: { name: 'Alone' } })
  // the one that was connected later goes on, then only the other vault has one at all, and then only this one
  for (const [{ device, meet }, { fetch, list }, { fkn: other }] of [[first, first.there, fkn], [last, theirs.there, fkn], [alone, alone.there, plain]] as const) {
    vi.stubGlobal('fetch', fetch)
    await device.join(other, MAIN, (await device.other(other, MAIN)).version)
    expect(await meet()).toMatchObject({ state: 'asks', question: { both: 1, there: { made: 1 } } })
    expect(await list()).toHaveLength(1)
  }
})

test('the servers get no more items at once than they take', async () => {
  const there = await bitwarden(tick)
  const { device, sign, agree, meet } = connect(there, await begin())
  const folderId = await there.addFolder('Work')
  for (let at = 0; at < 1100; at += 1) await there.add({ type: 2, name: `N${at}`, secureNote: { type: 0 }, folderId }, { isWhole: false, hasKey: false })
  await sign()
  await agree()
  await device.setFolder('Office', 'Work')
  expect(await meet()).toEqual(DONE)
  expect(there.asked.filter((asked) => asked === 'PUT /ciphers/move')).toHaveLength(3)
  expect(new Set((await there.list()).map(({ folder }) => folder))).toEqual(new Set(['Office']))
}, 60_000)

test('changes go one after the other, as fast as the servers take them', async () => {
  const there = await bitwarden(tick)
  const { device, sign } = connect(there, await begin({ a: { name: 'A' }, b: { name: 'B' }, c: { name: 'C' } }))
  await sign()
  await device.set(BITWARDEN, { since: 1 })
  vi.mocked(Date.now).mockRestore()
  const at: number[] = []
  there.trouble = (asked) => void (asked.startsWith('POST') && at.push(Date.now()))
  await meetOnce(device, (account) => startAccount(account, memoryOf(), 60))
  const gaps = at.slice(1).map((time, one) => time - at[one]!)
  expect([at.length, gaps.every((gap) => gap > 50 && gap < 200)], String(gaps)).toEqual([3, true])
})

test('whatever request fails, at any moment, the next time makes up for it', async () => {
  /** Much is new on both sides. Answers how both stand in the end, without ids. */
  const run = async (kind?: 'away' | 'lost' | 'stopped' | 'stopped late', at = -1) => {
    const { there, device, meet } = await pair({
      a: { name: 'A', password: 'a' }, b: { name: 'B', folder: 'Old' }, c: { name: 'C' }, d: { name: 'D' }, h: { name: 'H', folder: 'Kept' },
      i: { type: 'login', name: 'I', folder: 'Kept' }, k: { name: 'K' },
    })
    const idOf = async (name: string) => (await there.list()).find((item) => item.name === name)!.id
    await device.remove('h')
    await meet()
    await device.restore('h')
    await device.set('i', { password: 'last' })
    await device.remove('i')
    // a note that becomes a login
    await device.set('k', { password: 'k' })
    await device.set('a', { password: 'new' })
    await device.set('e', { name: 'E', folder: 'New' })
    await device.set('f', { name: 'F', password: 'f' })
    await device.remove('c')
    await device.erase('d')
    await device.setFolder('Empty here')
    await device.setFolder(undefined, 'Old')
    await there.add({ ...LOGIN, name: 'G' })
    await there.addFolder('Empty there')
    await there.edit(await idOf('A'), () => ({ notes: 'n' }))
    const first = there.asked.length
    await new Promise<void>((stop) => {
      there.trouble = (_, number) => {
        if (number !== first + at) return undefined
        if (kind?.startsWith('stopped')) setTimeout(stop)
        return kind
      }
      void meet().then(() => stop(), () => stop())
    })
    const asked = there.asked.length - first
    there.trouble = undefined
    // one that was made twice goes again with the look after that
    await meet()
    await meet()
    await settle(there, { meet })
    const both = async (isDeleted: boolean) => [
      Object.values(await shows(device, isDeleted)).map(({ name, password, notes, folder }) => [name, password, notes, folder]).sort(),
      // what was a note lies in the trash, perhaps with one that was made twice
      (await there.list(isDeleted)).filter(({ name }) => !isDeleted || name !== 'K').map(({ name, login, notes, folder }) => [name, login?.password ?? undefined, notes ?? undefined, folder]),
    ]
    return { asked, end: [await both(false), await both(true), (await device.folders()).sort(), await there.folderNames()] }
  }
  const { asked, end } = await run()
  expect(end[0]![0], 'the same on both sides').toEqual(end[0]![1])
  expect(end[1]).toEqual([[['C', undefined, undefined, undefined], ['I', 'last', undefined, 'Kept']], ['C', 'D', 'I'].map((name) => expect.arrayContaining([name]))])
  expect(end[2]).toEqual(['Empty here', 'Empty there', 'Kept', 'New'])
  expect(asked).toBeGreaterThan(14)
  for (const kind of ['away', 'lost', 'stopped', 'stopped late'] as const) {
    for (let at = 0; at < asked; at += 1) expect((await run(kind, at)).end, `${kind} at ${at}`).toEqual(end)
  }
})

test('two devices and the programs of Bitwarden come to the same, whatever happens in whatever order', async () => {
  const from = Number(process.env.FROM ?? 1)
  for (let seed = from; seed < from + Number(process.env.SEEDS ?? 40); seed += 1) {
    let state = seed * 7919
    const pick = (many: number) => ((state = (state * 48271) % 2147483647) >> 8) % many
    const fkn = account()
    const there = await bitwarden(tick)
    /** Whom FKN does not reach at the moment, and Bitwarden does. */
    const away = new Set<Device>()
    const withFkn = (device: Device) => {
      const own = connect(there, device, async () => !away.has(device) && device.sync(fkn.fkn))
      // what came in goes to FKN at once. When it always got there only after the other one has looked, the two could take turns for ever
      return { ...own, meet: async () => own.meet().finally(() => !away.has(device) && device.sync(fkn.fkn)) }
    }
    const first = withFkn(await begin({ a: { type: 'login', name: 'A', password: 'a' }, b: { type: 'login', name: 'B' } }))
    await first.sign()
    await first.agree()
    await first.device.sync(fkn.fkn, null)
    const second = withFkn(computer().window())
    await second.device.unlockFrom(fkn.fkn, MAIN)
    const both = [first, second]
    const travel = async () => { for (const { device } of [...both, ...both]) if (!away.has(device)) await device.sync(fkn.fkn) }

    const typed: string[] = []
    for (let step = 0; step < 30; step += 1) {
      const { device, meet } = both[pick(2)]!
      // by their names, since an id is another one each time
      const ids = (await device.list()).sort((one, other) => (String(one.fields.name) < String(other.fields.name) ? -1 : 1)).map(({ id }) => id)
      const id = ids[pick(ids.length)]!
      const items = (await there.list()).concat(await there.list(true)).map(({ id }) => id)
      const other = items[pick(items.length)]!
      const what = pick(11)
      await [
        () => device.set(`n${step}`, { type: 'login', name: `N${step}`, password: 'p', ...(pick(2) && { folder: `F${pick(3)}` }) }),
        () => (typed.push(`v${step}`), device.set(id, { [['password', 'notes', 'username'][pick(3)]!]: `v${step}` })),
        () => device.set(id, { favourite: pick(2) ? true : null, folder: pick(2) ? `F${pick(3)}` : null }),
        () => device.set(id, { [`line l${pick(2)}`]: pick(3) ? { name: `L${pick(2)}`, value: `v${step}`, hidden: false } : null }),
        () => device.remove(id),
        () => device.restore(id),
        () => there.add({ type: 1, name: `T${step}`, login: { username: 'u', password: 'q', uris: [] } }),
        () => items.length && there.edit(other, ({ login }) => (login ? { login: { ...login, password: `w${step}` }, fields: [{ type: 0, name: 'L0', value: `w${step}` }] } : { notes: `w${step}` })),
        () => items.length && there.star(other, !pick(2)),
        () => items.length && there.trash(other),
        () => items.length && there.untrash(other),
      ][what]!()
      const isMeeting = pick(4)
      if (isMeeting) await meet()
      if (isMeeting || pick(2)) await travel()
      if (!pick(8)) void (away.delete(device) || away.add(device))
    }
    away.clear()
    for (let round = 0; round < 3; round += 1) {
      for (const { meet } of both) await meet()
      await travel()
    }
    await settle(there, ...both)
    const [one, two] = await Promise.all(both.map(({ device }) => shows(device)))
    expect(one, `seed ${seed}`).toEqual(two)
    const plain = (of: any) => [of.name, of.password, of.notes, of.username, of.favourite, of.folder, of.lines].map((value) => value || undefined)
    const ours = Object.values(one!).map((of) => plain({ ...of, lines: Object.entries(of).filter(([name]) => name.startsWith('line ')).map(([, line]: [string, any]) => `${line.name} ${line.value}`).sort().join() }))
    const theirs = (await there.list()).map((of) => plain({ ...of, ...of.login, favourite: of.favorite, lines: of.fields?.map((line: any) => `${line.name} ${line.value}`).sort().join() }))
    expect(theirs.map(String).sort(), `seed ${seed}`).toEqual(ours.map(String).sort())
    const kept = JSON.stringify((await first.device.whole()).items)
    expect(typed.filter((value) => !kept.includes(`"${value}"`)), `what somebody typed here is never lost ${seed}`).toEqual([])
    const names = (await there.list()).map(({ name }) => name)
    expect(names, `none is there twice ${seed}`).toEqual([...new Set(names)])
  }
}, 120_000)

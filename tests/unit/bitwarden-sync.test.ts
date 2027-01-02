import '../weak'

import { beforeEach, expect, test, vi } from 'vitest'

import { type Memory, startAccount } from '../../src/bitwarden/account'
import { keyOf } from '../../src/bitwarden/locks'
import { ACCOUNT } from '../../src/bitwarden/merge'
import { meetOnce } from '../../src/bitwarden/sync'
import type { Device } from '../../src/vault/device'
import { encode, random } from '../../src/vault/file'
import type { Fields } from '../../src/vault/items'
import { type Bitwarden, bitwarden, PASSWORD } from '../bitwarden'
import { account, computer } from '../fakes'

const MAIN = 'correct horse battery staple'

/** Every look at the clock is a second later, here and there, so what comes later in a test is later. */
const clock = { now: 1_767_300_000_000 }
const tick = () => (clock.now += 1000)
beforeEach(() => void vi.spyOn(Date, 'now').mockImplementation(tick))

const memoryOf = () => {
  let kept: Memory = {}
  return { read: async () => kept, write: async (change: Memory) => void (kept = { ...kept, ...change }) }
}
/** A device whose vault is connected to that account. Each has a memory of its own. */
const connect = (there: Bitwarden, device: Device, hear?: () => Promise<unknown>) => {
  vi.stubGlobal('fetch', there.fetch)
  const memory = memoryOf()
  const meet = (isAgreed = false) => meetOnce(device, (account) => startAccount(account, memory, 0), { isAgreed, hear })
  return {
    device,
    meet,
    sign: async () => device.set(ACCOUNT, { kind: ACCOUNT, device: crypto.randomUUID(), ...there.account() }),
    agree: async () => {
      await device.set(ACCOUNT, { since: clock.now })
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
/** Once nothing is left to do, another look changes nothing. */
const settle = async (there: Bitwarden, ...all: { meet: () => Promise<unknown> }[]) => {
  for (const { meet } of all) await meet()
  const before = there.asked.length
  for (const { meet } of all) expect(await meet()).toEqual({ state: 'done', stuck: [] })
  expect(there.asked.slice(before).filter((asked) => !/revision-date|sync/.test(asked))).toEqual([])
}

const LOGIN = { type: 1, name: 'Bank', login: { username: 'ada', password: 'first', uris: [{ uri: 'https://bank.example', match: null }] } }

test('a text that was changed, or locked with another key, does not open', async () => {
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
  expect(await agree()).toEqual({ state: 'done', stuck: [] })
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
  const before = structuredClone(there.items.get(id)!)
  await device.set(id, { password: 'second' })
  await meet()
  const [item] = await there.list()
  expect(item).toMatchObject({ login: { password: 'second', autofillOnPageLoad: true }, archivedDate: long.archivedDate, passwordHistory: [{ password: 'first' }, ...long.passwordHistory] })
  const rest = (raw: Record<string, any>) => {
    const { revisionDate: _, passwordHistory: __, login: { password: ___, passwordRevisionDate: ____, fido2Credentials: _____, ...login }, ...others } = raw
    return { ...others, login }
  }
  expect(rest(there.items.get(id)!), 'the very same locked texts').toEqual(rest(before))

  await there.edit(id, ({ login }) => ({ login: { ...login, password: 'third' }, favorite: true }))
  await meet()
  expect((await shows(device))[id]).toMatchObject({ password: 'third', favourite: true })
  expect((await device.earlier(id)).map(({ value }) => value)).toEqual(['second', 'first'])
  await settle(there, { meet })
})

test('everything that a vault can have gets there and back, and then nothing differs', async () => {
  const { there, device, meet } = await pair()
  const passkey = {
    credentialId: crypto.randomUUID(), keyType: 'public-key', keyAlgorithm: 'ECDSA', keyCurve: 'P-256', keyValue: 'MIG', rpId: 'shop.example', userHandle: 'aGk', userName: 'ada', counter: '0',
    rpName: 'Shop', userDisplayName: 'Ada', discoverable: 'true', creationDate: '2026-12-01T00:00:00.000Z', prf: 'c2VjcmV0',
  }
  const all: Record<string, Fields> = {
    a: {
      type: 'login', name: 'Shop', username: 'ada', password: 'p', code: 'JBSWY3DPEHPK3PXP', notes: 'two\nlines', folder: 'Money/Cards', favourite: true, reprompt: true,
      'site https://shop.example': true, 'site https://pay.shop.example': 'host', 'site ^https://x': 'pattern', [`passkey ${passkey.credentialId}`]: passkey,
      'line k1': { name: 'PIN', value: '1234', hidden: true }, 'line k2': { name: 'PIN', value: 'the second', hidden: false }, 'line k0': { name: 'Yes', value: 'true', hidden: false, type: 'checkbox' },
      'line k3': { name: 'user', value: 'username', hidden: false, type: 'linked' }, 'line 1 no address': { name: 'Website', value: 'no address', hidden: false },
    },
    b: { type: 'card', name: 'Visa', 'line 0 number': { name: 'Number', value: '4111111111111111', hidden: true }, 'line 0 code': { name: 'Security code', value: '123', hidden: true } },
    c: { type: 'identity', name: 'Me', 'line 0 firstName': { name: 'First name', value: 'Ada', hidden: false } },
    d: { type: 'sshKey', name: 'Key', 'line 0 privateKey': { name: 'Private key', value: 'PRIVATE', hidden: true }, 'line 0 publicKey': { name: 'Public key', value: 'ssh-ed25519 A', hidden: false } },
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
  ].map((one) => ({ ...one, uriChecksum: expect.any(String) })))
  expect(JSON.stringify(there.sent), 'what a website locked with the passkey').not.toContain('"prf"')
  expect(shop.fields).toEqual([
    { name: 'Yes', value: 'true', type: 2 }, { name: 'PIN', value: '1234', type: 1 }, { name: 'PIN', value: 'the second', type: 0 }, { name: 'user', value: null, type: 3, linkedId: 100 },
  ])
  expect(await shows(device)).toEqual(all)
  await settle(there, { meet })
  expect(await shows(device)).toEqual(all)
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
  const counts = { credentialId: crypto.randomUUID(), rpId: 'shop.example', userName: 'ada', counter: '7', creationDate: '2026-12-01T00:00:00.000Z' }
  const { there, device, meet } = await pair({ a: { name: 'A', password: 'a' }, b: { name: 'B' }, c: { name: 'C', [`passkey ${counts.credentialId}`]: counts } })
  await device.remove('a')
  await meet()
  there.emptyTrash()
  await device.restore('a')
  expect(await meet()).toEqual({ state: 'done', stuck: [] })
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
  expect(await meet(), 'nobody is asked about that').toEqual({ state: 'done', stuck: [] })
  expect(there.asked.slice(before).map((asked) => asked.replace(/[\da-f-]{36}/, 'id'))).toEqual(['GET /accounts/revision-date', 'GET /sync', 'POST /folders', 'PUT /ciphers/move', 'DELETE /folders/id'])
  expect(new Set((await there.list()).map(({ folder }) => folder))).toEqual(new Set(['Office']))
  await there.renameFolder([...there.folders.keys()][0]!, 'Work again')
  expect(await meet()).toEqual({ state: 'done', stuck: [] })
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
  there.trouble = undefined
  await meet()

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
  const [shared, broken, whole] = [await there.add({ ...LOGIN, name: 'Shared' }), await there.add({ ...LOGIN, name: 'Broken' }), await there.add({ ...LOGIN, name: 'In one piece' })]
  Object.assign(there.items.get(shared)!, { organizationId: crypto.randomUUID() })
  Object.assign(there.items.get(broken)!.login, { password: there.items.get(shared)!.login.password })
  Object.assign(there.items.get(whole)!, { name: null, login: null, data: '{"format_version":1}' })
  const half = await there.add({ ...LOGIN, name: 'Only half of it came' })
  Object.assign(there.items.get(half)!, { partialData: '{}' })
  const before = structuredClone([...there.items.values()])
  // somebody has imported them from a file
  const { sign, meet, agree, device } = connect(there, await begin({ [shared]: { name: 'Shared', password: 'another' }, mine: { name: 'Mine' } }))
  await sign()
  expect(await meet()).toMatchObject({ state: 'asks', question: { both: 0, here: { made: 0 }, there: { made: 1 } } })
  await agree()
  await device.remove(shared)
  await meet()
  expect(Object.keys(await shows(device))).toEqual(['mine'])
  expect([...there.items.values()].slice(0, 4)).toEqual(before)
  expect(there.items.size).toBe(5)
})

test('one item that the account does not take stops no other, and is not sent again before it changes', async () => {
  const { there, device, meet } = await pair({ a: { name: 'A' }, b: { name: 'B' } })
  await device.set('a', { notes: 'x'.repeat(10_000) })
  await device.set('long', { name: 'Long', notes: 'x'.repeat(10_000) })
  await device.set('b', { notes: 'short' })
  expect(await meet()).toEqual({ state: 'done', stuck: ['a', 'long'] })
  expect((await there.list()).map(({ name, notes }) => [name, notes])).toEqual([['A', null], ['B', 'short']])
  const before = there.asked.length
  await device.set('b', { notes: 'shorter' })
  expect(await meet()).toEqual({ state: 'done', stuck: ['a', 'long'] })
  expect(there.asked.slice(before).filter((asked) => !asked.startsWith('GET'))).toHaveLength(1)
  expect(await meet()).toEqual({ state: 'done', stuck: ['a', 'long'] })
  await device.set('a', { notes: 'x' })
  await device.set('long', { notes: 'x' })
  expect(await meet()).toEqual({ state: 'done', stuck: [] })
  expect((await there.list()).map(({ name, notes }) => [name, notes])).toEqual([['A', 'x'], ['B', 'shorter'], ['Long', 'x']])
  await settle(there, { meet })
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
  expect(await meet()).toEqual({ state: 'done', stuck: [] })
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
  await device.set(ACCOUNT, { password: 'another main password' })
  await meet()
  expect((await there.list())[0]!.name).toBe('C')
  there.secret = 'a new one'
  there.tokens.clear()
  await expect(meet()).rejects.toMatchObject({ why: 'signed out' })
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
  expect(heard, 'nothing is only on one side').toBe(0)
  await device.set('b', { name: 'B' })
  await meet()
  await device.sync(fkn.fkn)
  const before = there.asked.length
  await other.meet()
  expect([heard, Object.keys((await window.whole()).items).sort()]).toEqual([1, ['a', 'b', ACCOUNT]])
  expect(there.asked.slice(before).filter((asked) => !asked.startsWith('GET'))).toEqual([])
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
  await device.erase(ACCOUNT)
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
  await device.erase(ACCOUNT)
  await next.sign()
  await next.agree()
  await device.sync(fkn.fkn)
  await other.device.sync(fkn.fkn)
  await connect(empty, other.device).meet()
  expect(Object.values(await shows(other.device)).map(({ name }) => name).sort()).toEqual(['A2', 'B'])
  expect((await empty.list()).map(({ name }) => name)).toEqual(['A2', 'B'])
})

test('changes go one after the other, as fast as the servers take them', async () => {
  const there = await bitwarden(tick)
  const { device, sign } = connect(there, await begin({ a: { name: 'A' }, b: { name: 'B' }, c: { name: 'C' } }))
  await sign()
  await device.set(ACCOUNT, { since: 1 })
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
    const { there, device, meet } = await pair({ a: { name: 'A', password: 'a' }, b: { name: 'B', folder: 'Old' }, c: { name: 'C' }, d: { name: 'D' } })
    const idOf = async (name: string) => (await there.list()).find((item) => item.name === name)!.id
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
    await settle(there, { meet })
    const both = async (isDeleted: boolean) => [
      Object.values(await shows(device, isDeleted)).map(({ name, password, notes, folder }) => [name, password, notes, folder]).sort(),
      (await there.list(isDeleted)).map(({ name, login, notes, folder }) => [name, login?.password ?? undefined, notes ?? undefined, folder]),
    ]
    return { asked, end: [await both(false), await both(true), (await device.folders()).sort(), await there.folderNames()] }
  }
  const { asked, end } = await run()
  expect(end[0]![0], 'the same on both sides').toEqual(end[0]![1])
  expect(end[2]).toEqual(['Empty here', 'Empty there', 'New'])
  expect(asked).toBeGreaterThan(8)
  for (const kind of ['away', 'lost', 'stopped', 'stopped late'] as const) {
    for (let at = 0; at < asked; at += 1) expect((await run(kind, at)).end, `${kind} at ${at}`).toEqual(end)
  }
})

test('two devices and the programs of Bitwarden come to the same, whatever happens in whatever order', async () => {
  for (let seed = 1; seed <= Number(process.env.SEEDS ?? 40); seed += 1) {
    let state = seed * 7919
    const pick = (many: number) => ((state = (state * 48271) % 2147483647) >> 8) % many
    const fkn = account()
    const there = await bitwarden(tick)
    const first = connect(there, await begin({ a: { type: 'login', name: 'A', password: 'a' }, b: { type: 'login', name: 'B' } }))
    await first.sign()
    await first.agree()
    await first.device.sync(fkn.fkn, null)
    const second = connect(there, computer().window())
    await second.device.unlockFrom(fkn.fkn, MAIN)
    const both = [first, second]
    const travel = async () => { for (const { device } of [...both, ...both]) await device.sync(fkn.fkn) }

    const typed: string[] = []
    for (let step = 0; step < 30; step += 1) {
      const { device, meet } = both[pick(2)]!
      // by their names, since an id is another one each time
      const ids = (await device.list()).sort((one, other) => (String(one.fields.name) < String(other.fields.name) ? -1 : 1)).map(({ id }) => id)
      const id = ids[pick(ids.length)]!
      const items = (await there.list()).concat(await there.list(true)).map(({ id }) => id)
      const other = items[pick(items.length)]!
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
      ][pick(11)]!()
      if (!pick(3)) {
        await meet()
        await travel()
      }
      if (!pick(3)) await travel()
    }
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
    expect(there.items.size, `none is there twice ${seed}`).toBe(new Set((await there.list()).concat(await there.list(true)).map(({ name }) => name)).size)
  }
}, 120_000)

import '../weak'

import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { Row } from '../../src/extension/menu'
import type { Seen } from '../../src/extension/page/tab'
import { toFields } from '../../src/vault/entry'
import { type Reach, Unreached } from '../../src/vault/vault'
import { bitwarden } from '../bitwarden'
import { account, computer } from '../fakes'

// What a browser test cannot do: a computer that sleeps or locks, and a quarter of an hour

const fkn = { asked: 0, isReached: true }
type Doc = Pick<Seen, 'documentId' | 'origin' | 'kinds'>
const parts = vi.hoisted(() => ({}) as { disk: ReturnType<typeof computer>, reach: Reach, seen: Doc[], filled: unknown[], isPrivate: boolean, mayLeave: boolean })
vi.mock('../../src/vault/disk', () => ({ get store() { return parts.disk.store }, get alone() { return parts.disk.alone } }))
vi.mock('../../src/extension/fkn', () => ({
  get reach() { return parts.reach },
  signIn: async () => {},
  hideTab: async () => 1,
  awake: (work: () => Promise<unknown>) => work(),
  mayLeave: async () => parts.mayLeave,
}))
vi.mock('../../src/extension/page/tab', () => ({
  isSignIn: () => true,
  isPrivate: async () => parts.isPrivate,
  look: async () => parts.seen,
  type: async (...given: unknown[]) => (parts.filled.push(given), ['newPassword']),
  typeItem: async ({ documentId }: Doc, { name }: { name: string }) => (parts.filled.push([documentId, name]), ['password']),
}))

type Listener = (...given: unknown[]) => unknown
const startBrowser = () => {
  const heard: Record<string, Listener> = {}
  const on = (name: string) => ({ addListener: (listener: Listener) => void (heard[name] = listener) })
  const area = () => {
    const kept: Record<string, unknown> = {}
    return {
      kept,
      get: async (name?: string) => (name === undefined ? { ...kept } : name in kept ? { [name]: kept[name] } : {}),
      set: async (values: object) => void Object.assign(kept, values),
      remove: async (names: string | string[]) => { for (const name of [names].flat()) delete kept[name] },
      clear: async () => { for (const name in kept) delete kept[name] },
    }
  }
  const storage = { session: area(), local: area() }
  const alarms = new Map<string, { scheduledTime: number }>()
  const windows = [{ id: 1 }, { id: 2 }]
  const told: unknown[] = []
  const did: unknown[] = []
  // a background of the test before may still take its card away
  const tell = (order: { card?: string | null }) => (order.card === null && !told.length) || told.push(order)
  vi.stubGlobal('location', { origin: 'chrome-extension://vault' })
  vi.stubGlobal('chrome', {
    storage: { ...storage, local: { ...storage.local, onChanged: on('choice') } },
    runtime: { sendMessage: async () => {}, onMessage: on('message'), onInstalled: on('installed'), onUpdateAvailable: on('update') },
    alarms: {
      get: async (name: string) => alarms.get(name),
      create: async (name: string, { delayInMinutes = 0, periodInMinutes = 0 }) => void alarms.set(name, { scheduledTime: Date.now() + (delayInMinutes + periodInMinutes) * 60_000 }),
      clear: async (name: string) => alarms.delete(name),
      onAlarm: on('alarm'),
    },
    idle: { onStateChanged: on('idle') },
    offscreen: { createDocument: async () => {}, closeDocument: async () => {} },
    action: { setIcon: async () => {}, setBadgeBackgroundColor: async () => {}, setBadgeTextColor: async () => {}, setBadgeText: async () => {}, openPopup: async () => void did.push('popup') },
    commands: { onCommand: on('key') },
    contextMenus: { removeAll: async () => {}, create: ({ title }: { title?: string }) => void did.push(title), onClicked: on('click') },
    tabs: { get: async () => ({ id: 7, url: 'https://shop.example/' }), query: async () => [], sendMessage: async (_: number, order: object) => void tell(order), onActivated: on('front'), onUpdated: on('page'), onRemoved: on('closed') },
    windows: { get: async () => ({ type: 'normal' }), getAll: async () => windows, onRemoved: on('window') },
    publicSuffix: { getDomain: (host: string) => host.split('.').slice(-2).join('.') },
  })
  const ask = (call: string, ...given: unknown[]) => heard.message!({ call, given }, { origin: 'chrome-extension://vault' }) as Promise<{ value: { open: boolean } }>
  /** What a document of tab 7 says that somebody typed. */
  const type = (typed: object, origin = 'https://shop.example', incognito = false) => heard.message!({ typed }, { origin, tab: { id: 7, incognito }, documentId: 'first' })
  const tab = { id: 7, windowId: 1, url: 'https://shop.example/', incognito: false }
  /** What a frame of the extension in that tab asks. */
  const inside = async (token: string, call: string, ...given: unknown[]) =>
    (await (heard.message!({ call, given, token }, { origin: 'chrome-extension://vault', tab, frameId: 3 }) as Promise<{ value: any }>)).value
  /** Somebody is in such a field there. */
  const visit = (field: string, isNew = false, origin = 'https://shop.example') =>
    heard.message!({ field, isNew, ...(field === 'username' && { part: 'email' }) }, { origin, url: `${origin}/login`, tab, frameId: 0, documentId: 'first' }) as Promise<{ token: string, opens: boolean, isShut: boolean } | undefined>
  /** What a page of that tab wants, or one of its frames. */
  const passkey = (asked: object, { frameId = 0, origin = 'https://shop.example', incognito = false } = {}) =>
    heard.message!({ passkey: 'one', asked }, { origin, url: 'https://shop.example/login', tab: { ...tab, incognito }, frameId, documentId: 'first' }) as Promise<object | undefined>
  return { heard, storage, alarms, windows, told, did, tab, ask, inside, visit, type, passkey, waits: () => storage.session.kept['typed 7'], isOpen: async () => (await ask('status')).value.open }
}

const startBackground = () => {
  vi.resetModules()
  return import('../../src/extension/background')
}

let browser: ReturnType<typeof startBrowser>
let mine: ReturnType<typeof account>
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  mine = account()
  Object.assign(fkn, { asked: 0, isReached: true })
  parts.disk = computer()
  parts.seen = []
  parts.filled = []
  parts.isPrivate = false
  parts.mayLeave = true
  parts.reach = async (work) => {
    fkn.asked += 1
    if (!fkn.isReached) throw new Unreached('silent')
    return work({ ...mine.fkn, name: async () => 'Ben', signOut: async () => {} })
  }
  browser = startBrowser()
  await startBackground()
  await browser.ask('create', 'correct horse battery staple')
})
afterEach(async () => {
  // what still goes on with an account there would write to the disk of the next test
  await browser.ask('meetBitwarden')
  vi.useRealTimers()
})

const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000)

test('stopped and started again it is as open as before, and whoever asks first waits for that', async () => {
  const { ask } = browser
  await ask('set', 'one', { password: 'secret' })
  await startBackground()
  expect(await ask('list')).toMatchObject({ value: [{ id: 'one', fields: { password: 'secret' } }] })
})

test('after a sign-in it says whether FKN can be asked now, and when it was not reached', async () => {
  // the one that this background goes by
  const { Unreached } = await import('../../src/vault/vault')
  const { reach } = parts
  for (const [why, answer] of [['signed out', { value: false }], ['shut', { value: false }], ['silent', { unreached: 'silent' }]] as const) {
    parts.reach = async () => { throw new Unreached(why) }
    expect(await browser.ask('signIn'), why).toEqual(answer)
  }
  parts.reach = reach
  expect(await browser.ask('signIn')).toEqual({ value: true })
})

test('the pages of the extension look again only once the outcome is there', async () => {
  const { Unreached } = await import('../../src/vault/vault')
  const seen: unknown[] = []
  const look = async () => (await browser.ask('status') as unknown as { value: { last?: { state: string } } }).value.last?.state
  Object.assign(chrome.runtime, { sendMessage: async () => void seen.push(await look()) })
  parts.reach = async () => { throw new Unreached('full') }
  await browser.ask('sync')
  await expect.poll(() => seen.at(-1)).toBe('full')
})

test('a computer that slept past the picked time finds it locked, though no alarm came', async () => {
  const { storage, ask, isOpen } = browser
  storage.local.kept.lockAfter = 15
  await ask('use')
  pass(14)
  expect(await isOpen()).toBe(true)
  await ask('use')
  pass(14)
  expect(await isOpen(), 'used in between').toBe(true)
  expect(storage.session.kept).toHaveProperty('key')
  pass(2)
  expect(await ask('list')).toEqual({ refused: 'password' })
  expect(storage.session.kept).toEqual({})
})

test('it locks with the computer, but only where a time is picked', async () => {
  const { heard, storage, isOpen } = browser
  await heard.idle!('locked')
  expect(await isOpen()).toBe(true)
  storage.local.kept.lockAfter = 15
  await heard.idle!('idle')
  expect(await isOpen()).toBe(true)
  await heard.idle!('locked')
  expect([await isOpen(), storage.session.kept]).toEqual([false, {}])
})

test('it locks with the last window, though the browser goes on without one', async () => {
  const { heard, storage, windows, isOpen } = browser
  windows.pop()
  await heard.window!(2)
  expect(await isOpen()).toBe(true)
  windows.pop()
  await heard.window!(1)
  expect([await isOpen(), storage.session.kept]).toEqual([false, {}])
})

test('a tab that is older than the extension gets its scripts, and our own websites never get those that are not for them', async () => {
  const got: Record<string, unknown[]> = {}
  const tabs = ['https://shop.example/', 'https://vault.fkn.app/', 'http://bank.example/', 'https://fkn.app/', 'http://localhost/'].map((url, id) => ({ id, url }))
  const isOf = (address: string) => (pattern: string) => RegExp(`^${pattern.replace('*://', 'https?://').replace('*.', '').replaceAll('.', '\\.').replaceAll('*', '.*')}$`).test(address)
  Object.assign(chrome.tabs, { query: async ({ url: patterns }: { url: string[] }) => tabs.filter(({ url }) => patterns.some(isOf(url))) })
  Object.assign(chrome, { scripting: { executeScript: async ({ files: [file], target: { tabId }, world }: any) => void (got[`${file} ${world}`] ??= []).push(tabs[tabId]!.url) } })
  await browser.heard.installed!({ reason: 'update' })
  expect(got).toEqual({
    'page.js undefined': ['https://shop.example/', 'http://bank.example/', 'https://fkn.app/', 'http://localhost/'],
    'passkeys.js MAIN': ['https://shop.example/', 'http://localhost/'],
  })
})

const SIGN_IN = { username: 'ada', password: 'secret' }

test('what is typed waits for five minutes, only with an address to save it for, and never out of a private window', async () => {
  const { heard, storage, alarms, type, waits } = browser
  for (const origin of ['null', 'moz-nullprincipal:{0}']) expect(type(SIGN_IN, origin)).toBeUndefined()
  type(SIGN_IN, undefined, true)
  await new Promise((done) => setTimeout(done, 100))
  expect(waits()).toBeUndefined()
  expect(type(SIGN_IN)).toBeUndefined()
  await expect.poll(waits).toMatchObject({ ...SIGN_IN, site: 'https://shop.example' })
  expect(Math.round((alarms.get('typed 7')!.scheduledTime - Date.now()) / 60_000)).toBe(5)
  await heard.alarm!({ name: 'typed 7' })
  expect(Object.keys(storage.session.kept)).toEqual(['key'])
})

test('a password waits no longer because a username alone came after it', async () => {
  const { alarms, type, waits } = browser
  const end = () => alarms.get('typed 7')!.scheduledTime
  type(SIGN_IN)
  await expect.poll(waits).toMatchObject(SIGN_IN)
  const before = end()
  pass(4)
  type({ username: 'ada@mail.example' })
  await expect.poll(waits).toMatchObject({ alone: 'ada@mail.example' })
  expect(end()).toBe(before)
  type({ password: 'another' })
  await expect.poll(waits).toMatchObject({ password: 'another' })
  expect(end(), 'a new one has its own time').toBeGreaterThan(before)
})

test('on a blocked website nothing waits that is typed, and no card shows of what was typed elsewhere', async () => {
  const { storage, told, type, waits } = browser
  storage.local.kept.blocked = ['shop.example']
  type(SIGN_IN)
  type(SIGN_IN, 'https://www.shop.example')
  await new Promise((done) => setTimeout(done, 100))
  expect(waits()).toBeUndefined()
  type(SIGN_IN, 'https://accounts.example') // and then the tab is at the blocked one
  await expect.poll(waits).toMatchObject({ site: 'https://accounts.example' })
  await new Promise((done) => setTimeout(done, 3500))
  expect(told).toEqual([])
  storage.local.kept.blocked = []
  await expect.poll(() => told, { timeout: 4000 }).toEqual([{ card: expect.any(String) }])
})

test('the address of a page goes with the page, and one that says so late takes nothing of the next one', async () => {
  const { heard, storage, tab, visit } = browser
  const leave = (token: string) => heard.message!({ left: token }, { origin: 'https://shop.example', tab, documentId: 'first' })
  const [before, now] = [(await visit('username'))!.token, (await visit('username'))!.token]
  leave(before)
  await new Promise((done) => setTimeout(done, 50))
  expect(storage.session.kept).toMatchObject({ 'field 7': { token: now, href: 'https://shop.example/login' } })
  leave(now)
  await expect.poll(() => Object.keys(storage.session.kept)).toEqual(['key'])
})

test('nothing of a page is kept once its tab is closed', async () => {
  const { heard, storage, visit, type, waits, passkey } = browser
  await visit('username')
  type({ username: 'ada' })
  await expect.poll(waits).toMatchObject({ alone: 'ada' })
  expect(JSON.stringify(storage.session.kept)).toContain('https://shop.example/login')
  expect(await passkey({ get: { challenge: 'b25l' }, isQuiet: true })).toBeUndefined()
  expect(storage.session.kept).toMatchObject({ 'passkey 7': { href: 'https://shop.example/login' } })
  heard.closed!(7)
  await expect.poll(() => Object.keys(storage.session.kept)).toEqual(['key'])
})

test('a page makes and uses passkeys, and its frames and what has no address leave that to the browser', async () => {
  const { ask, inside, passkey, storage, told, visit } = browser
  const create = { challenge: 'b25l', rp: { name: 'The shop' }, user: { id: 'Nw', name: 'ada', displayName: 'Ada' }, pubKeyCredParams: [] }
  expect(await passkey({ has: true })).toEqual({ has: true })
  for (const asked of [{ has: true }, { create }, { get: { challenge: 'b25l' }, isQuiet: true }]) {
    for (const where of [{ frameId: 3 }, { origin: 'null' }]) expect(await passkey(asked, where)).toEqual({ native: true })
  }
  expect(await passkey({ create }, { incognito: true }), 'nothing is kept of a private window').toEqual({ native: true })
  expect(await passkey({ create })).toBeUndefined()
  const { turn } = storage.session.kept['passkey 7'] as { turn: string }
  await expect.poll(() => told).toContainEqual({ card: turn, isAsked: true })
  expect(await inside('another', 'look')).toBeUndefined()
  expect(await inside('another', 'answer', 'save')).toBeUndefined()
  expect(await inside(turn, 'look')).toMatchObject({ question: { isNew: true, isShut: false, login: { name: 'The shop', detail: 'ada' } } })
  expect(await inside(turn, 'answer', 'save')).toBe(true)
  expect(told).toContainEqual({ passkey: 'one', answer: expect.objectContaining({ type: 'public-key' }) })
  expect((await ask('list')).value).toMatchObject([{ fields: { name: 'The shop', username: 'ada' } }])

  // at a field of a page that waits quietly
  told.length = 0
  await passkey({ get: { challenge: 'b25l' }, isQuiet: true })
  const { token } = (await visit('username'))!
  const [row] = (await inside(token, 'look')).menu.rows
  expect(row).toMatchObject({ name: 'The shop', passkey: expect.any(String) })
  await inside('another', 'usePasskey', row.passkey)
  expect(told).toEqual([])
  await inside(token, 'usePasskey', row.passkey)
  expect(told, 'the menu closes at once').toMatchObject([{ token, end: 'field' }, { card: null }, { passkey: 'one', answer: { id: row.passkey } }])

  await ask('forget')
  expect(await passkey({ has: true }), 'nor without a vault').toEqual({ native: true })
})

test('a username that comes alone is for the password after it, and takes the place of none', async () => {
  const { type, waits } = browser
  type(SIGN_IN)
  await expect.poll(waits).toMatchObject(SIGN_IN)
  type({ username: 'old@bank.example' })
  await expect.poll(waits, { message: 'a new account can ask for one more address' }).toMatchObject({ ...SIGN_IN, alone: 'old@bank.example' })
  type({ username: 'eve' })
  type({ password: 'another' })
  await expect.poll(waits).toMatchObject({ username: 'eve', password: 'another' })

  type({ username: 'eve' })
  type({ password: 'third' }, 'https://bank.example')
  await expect.poll(waits, { message: 'another website never gets it' }).toMatchObject({ password: 'third', site: 'https://bank.example' })
  expect(waits()).not.toHaveProperty('username', 'eve')
})

test('whoever types the same username once more, alone, was not let in', async () => {
  const { told, type, waits } = browser
  type(SIGN_IN)
  await expect.poll(waits).toMatchObject(SIGN_IN)
  await expect.poll(() => told, { timeout: 4000 }).toEqual([{ card: expect.any(String) }])
  type({ username: 'Ada' })
  await expect.poll(waits).toMatchObject({ alone: 'Ada' })
  expect(waits()).not.toHaveProperty('password')
  await expect.poll(() => told.at(-1), { timeout: 3000 }).toEqual({ card: null })

  type({ username: 'ada', newPassword: 'new' })
  await expect.poll(waits).toMatchObject({ newPassword: 'new' })
  type({ username: 'ada' })
  await expect.poll(waits, { message: 'the page after a new account can ask for a sign-in' }).toMatchObject({ newPassword: 'new', alone: 'ada' })
})

test('a password that the website did not take is not offered, but a new one always is', async () => {
  const { told, type, waits } = browser
  const show = (documentId: string, origin = 'https://shop.example') => { parts.seen = [{ documentId, origin, kinds: ['username', 'password'] }] }
  const wait = (time: number) => new Promise((done) => setTimeout(done, time))
  show('first')
  type(SIGN_IN)
  await expect.poll(waits).toMatchObject(SIGN_IN)
  await wait(2500)
  expect(told, 'the page still asks, and may not have an answer yet').toEqual([])

  show('second', 'https://bank.example')
  await wait(1200)
  expect(waits(), 'another website asks').toMatchObject(SIGN_IN)
  show('third', 'https://login.shop.example')
  await expect.poll(waits, { timeout: 3000 }).toBeUndefined()
  told.length = 0
  type({ password: 'secret', newPassword: 'another' })
  await expect.poll(() => told, { timeout: 4000 }).toContainEqual({ card: expect.any(String) })
}, 15_000)

test('the card saves a new login, or the password of one that is there', async () => {
  const { storage, told, type, ask, inside } = browser
  const card = async (typed: object, origin?: string) => {
    told.length = 0
    type(typed, origin)
    await expect.poll(() => told, { timeout: 4000 }).toContainEqual({ card: expect.any(String) })
    return (told[0] as { card: string }).card
  }
  await ask('setFolder', 'Work')
  const token = await card(SIGN_IN)
  expect(await inside('another', 'look'), 'a frame that nobody wanted there').toBeUndefined()
  expect(await inside(token, 'look')).toMatchObject({ card: { login: { name: 'shop.example', detail: 'ada', website: 'https://shop.example' }, folders: ['Work'], updates: [] } })
  const id = await inside(token, 'save', { folder: 'Work' })
  const list = async () => (await ask('list')).value as unknown as { id: string, fields: object }[]
  expect(await list()).toMatchObject([{ id, fields: { ...SIGN_IN, folder: 'Work', 'site https://shop.example': true } }])
  await new Promise((done) => setTimeout(done, 1200))
  expect(told, 'it says that it saved it, and goes by itself').not.toContainEqual({ card: null })

  const next = await card({ ...SIGN_IN, newPassword: 'another' }, 'http://shop.example')
  expect(await inside(next, 'look')).toMatchObject({ card: { login: undefined, updates: [{ id, name: 'shop.example' }] } })
  await inside(next, 'save', { id })
  expect(await list()).toMatchObject([{ id, fields: { username: 'ada', password: 'another' } }])
  expect((await list())[0]!.fields, 'and is not filled on http from now on').not.toHaveProperty(['site http://shop.example'])

  storage.local.kept.updates = false
  told.length = 0
  type({ username: 'ada', password: 'third' })
  await new Promise((done) => setTimeout(done, 2500))
  expect(told, 'who wants no question gets none').not.toContainEqual({ card: expect.any(String) })
}, 20_000)

test('while the vault is locked there is a card only for a new password, and it leads to the popup', async () => {
  const { told, did, storage, type, ask, inside } = browser
  await ask('lock')
  type(SIGN_IN)
  await new Promise((done) => setTimeout(done, 2500))
  expect(told).toEqual([])
  type({ username: 'ada', newPassword: 'new' })
  await expect.poll(() => told, { timeout: 4000 }).toContainEqual({ card: expect.any(String) })
  const { card } = told.at(-1) as { card: string }
  expect(await inside(card, 'look')).toMatchObject({ card: { isShut: true } })
  await inside(card, 'unlock')
  expect([did, storage.session.kept.left]).toEqual([['popup'], expect.objectContaining({ place: 'back' })])
  await ask('unlock', 'correct horse battery staple')
  expect(await inside(card, 'look')).toMatchObject({ card: { isShut: false, login: { detail: 'ada' } } })
}, 15_000)

test('a sign-in still gets its card when the vault locks just while it is looked up there', async () => {
  const { ask, type, waits, told } = browser
  const { store } = parts.disk
  const { read } = store
  let locked: Promise<unknown> | undefined
  store.read = async () => {
    if (waits()) await (locked ??= ask('lock'))
    return read()
  }
  await startBackground()
  type(SIGN_IN)
  await expect.poll(() => locked).toBeDefined()
  await ask('unlock', 'correct horse battery staple')
  await expect.poll(() => told, { timeout: 4000 }).toContainEqual({ card: expect.any(String) })
}, 15_000)

test('what is typed goes with its tab', async () => {
  const { alarms, type, waits } = browser
  Object.assign(chrome.tabs, { get: () => Promise.reject(new Error('Invalid tab ID: 7')) })
  type(SIGN_IN)
  await expect.poll(() => alarms.has('typed 7')).toBe(true)
  await expect.poll(waits).toBeUndefined()
})

const LOGIN = { name: 'Shop', username: 'ada', password: 'secret', 'site https://shop.example': true }

test('a field gets the menu that belongs to it, and only the frame with its token hears what is in there', async () => {
  const { storage, told, ask, visit, inside } = browser
  await ask('set', 'one', { ...LOGIN, code: 'JBSWY3DPEHPK3PXP' })
  await ask('set', 'two', { ...LOGIN, name: 'Other', 'site https://shop.example': null, 'site https://bank.example': true })
  await ask('set', 'card', { type: 'card', name: 'Visa', number: '4111111111111111' })
  await ask('set', 'me', toFields({ type: 'identity', name: 'Me', parts: { email: 'ada@mail.example' } }))
  await ask('set', 'you', { type: 'identity', name: 'You' })
  const names = async (kind: string, isNew = false, origin?: string) => {
    const { token } = (await visit(kind, isNew, origin))!
    const { menu: { rows, makes, made } } = await inside(token, 'look')
    return [rows.map(({ name }: { name: string }) => name), makes, made]
  }
  expect(await names('username')).toEqual([['Shop'], undefined, undefined])
  expect(await names('username', true), 'a new account').toEqual([['Me', 'Shop'], 'login', undefined])
  expect(await names('card')).toEqual([['Visa'], undefined, undefined])
  expect(await names('identity')).toEqual([['Me', 'You'], undefined, undefined])
  expect(await names('username', false, 'https://nobody.example'), 'a website without a login').toEqual([['Me'], 'login', undefined])
  expect(await names('password', false, 'https://nobody.example')).toEqual([[], 'login', undefined])
  expect(await names('code')).toEqual([['Shop'], undefined, undefined])
  const codeOf = async () => (await inside((await visit('code'))!.token, 'look')).menu.rows.map(({ detail, code }: Row) => [detail, code?.code])
  expect(await codeOf()).toEqual([['ada', expect.stringMatching(/^\d{6}$/)]])
  await ask('set', 'one', { reprompt: true })
  expect(await codeOf(), 'not before the main password').toEqual([['ada', undefined]])
  await ask('set', 'one', { reprompt: null })
  expect(await names('newPassword')).toEqual([[], undefined, expect.stringMatching(/^\S{20}$/)])
  const first = (await visit('username'))!
  expect(JSON.stringify(await inside(first.token, 'look'))).not.toMatch(/secret|JBSWY3DPEHPK3PXP/)
  const second = (await visit('username', false, 'https://nobody.example'))!
  expect(await inside(first.token, 'look'), 'the field before').toBeUndefined()
  expect(await inside(second.token, 'look')).toMatchObject({ menu: { rows: [{ name: 'Me', detail: 'ada@mail.example' }] } })
  expect(await inside(second.token, 'list'), 'what only its own pages may ask').toBeUndefined()
  // a page has had several frames for one field, and each of them speaks for itself
  const name = `${second.token}.2`
  expect(await inside(name, 'look')).toMatchObject({ menu: { rows: [{ name: 'Me' }] } })
  await inside(name, 'size', 158)
  await inside(name, 'end', 'away')
  expect(told.slice(-2)).toEqual([{ token: name, height: 158 }, { token: name, end: 'away' }])

  for (const [choice, kind] of [[{ menu: 'nothing' }, 'username'], [{ blocked: ['shop.example'] }, 'username'], [{ cards: false }, 'card'], [{ identities: false }, 'identity']] as const) {
    Object.assign(storage.local.kept, choice)
    expect(await visit(kind), JSON.stringify(choice)).toBeUndefined()
    await chrome.storage.local.clear()
  }
  storage.local.kept.identities = false
  expect(await names('username', true)).toEqual([['Shop'], 'login', undefined])
  storage.local.kept.menu = 'icon'
  expect(await visit('username')).toMatchObject({ opens: false, isShut: false })
  await ask('lock')
  expect(await visit('username')).toMatchObject({ isShut: true })
  await ask('forget')
  expect(await visit('username'), 'there is no vault').toBeUndefined()
})

test('a press in the menu fills that document, and what wants the main password goes on in the popup', async () => {
  const { storage, told, did, ask, visit, inside } = browser
  await ask('set', 'one', LOGIN)
  await ask('set', 'two', { ...LOGIN, name: 'Safe', reprompt: true })
  const { token } = (await visit('username'))!
  await inside(token, 'pick', 'one')
  expect(parts.filled).toEqual([['first', 'Shop']])
  expect(told.at(-1), 'the keyboard goes back to the field first').toEqual({ token, end: 'field' })
  await inside(token, 'pick', 'two')
  expect([parts.filled.length, did, storage.session.kept.left]).toEqual([1, ['popup'], expect.objectContaining({ place: 'fill/two' })])

  const made = (await visit('newPassword', true))!.token
  await inside(made, 'take', 'a new password')
  expect(parts.filled.at(-1)).toEqual([expect.objectContaining({ documentId: 'first' }), { password: 'a new password', before: '' }])
  expect(((await ask('memory')).value as unknown as { made: object[] }).made).toMatchObject([{ value: 'a new password' }])

  await inside(token, 'add')
  expect(storage.session.kept.draft, 'that field has no menu any more').toBeUndefined()
  await inside(made, 'add')
  const [{ id, after }] = storage.session.kept.draft as [{ id: string, after: object }]
  expect(after).toMatchObject({ type: 'login', name: 'shop.example', sites: [{ address: 'https://shop.example' }] })
  expect(storage.session.kept.left).toMatchObject({ place: `edit/${id}` })
})

test('of a private window neither what was used nor what was made is written down, and what was made waits in memory', async () => {
  const { heard, storage, ask, inside, passkey, tab, visit } = browser
  await ask('set', 'one', LOGIN)
  await passkey({ create: { challenge: 'b25l', rp: { name: 'Shop' }, user: { id: 'Nw', name: 'ada', displayName: 'Ada' }, pubKeyCredParams: [] } })
  await inside((storage.session.kept['passkey 7'] as { turn: string }).turn, 'answer', 'save', { id: 'one' })
  const goThrough = async () => {
    parts.filled = []
    await passkey({ get: { challenge: 'b25l' }, isQuiet: true }, { incognito: tab.incognito })
    const { token } = (await visit('username'))!
    const [row] = (await inside(token, 'look')).menu.rows
    await inside(token, 'usePasskey', row.passkey)
    expect(storage.session.kept).not.toHaveProperty('passkey 7')
    const { used } = (await ask('memory')).value as unknown as { used: object }
    await inside(token, 'pick', 'one')
    await inside((await visit('newPassword', true))!.token, 'take', 'a new password')
    delete storage.session.kept.copied
    heard.key!('make', tab)
    await expect.poll(() => storage.session.kept.copied).toBeDefined()
    expect(parts.filled).toHaveLength(2)
    const memory = (await ask('memory')).value as unknown as { used: object, made: object[] }
    return [Object.keys(used), Object.keys(memory.used), memory.made.length]
  }
  tab.incognito = parts.isPrivate = true
  expect(await goThrough()).toEqual([[], [], 2])
  expect((await parts.disk.store.read()).memory).toBeUndefined()
  expect(JSON.stringify(storage.session.kept)).not.toContain('a new password')
  tab.incognito = parts.isPrivate = false
  expect(await goThrough()).toEqual([['one'], ['one'], 4])
  await storage.session.remove('made')
  const memory = async () => (await ask('memory')).value as unknown as { choices: object, made: { value: string }[] }
  const made = async () => (await memory()).made.map(({ value }) => value)
  expect(await made()).toHaveLength(2)
  for (const [value, isPrivate] of [['first', true], ['second', false], ['third', true]] as const) {
    pass(1)
    await ask('keepMade', value, isPrivate)
  }
  await ask('remember', { choices: (await memory()).choices })
  expect(await made()).toEqual(['third', 'second', 'first', expect.any(String), 'a new password'])
  await Promise.all(['fourth', 'fifth'].map((value) => ask('keepMade', value, true)))
  expect(await made(), 'two at the same moment').toHaveLength(7)
  await ask('remember', { made: [] })
  expect(await made()).toEqual([])
  storage.session.kept.made = '00'.repeat(60)
  expect(await made(), 'of another vault, which was here before').toEqual([])
})

test('the keyboard and a right click fill what is clear, and leave the rest to the popup', async () => {
  const { heard, storage, did, tab, ask } = browser
  parts.seen = [{ documentId: 'page', origin: 'https://shop.example', href: 'https://shop.example/', kinds: ['password'] } as Doc]
  const place = () => (storage.session.kept.left as { place: string } | undefined)?.place
  const press = async (name: string) => void (await heard.key!(name, tab))
  const click = async (menuItemId: string) => void (await heard.click!({ menuItemId }, tab))
  await ask('set', 'one', LOGIN)
  await press('login')
  await expect.poll(() => parts.filled).toEqual([['page', 'Shop']])
  await click('login')
  await expect.poll(() => parts.filled.length).toBe(2)
  expect(did).toEqual([])
  await ask('set', 'two', { ...LOGIN, name: 'Second' })
  await click('login')
  await expect.poll(() => [did, place()], { message: 'two of them fit' }).toEqual([['popup'], ''])
  await press('lock')
  await expect.poll(async () => (await ask('status')).value.open).toBe(false)
  await press('login')
  await expect.poll(place).toBe('fill/login')
  expect(parts.filled.length).toBe(2)
})

test('a PIN opens it until the browser closes, and the fifth wrong one is the last', async () => {
  const { storage, ask, isOpen } = browser
  const value = async (call: string, ...given: unknown[]) => ((await ask(call, ...given)) as { value: unknown }).value
  // as text, one in 450 keys has four given digits in it, and none has this sign
  const PIN = '47#1'
  await ask('setPin', PIN)
  expect(JSON.stringify(storage.local.kept) + JSON.stringify(storage.session.kept.pin)).not.toContain(PIN)
  await ask('lock')
  expect(await value('status')).toMatchObject({ open: false, pin: 4 })
  expect(await value('openWithPin', '47#2')).toBe(false)
  // also when the browser has stopped the background in between
  await startBackground()
  expect(await value('openWithPin', PIN)).toBe(true)
  expect(await isOpen()).toBe(true)
  await ask('lock')
  for (const wrong of ['1', '2', '3', '4']) expect(await value('openWithPin', wrong)).toBe(false)
  expect(await value('status'), 'one more').toMatchObject({ pin: 4 })
  expect(await value('openWithPin', '5')).toBe(false)
  expect(await value('openWithPin', PIN)).toBe(false)
  expect(await value('status')).toMatchObject({ open: false, pin: undefined })
})

test('a PIN goes with the vault that it opens', async () => {
  const { ask } = browser
  const other = computer().window()
  await other.create('another main password')
  await other.sync(mine.fkn, null)
  await ask('setPin', '4711')
  expect(await ask('status')).toMatchObject({ value: { pin: 4 } })
  expect(await ask('join', 'another main password', 'mine 1')).not.toHaveProperty('refused')
  expect(await ask('status')).toMatchObject({ value: { open: true, pin: undefined } })
})

test('it locks with the computer when somebody wants that, and never by the clock then', async () => {
  const { heard, storage, alarms, ask, isOpen } = browser
  await ask('use')
  await heard.idle!('locked')
  expect(await isOpen(), 'nobody asked for it').toBe(true)
  storage.local.kept.lockAfter = 'computer'
  await ask('use')
  expect(alarms.has('lock')).toBe(false)
  await heard.idle!('locked')
  expect(await isOpen()).toBe(false)
})

test('the logins for the number on the button are counted again only for a choice that can change it', async () => {
  const count = vi.spyOn(chrome.action, 'setIcon')
  for (const [name, times] of [['closed', 0], ['theme', 0], ['count', 1], ['rule', 1], ['blocked', 1]] as const) {
    count.mockClear()
    browser.heard.choice!({ [name]: {} })
    await new Promise((done) => setTimeout(done, 5))
    expect(count, name).toHaveBeenCalledTimes(times)
  }
})

test('the menu of a right click names nothing of the vault', async () => {
  const { heard, did, storage, ask } = browser
  await ask('set', 'one', LOGIN)
  void heard.installed!({ reason: 'update' })
  await expect.poll(() => did.filter(Boolean)).toEqual(['Autofill login', 'Copy username', 'Copy password', 'Copy verification code', 'Autofill identity', 'Autofill card', 'Generate password (copied)'])
  did.length = 0
  storage.local.kept.rightClick = false
  heard.choice!({ rightClick: {} })
  await new Promise((done) => setTimeout(done, 50))
  expect(did).toEqual([])
})

test('nothing that is typed waits for a vault that nobody made', async () => {
  const { storage, ask, type } = browser
  await ask('forget')
  type(SIGN_IN)
  await new Promise((done) => setTimeout(done, 100))
  expect(Object.keys(storage.session.kept)).toEqual([])
})

test('after the passkey it goes back to the page, then closes its tab, and opens the popup only when that opened the vault', async () => {
  const { ask } = browser
  let did: unknown[] = []
  let focused = true
  const note = (name: string, answer?: object) => async (...given: unknown[]) => (did.push([name, ...given]), answer)
  const update = async (id: number, change: object) => {
    if (id === 9) throw new Error('No tab with id: 9.')
    return note('tab', { id, windowId: 2 })(id, change)
  }
  Object.assign(chrome.tabs, { update, remove: note('close') })
  Object.assign(chrome.windows, { update: note('window'), get: async () => ({ type: 'normal', focused }) })
  Object.assign(chrome.action, { openPopup: note('popup') })
  const goBack = async (opened: boolean, { from = 7, active = true } = {}) => {
    did = []
    expect(await ask('goBack', { id: 5, windowId: 1, active }, from, opened)).toEqual({ value: undefined })
    return did
  }
  const [tab, page, close] = [['tab', 7, { active: true }], ['window', 2, { focused: true }], ['close', 5]]
  expect(await goBack(true)).toEqual([tab, page, close, ['popup', { windowId: 2 }]])
  expect(await goBack(true, { from: 9 }), 'the page is gone, and this may be the last tab of the browser').toEqual([])
  expect(await goBack(true, { active: false }), 'they went on to another tab').toEqual([close])
  expect(await goBack(false), 'they cancelled').toEqual([tab, page, close])
  focused = false
  expect(await goBack(false), 'it ended by itself while they were in another program').toEqual([tab, close])
  expect(await goBack(true), "the system's own window was in front").toEqual([tab, page, close, ['popup', { windowId: 2 }]])
})

test('an edit that is not finished is locked with the vault, and opens with it', async () => {
  const { storage, ask } = browser
  const draft = [{ id: 'one', after: { password: 'half typed' } }]
  const shows = () => JSON.stringify(storage.session.kept).includes('half typed')
  storage.session.kept.draft = draft
  await ask('lock')
  expect(shows()).toBe(false)
  await startBackground()
  expect(await ask('unlock', 'not this one')).toMatchObject({ refused: 'password' })
  expect(shows()).toBe(false)
  await ask('unlock', 'correct horse battery staple')
  expect(storage.session.kept.draft).toEqual(draft)

  storage.session.kept.draft = 'locked by nobody'
  await ask('lock')
  expect(await ask('unlock', 'correct horse battery staple'), 'the vault opens all the same').toEqual({ value: undefined })
})

test('a vault that is taken off this device leaves nothing of the person, and the choices stay', async () => {
  const { storage, ask } = browser
  Object.assign(storage.session.kept, { draft: { id: 'one' }, 'typed 7': { password: 'secret' } })
  Object.assign(storage.local.kept, { never: ['https://clinic.example'], blocked: ['bank.example'], lockAfter: 15, 'bitwarden at': 1 })
  expect(await ask('forget'), 'nobody is signed in to FKN').toEqual({ value: false })
  expect(await ask('status')).toMatchObject({ value: { vault: false, open: false } })
  expect(Object.keys(storage.session.kept)).toEqual([])
  expect(storage.local.kept).toEqual({ never: [], blocked: [], lockAfter: 15 })
})

test('whoever signed in to FKN is noted, also when it says nothing after that', async () => {
  const { ask } = browser
  fkn.isReached = false
  await ask('signIn')
  expect(await ask('forget')).toEqual({ value: true })
})

test('every quarter of an hour it sends what waits, and asks FKN for nothing else', async () => {
  const { heard, alarms, ask } = browser
  expect(alarms.get('sync')).toEqual({ scheduledTime: Date.now() + 15 * 60_000 })
  const isUnsent = async () => ((await ask('status')).value as unknown as { unsent: boolean }).unsent
  await ask('set', 'one', { password: 'secret' })
  await heard.alarm!({ name: 'sync' })
  expect(fkn.asked, 'it is only on this device').toBe(0)
  await ask('sync')
  await ask('replace', null, 'Ben')
  fkn.asked = 0
  await heard.alarm!({ name: 'sync' })
  expect([fkn.asked, await isUnsent()]).toEqual([0, false])
  fkn.isReached = false
  await ask('set', 'one', { password: 'another' })
  await vi.waitFor(() => expect(fkn.asked).toBe(1))
  expect(await isUnsent()).toBe(true)
  fkn.isReached = true
  await heard.alarm!({ name: 'sync' })
  expect([fkn.asked, await isUnsent()]).toEqual([2, false])
})

/** An account there, and how the vault says that it stands with it. Each look at its clock is a second later. */
const startAccount = async () => {
  let now = Date.now()
  const there = await bitwarden(() => (now += 1000))
  /** The names under which Bitwarden lists whoever signs in. */
  const devices = new Set<unknown>()
  let held: { asked: RegExp, came: () => void, go: Promise<void> } | undefined
  vi.stubGlobal('fetch', async (url: string, options: Parameters<typeof there.fetch>[1]) => {
    const { pathname } = new URL(url)
    if (pathname.endsWith('/token')) devices.add((options.body as URLSearchParams).get('deviceIdentifier'))
    if (held?.asked.test(`${options.method ?? 'GET'} ${pathname}`)) {
      const { came, go } = held
      held = undefined
      came()
      await go
    }
    return there.fetch(url, options)
  })
  const value = async (call: string, ...given: unknown[]) => ((await browser.ask(call, ...given)) as { value: any }).value
  return {
    there,
    devices,
    /** The next such request waits. Answers when it `came`, and how to let it `go`. */
    hold: (asked: RegExp) => {
      const [came, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
      held = { asked, came: came.resolve, go: go.promise }
      return { came: came.promise, go: go.resolve }
    },
    value,
    stands: async () => (await value('status')).bitwarden,
    names: async () => (await there.list()).map(({ name }) => name),
    writes: () => there.asked.filter((asked) => !asked.startsWith('GET')),
  }
}

test('a Bitwarden account is kept only once it opens, a person looks first, and from then on both go together', async () => {
  const { ask, heard, alarms } = browser
  const { there, value, stands, names, writes } = await startAccount()
  await ask('set', 'mine', { name: 'Mine', password: 'secret' })
  await there.add({ type: 2, name: 'Theirs' })
  const before = parts.disk.disk.kept
  expect(await ask('connectBitwarden', { ...there.account(), secret: 'mistyped' })).toEqual({ unreached: 'signed out' })
  expect(await ask('connectBitwarden', { ...there.account(), password: 'mistyped' })).toEqual({ refused: 'password' })
  expect([parts.disk.disk.kept, await stands(), Object.keys(browser.storage.session.kept)]).toEqual([before, undefined, ['key']])

  expect(await ask('connectBitwarden', there.account())).toEqual({ value: undefined })
  const none = { made: 0, changed: 0, dropped: 0 }
  expect(await stands()).toEqual({ state: 'asks', email: 'ada@mail.example', question: { email: 'ada@mail.example', both: 0, here: { ...none, made: 1 }, there: { ...none, made: 1 } } })
  await ask('set', 'mine', { notes: 'n' })
  await heard.alarm!({ name: 'bitwarden' })
  expect(writes(), 'nobody said yes').toEqual([])
  await ask('agreeBitwarden')
  expect(await stands()).toEqual({ state: 'done', email: 'ada@mail.example', stuck: {}, apart: 0, at: Date.now() })
  expect([await names(), (await value('list')).map(({ fields }: any) => fields.name).sort()]).toEqual([['Mine', 'Theirs'], ['Mine', 'Theirs']])

  await ask('set', 'next', { name: 'Next' })
  await expect.poll(names, { message: 'without a press' }).toEqual(['Mine', 'Next', 'Theirs'])
  await there.add({ type: 2, name: 'Later' })
  expect(Math.round((alarms.get('bitwarden')!.scheduledTime - Date.now()) / 60_000)).toBe(5)
  const first = there.asked.length
  await heard.alarm!({ name: 'bitwarden' })
  expect((await value('list')).map(({ fields }: any) => fields.name).sort()).toEqual(['Later', 'Mine', 'Next', 'Theirs'])
  await new Promise((done) => setTimeout(done, 100))
  expect(there.asked.slice(first), 'what came in is no reason to go there again').toEqual(['GET /accounts/revision-date', 'GET /sync'])
  expect(there.signIns, 'one that failed, one that was let in with another password, and one that lasts').toBe(3)

  expect(await ask('dropBitwarden')).toEqual({ value: undefined })
  await ask('set', 'mine', { name: 'Only here' })
  await heard.alarm!({ name: 'bitwarden' })
  expect([await stands(), Object.keys(browser.storage.session.kept), await names()]).toEqual([undefined, ['key'], ['Later', 'Mine', 'Next', 'Theirs']])
  expect(browser.storage.local.kept).toEqual({})
  expect(JSON.stringify(await value('list'))).not.toContain(there.secret)
}, 15_000)

test('what opens the Bitwarden account goes when the vault locks, also in the middle of it', async () => {
  const { ask, heard, storage } = browser
  const { there, stands, names } = await startAccount()
  await ask('connectBitwarden', there.account())
  await ask('agreeBitwarden')
  expect(Object.keys(storage.session.kept).sort()).toEqual(['bitwarden', 'bitwarden last', 'key'])
  await ask('lock')
  expect([storage.session.kept, await stands()]).toEqual([{}, undefined])
  const before = there.asked.length
  await heard.alarm!({ name: 'bitwarden' })
  expect(there.asked.length, 'nobody asks while it is locked').toBe(before)

  let locked: Promise<unknown> | undefined
  there.trouble = () => void (locked ??= ask('lock'))
  await ask('unlock', 'correct horse battery staple')
  await expect.poll(() => locked).toBeDefined()
  await locked
  await new Promise((done) => setTimeout(done, 200))
  expect(storage.session.kept).toEqual({})
  there.trouble = undefined
  await ask('unlock', 'correct horse battery staple')
  await ask('set', 'one', { name: 'One' })
  await expect.poll(names).toEqual(['One'])
})

test('a lock ends what goes to Bitwarden after the one request that is on its way, and the next time does the rest', async () => {
  const { ask, storage } = browser
  const { there, hold, names, writes, stands } = await startAccount()
  for (const name of ['One', 'Two', 'Three']) await ask('set', name, { name })
  await ask('connectBitwarden', there.account())
  const { came, go } = hold(/POST .*ciphers/)
  const agreed = ask('agreeBitwarden')
  await came
  await ask('lock')
  go()
  await agreed
  expect([writes(), storage.session.kept]).toEqual([['POST /ciphers'], {}])
  await ask('unlock', 'correct horse battery staple')
  await expect.poll(stands, { timeout: 10_000 }).toMatchObject({ state: 'done' })
  expect(await names(), 'the first one is known again').toEqual(['One', 'Three', 'Two'])
}, 20_000)

test('the first time says that it syncs, and whoever disconnects in the middle of it waits for no other item', async () => {
  const { ask, storage } = browser
  const { there, hold, names, writes, stands } = await startAccount()
  for (const name of ['One', 'Two', 'Three']) await ask('set', name, { name })
  await ask('connectBitwarden', there.account())
  const { came, go } = hold(/POST .*ciphers/)
  const agreed = ask('agreeBitwarden')
  await came
  expect(await stands()).toEqual({ state: 'looks', email: 'ada@mail.example' })
  const dropped = ask('dropBitwarden')
  go()
  expect(await dropped).toEqual({ value: undefined })
  await agreed
  expect([writes(), await stands(), Object.keys(storage.session.kept), await names()]).toEqual([['POST /ciphers'], undefined, ['key'], ['One']])
  await ask('connectBitwarden', there.account())
  expect(await stands(), 'that one is in both by now').toMatchObject({ state: 'asks', question: { both: 1, there: { made: 2 } } })
  await ask('agreeBitwarden')
  expect(await names()).toEqual(['One', 'Three', 'Two'])
}, 20_000)

test('what somebody entered or agreed to counts for no vault that came in the place of theirs', async () => {
  const { ask } = browser
  const { there, hold, writes, stands } = await startAccount()
  const first = hold(/GET .*sync/)
  const connected = ask('connectBitwarden', there.account())
  await first.came
  const exchange = async () => {
    await ask('forget')
    await ask('create', 'the password of somebody else')
  }
  await exchange()
  first.go()
  expect(await connected).toEqual({ unreached: 'shut' })
  await ask('meetBitwarden')
  expect(await stands()).toBeUndefined()

  await ask('connectBitwarden', there.account())
  const second = hold(/GET .*revision/)
  const met = ask('meetBitwarden')
  await second.came
  const agreed = ask('agreeBitwarden')
  await exchange()
  second.go()
  await met
  expect(await agreed).toEqual({ unreached: 'shut' })
  await ask('set', 'else', { name: 'Of somebody else' })
  await ask('connectBitwarden', there.account())
  expect([await stands(), writes()]).toMatchObject([{ state: 'asks' }, []])
}, 20_000)

test('nor does anything of the account stay that is written just when somebody locks the vault', async () => {
  const { ask, storage } = browser
  const { there } = await startAccount()
  await ask('connectBitwarden', there.account())
  await ask('agreeBitwarden')
  await ask('lock')
  const { get } = storage.session
  let locked: Promise<unknown> | undefined
  storage.session.get = async (name) => {
    const kept = await get(name)
    // it has just signed in, and puts that beside what is there
    if (name === 'bitwarden' && there.signIns > 1 && !locked) await (locked = ask('lock'))
    return kept
  }
  await ask('unlock', 'correct horse battery staple')
  await expect.poll(() => locked).toBeDefined()
  await locked
  await new Promise((done) => setTimeout(done, 100))
  expect(storage.session.kept).toEqual({})
})

for (const on of [/GET .*sync/, /POST .*ciphers/]) {
  test(`another vault in the place of this one gets nothing of its Bitwarden account, and gives it nothing: ${on.source}`, async () => {
    const { ask, storage } = browser
    const { there, hold, names, value, stands } = await startAccount()
    await there.add({ type: 2, name: 'Theirs' })
    await ask('connectBitwarden', there.account())
    await ask('agreeBitwarden')
    await there.add({ type: 2, name: 'Later' })
    const { came, go } = hold(on)
    void ask('set', 'mine', { name: 'Mine' })
    await came
    await ask('forget')
    await ask('create', 'the password of somebody else')
    await ask('set', 'else', { name: 'Of somebody else' })
    go()
    await ask('meetBitwarden')
    expect((await value('list')).map(({ fields }: any) => fields.name)).toEqual(['Of somebody else'])
    expect([await stands(), Object.keys(storage.session.kept), 'bitwarden at' in storage.local.kept]).toEqual([undefined, ['key'], false])
    expect((await names()).filter((name) => name !== 'Mine')).toEqual(['Later', 'Theirs'])
  })
}

test('whoever mistypes something is one device there all the same, and another one only with another account', async () => {
  const { ask } = browser
  const { there, devices } = await startAccount()
  for (const password of ['one', 'two']) await ask('connectBitwarden', { ...there.account(), password })
  await ask('connectBitwarden', there.account())
  expect(devices.size).toBe(1)
  await ask('connectBitwarden', there.account())
  expect(devices.size).toBe(2)
})

test('until the first look ends it says that an account is set, and a press sends again what was not taken', async () => {
  const { ask } = browser
  const { there, hold, stands, writes } = await startAccount()
  await ask('connectBitwarden', there.account())
  await ask('agreeBitwarden')
  await ask('set', 'long', { name: 'Long', notes: 'x'.repeat(10_000) })
  const stuck = { state: 'done', stuck: { long: expect.stringContaining('Notes') } }
  await expect.poll(stands).toMatchObject(stuck)
  await ask('lock')
  const { came, go } = hold(/GET/)
  await ask('unlock', 'correct horse battery staple')
  await came
  expect(await stands()).toEqual({ state: 'looks', email: 'ada@mail.example', at: expect.any(Number) })
  go()
  await expect.poll(stands).toMatchObject(stuck)

  const before = writes().length
  await ask('meetBitwarden')
  expect(writes()).toHaveLength(before)
  await ask('syncBitwarden')
  expect(writes()).toHaveLength(before + 1)
})

test('nothing goes to Bitwarden that Firefox was told to keep in', async () => {
  const { ask } = browser
  const { there, stands, names } = await startAccount()
  await ask('connectBitwarden', there.account())
  await ask('agreeBitwarden')
  parts.mayLeave = false
  const before = there.asked.length
  await ask('set', 'one', { name: 'One' })
  await expect.poll(stands).toEqual({ state: 'kept in', email: 'ada@mail.example', at: Date.now() })
  expect(there.asked.length).toBe(before)
  parts.mayLeave = true
  await ask('meetBitwarden')
  expect(await names()).toEqual(['One'])
})

test('when Bitwarden was last in step is known after the browser was closed, and while nobody reaches it', async () => {
  const { ask, storage } = browser
  const { there, stands } = await startAccount()
  await ask('connectBitwarden', there.account())
  await ask('agreeBitwarden')
  const at = Date.now()
  pass(60 * 24 * 3)
  there.trouble = () => 'away'
  await storage.session.clear()
  await startBackground()
  await ask('unlock', 'correct horse battery staple')
  await expect.poll(stands).toEqual({ state: 'silent', email: 'ada@mail.example', at })
  there.trouble = undefined
  await ask('meetBitwarden')
  expect(await stands()).toEqual({ state: 'done', email: 'ada@mail.example', stuck: {}, apart: 0, at: Date.now() })
})

test('another Bitwarden account begins anew, and a new key for the same one does not', async () => {
  const { ask } = browser
  const first = await startAccount()
  await ask('set', 'one', { name: 'One' })
  await ask('connectBitwarden', first.there.account())
  await ask('agreeBitwarden')
  first.there.secret = 'a new one'
  first.there.tokens.clear()
  await ask('meetBitwarden')
  expect(await first.stands()).toMatchObject({ state: 'signed out', email: 'ada@mail.example' })
  expect(await ask('connectBitwarden', { secret: 'mistyped' })).toEqual({ unreached: 'signed out' })
  await ask('connectBitwarden', { secret: 'a new one' })
  expect(await first.stands()).toMatchObject({ state: 'done' })
  await first.there.changePassword('another main password')
  await ask('meetBitwarden')
  expect(await first.stands()).toMatchObject({ state: 'password', email: 'ada@mail.example' })
  await ask('connectBitwarden', { password: 'another main password' })
  await ask('set', 'one', { notes: 'n' })
  await expect.poll(async () => (await first.there.list()).map(({ name, notes }) => [name, notes])).toEqual([['One', 'n']])
  // both at once, and neither is any good without the other
  first.there.secret = 'the newest'
  first.there.tokens.clear()
  await first.there.changePassword('the newest main password')
  await ask('meetBitwarden')
  expect(await ask('connectBitwarden', { secret: 'the newest' })).toEqual({ refused: 'password' })
  await ask('connectBitwarden', { secret: 'the newest', password: 'the newest main password' })
  expect(await first.stands()).toMatchObject({ state: 'done' })

  const second = await startAccount()
  await second.there.add({ type: 2, name: 'Two' })
  await ask('connectBitwarden', second.there.account())
  expect(await second.stands()).toMatchObject({ state: 'asks', question: { both: 0, here: { made: 1 }, there: { made: 1 } } })
  expect(second.writes()).toEqual([])
  await ask('agreeBitwarden')
  expect(await second.names()).toEqual(['One', 'Two'])
  expect(await first.names(), 'the first one is left as it was').toEqual(['One'])
})

test('no page of the extension gets the account, nor all that the vault ever had', async () => {
  for (const call of ['whole', 'takeIn', 'noteBitwarden', 'key']) expect(await browser.ask(call), call).not.toHaveProperty('value')
})

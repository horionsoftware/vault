import { beforeEach, expect, test, vi } from 'vitest'

import { startFills } from '../../src/extension/fills'
import type { Seen } from '../../src/extension/page/tab'
import type { Fields } from '../../src/vault/items'

const parts = vi.hoisted(() => ({}) as { seen: Seen[], filled: [origin: string, name: string, before?: string][], gives: string[], copied: string[], kept: object })
const isSignIn = vi.hoisted(() => (kind: string) => !['card', 'identity'].includes(kind))
vi.mock('../../src/extension/page/tab', () => ({
  isSignIn,
  isPrivate: async () => false,
  look: async (_: number, isWanted: (kind: string) => boolean = isSignIn) => parts.seen.filter(({ kinds }) => kinds.some(isWanted)),
  typeItem: async ({ origin }: Seen, { name }: { name: string }, before?: string) => {
    parts.filled.push([origin, name, before])
    return parts.gives
  },
}))
vi.mock('../../src/extension/clipboard', () => ({ copy: async (text: string) => void parts.copied.push(text) }))

const seen = (origin: string, kinds: Seen['kinds'] = ['username', 'password'], isUsed = false): Seen => ({ tabId: 7, documentId: origin, origin, href: `${origin}/login`, isUsed, kinds })
const login = (name: string, sites: string[], more: Fields = {}): Fields => ({ name, username: 'ada', password: 'secret', ...Object.fromEntries(sites.map((site) => [`site ${site}`, true])), ...more })

let used: string[]
const start = (items: Record<string, Fields>, last: Record<string, number> = {}) => {
  const vault = {
    key: () => new Uint8Array(32),
    list: async () => Object.entries(items).map(([id, fields]) => ({ id, deleted: false, fields, used: last[id] })),
    use: async (id: string) => void used.push(id),
  }
  return startFills(vault as unknown as Parameters<typeof startFills>[0])
}
const visit = (url: string, ...all: Seen[]) => {
  parts.seen = all
  vi.stubGlobal('chrome', {
    tabs: { get: async () => ({ id: 7, url }) },
    storage: { local: { get: async () => parts.kept } },
    publicSuffix: { getDomain: (host: string) => host.split('.').slice(-2).join('.') },
  })
}
beforeEach(() => {
  used = []
  Object.assign(parts, { filled: [], gives: ['password'], copied: [], kept: {} })
})
const SHOP = 'https://shop.example'

test('a login goes only where it was saved for, or where the person says so', async () => {
  const { fill } = start({ bank: login('Bank', ['https://bank.example']), none: login('None', []), shop: login('Shop', [SHOP]), http: login('Http', ['http://shop.example']) })
  visit(`${SHOP}/login`, seen(SHOP))
  for (const id of ['bank', 'none', 'nobody']) expect(await fill(7, id), id).toBe(false)
  visit('http://shop.example/login', seen('http://shop.example'))
  expect(await fill(7, 'shop'), 'on http').toBe(false)
  expect([parts.filled, used]).toEqual([[], []])

  expect(await fill(7, 'http', { before: 'first' })).toBe(true)
  visit(`${SHOP}/login`, seen(SHOP))
  expect(await fill(7, 'shop')).toBe(true)
  expect(await fill(7, 'bank', { sure: true })).toBe(true)
  expect(parts.filled).toEqual([['http://shop.example', 'Http', 'first'], [SHOP, 'Shop', undefined], [SHOP, 'Bank', undefined]])
  expect(used).toEqual(['http', 'shop', 'bank'])
})

test('a frame of another website never gets a login, and one of the same owner only when the page has no form', async () => {
  const { fill, kinds } = start({ all: login('All', [SHOP, 'https://login.shop.example', 'https://bank.example']) })
  const [near, far] = [seen('https://login.shop.example'), seen('https://bank.example', ['username', 'password'], true)]
  visit(SHOP, far, near)
  expect(await kinds(7)).toEqual(['username', 'password'])
  await fill(7, 'all')
  visit(SHOP, seen(SHOP), far, near)
  await fill(7, 'all')
  visit(SHOP, far)
  expect(await kinds(7)).toEqual([])
  for (const given of [{ sure: true }, { sure: true, frame: far.origin }]) expect(await fill(7, 'all', given)).toBe(false)
  expect(parts.filled.map(([origin]) => origin)).toEqual(['https://login.shop.example', SHOP])
})

test('a login for the page needs a yes for the form in a frame that it is not for', async () => {
  const ways: [page: string, login: Fields, kept?: object][] = [
    [SHOP, login('Shop', [SHOP]), { rule: 'host' }],
    ['http://shop.example', login('Shop', ['http://shop.example'])],
    [SHOP, login('Shop', [], { [`site ${SHOP}/`]: 'exact' })],
  ]
  for (const [url, fields, kept = {}] of ways) {
    const { fill } = start({ shop: fields, bank: login('Bank', ['https://bank.example']) })
    const near = seen(url.replace('//', '//login.'))
    visit(`${url}/`, near)
    Object.assign(parts, { kept, filled: [] })
    expect(await fill(7, 'shop'), url).toBe(near.origin)
    expect(await fill(7, 'bank'), 'nor is this one for the page').toBe(false)
    expect(await fill(7, 'shop', { frame: 'https://other.shop.example' }), 'somebody agreed to another one').toBe(near.origin)
    expect(parts.filled).toEqual([])
    expect(await fill(7, 'shop', { frame: near.origin })).toBe(true)
  }
  visit(SHOP, seen('https://login.shop.example'))
  expect(await start({ shop: login('Shop', [SHOP]) }).fill(7, 'shop'), 'the usual rule takes all of the same owner').toBe(true)
})

test('of several frames a login takes the one that it is for, and one of the page itself needs no yes', async () => {
  const { fill } = start({ both: login('Both', [SHOP, 'https://login.shop.example']), exact: login('Exact', [], { [`site ${SHOP}/`]: 'exact' }) })
  const [news, right] = [seen('https://news.shop.example'), seen('https://login.shop.example')]
  parts.kept = { rule: 'host' }
  visit(`${SHOP}/`, news, right)
  expect(await fill(7, 'both')).toBe(true)
  expect(await fill(7, 'exact', { frame: right.origin }), 'and the one that somebody agreed to').toBe(true)
  visit(`${SHOP}/`, seen(SHOP))
  expect(await fill(7, 'exact')).toBe(true)
  visit(`${SHOP}/other`, seen(SHOP))
  expect(await fill(7, 'exact'), 'the page is another one').toBe(false)
  expect(parts.filled.map(([origin]) => origin)).toEqual([right.origin, right.origin, SHOP])
})

test('a card goes into a frame of another website once somebody was in it, or agrees', async () => {
  const { fill } = start({ card: { type: 'card', name: 'Visa', number: '4111111111111111' } })
  const [pay, advert] = [seen('https://pay.example', ['card'], true), seen('https://advert.example', ['card'])]
  visit(SHOP, advert)
  expect(await fill(7, 'card'), 'any frame can show such a form').toBe('https://advert.example')
  expect(parts.filled).toEqual([])
  expect(await fill(7, 'card', { frame: 'https://advert.example' })).toBe(true)
  // a frame for each field
  visit(SHOP, advert, pay, { ...pay, documentId: 'the code' })
  expect(await fill(7, 'card')).toBe(true)
  visit(SHOP, seen(SHOP, ['card']), pay)
  expect(await fill(7, 'card'), 'the page asks for it itself').toBe(true)
  expect(parts.filled.map(([origin]) => origin)).toEqual(['https://advert.example', 'https://pay.example', 'https://pay.example', SHOP])
  visit(SHOP, seen(SHOP))
  expect(await fill(7, 'card'), 'nothing asks').toBe(false)
})

test('a code that found no field is copied, unless the person does not want that', async () => {
  const { fill } = start({ shop: login('Shop', [SHOP], { code: 'JBSWY3DPEHPK3PXP' }) })
  visit(SHOP, seen(SHOP))
  await fill(7, 'shop')
  expect(parts.copied).toEqual([expect.stringMatching(/^\d{6}$/)])
  parts.gives = ['password', 'code']
  await fill(7, 'shop')
  Object.assign(parts, { gives: ['password'], kept: { copyCode: false } })
  await fill(7, 'shop')
  Object.assign(parts, { gives: [], kept: {} })
  expect(await fill(7, 'shop'), 'the page took nothing').toBe(false)
  expect([parts.copied.length, used.length]).toEqual([1, 3])
})

test('what fits a page comes by its last use, and nothing on a blocked website', async () => {
  const { fitting } = start({
    a: login('A', [SHOP]), b: login('B', ['https://login.shop.example']), c: login('C', [SHOP]), far: login('Far', ['https://bank.example']), note: { type: 'note', name: 'Note' }, card: { type: 'card', name: 'Visa' },
  }, { c: 2, b: 3 })
  visit(SHOP)
  const names = async () => (await fitting(`${SHOP}/login`)).map(({ name }) => name)
  expect(await names()).toEqual(['B', 'C', 'A', 'Visa'])
  parts.kept = { rule: 'host' }
  expect(await names(), 'the usual rule of the person').toEqual(['C', 'A', 'Visa'])
  parts.kept = { blocked: ['shop.example'] }
  expect(await names()).toEqual([])
})

test('the keyboard takes the one used last, and soon after that the next one', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const { next } = start({ a: login('A', [SHOP]), b: login('B', [SHOP]), c: login('C', [SHOP]) }, { b: 2 })
  visit(SHOP)
  const tab = { id: 7, url: SHOP } as chrome.tabs.Tab
  const names: (string | undefined)[] = []
  for (const wait of [0, 2900, 2900, 2900, 3100]) {
    vi.advanceTimersByTime(wait)
    names.push((await next(tab, 'login'))?.name)
  }
  expect(names).toEqual(['B', 'A', 'C', 'B', 'B'])
  expect(await next(tab, 'card')).toBeUndefined()
  vi.useRealTimers()
})

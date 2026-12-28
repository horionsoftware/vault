import { beforeEach, expect, test, vi } from 'vitest'

import { type Asked, WAY } from '../../src/extension/page/way'

// The half that takes the place of the browser's own functions in a page. What a real browser and a website make of it is for the browser tests

const bytes = (text: string) => new TextEncoder().encode(text)
const user = { id: bytes('7'), name: 'ada', displayName: 'Ada' }
const create = { challenge: bytes('new'), rp: { name: 'Shop' }, user, pubKeyCredParams: [{ type: 'public-key', alg: -7 }] }

/** What Vault heard, and what the browser was asked in its place. */
let asked: Asked[]
let native: unknown[]
let page: EventTarget & { prerendering?: boolean }
let credentials: { create: (options: object) => Promise<unknown>, get: (options: object) => Promise<unknown> }

beforeEach(async () => {
  ;[asked, native, page] = [[], [], new EventTarget()]
  const container = class {
    async create(options: unknown) { return void native.push(options) }
    async get(options: unknown) { return void native.push(options) }
  }
  const window = Object.assign(new EventTarget(), { PublicKeyCredential: { isUserVerifyingPlatformAuthenticatorAvailable: async () => false } })
  window.addEventListener(WAY, (event) => {
    event.preventDefault()
    const [port] = (event as MessageEvent).ports
    port!.onmessage = ({ data }) => {
      if (!('gone' in data)) asked.push(data)
      port!.postMessage({ refused: 'NotAllowedError' })
    }
  })
  for (const [name, value] of Object.entries({ window, document: page, CredentialsContainer: container, PublicKeyCredential: window.PublicKeyCredential })) vi.stubGlobal(name, value)
  vi.resetModules()
  await import('../../src/extension/page/passkeys')
  credentials = new container()
})

test('what a browser takes goes to Vault, and what it refuses to the browser, which says why', async () => {
  const [first, ...rest] = bytes('new')
  const other = new DataView(Uint8Array.of(0, first!, ...rest).buffer, 1)
  for (const right of [{}, { challenge: create.challenge.buffer }, { challenge: other }, { extensions: null }, { pubKeyCredParams: [{ type: 'public-key', alg: '-7' }] }]) {
    await expect(credentials.create({ publicKey: { ...create, ...right } })).rejects.toThrow('not allowed')
    expect(asked.pop(), Object.keys(right).join()).toMatchObject({ create: { challenge: 'bmV3', rp: { name: 'Shop' }, user: { id: 'Nw', name: 'ada', displayName: 'Ada' }, pubKeyCredParams: [{ alg: -7 }] } })
  }
  expect(native).toEqual([])
  const { displayName: _, ...nameless } = user
  for (const wrong of [{ challenge: 'new' }, { challenge: undefined }, { user: nameless }, { user: undefined }, { rp: {} }, { pubKeyCredParams: undefined }]) {
    const publicKey = { ...create, ...wrong }
    await credentials.create({ publicKey })
    expect(native.pop(), JSON.stringify(wrong)).toEqual({ publicKey })
  }
  expect(asked).toEqual([])
})

test('a page that the browser opens before somebody goes there asks once they do, unless it wants it no more', async () => {
  page.prerendering = true
  const stop = new AbortController()
  const wants = Promise.allSettled([
    credentials.get({ publicKey: { challenge: bytes('one') } }),
    credentials.get({ publicKey: { challenge: bytes('two') }, signal: stop.signal }),
  ])
  await new Promise((done) => setTimeout(done, 20))
  expect(asked).toEqual([])
  stop.abort(new Error('it changed its mind'))
  page.prerendering = false
  page.dispatchEvent(new Event('prerenderingchange'))
  expect((await wants).map((want) => 'reason' in want && want.reason.message)).toEqual([expect.stringContaining('not allowed'), 'it changed its mind'])
  expect(asked).toMatchObject([{ get: { challenge: 'b25l' } }])
})

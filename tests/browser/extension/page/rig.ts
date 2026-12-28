import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { expect, test } from '@playwright/test'
import { build } from 'vite-plus'

import type { Values } from '../../../../src/extension/page/fill'
import type { Order } from '../../../../src/extension/page/page'
import type { Seen } from '../../../../src/extension/page/tab'
import type { Entry } from '../../../../src/vault/entry'
import { openChromium, pressAt } from '../chromium'
import { openFirefox } from '../firefox'
import type { Given } from './background'

type Evaluate = (expression: string, host?: string) => Promise<any>
/** In the place of a host: the frame of the menu, or that of the card. */
const FRAME = 'inside.html#'
/** A web page in a tab. `host` names a frame in it, and keys go to where the last press was. */
type Tab = {
  evaluate: Evaluate
  go: (url: string) => Promise<unknown>
  press: (x: number, y: number, host?: string) => Promise<unknown>
  touch: (x: number, y: number) => Promise<unknown>
  key: (key: string) => Promise<unknown>
  /** The system's colours in place of the page's, as in the high contrast of Windows. */
  forceColours: (on: boolean) => Promise<unknown>
}
/** Sends the background to sleep, as the browser does after 30 seconds. */
type Sleep = () => Promise<unknown>

// every name is this computer: Chromium asks Google about each password that a test signs in with
const chromium = async (build: string) => {
  const { context, page, close } = await openChromium({ build, args: ['--host-resolver-rules=MAP * 127.0.0.1'] })
  const wrap = (expression: string) => `(async () => ${expression})()`
  const own = await page('test.html')
  const web = await context.newPage()
  const devtools = await context.newCDPSession(own)
  await devtools.send('ServiceWorker.enable')
  // Playwright runs everything as if somebody had pressed something, and Chrome then says so in the web page as well
  const inside = async (expression: string): Promise<any> => {
    const { result, exceptionDetails } = await devtools.send('Runtime.evaluate', { expression: wrap(expression), awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  const sleep: Sleep = () => devtools.send('ServiceWorker.stopAllWorkers')
  const frameOf = (host?: string) => (host ? web.frames().find((frame) => frame.url().includes(`/${host}`))! : web.mainFrame())
  const tab: Tab = {
    evaluate: async (expression, host) => frameOf(host).evaluate(wrap(expression)),
    // again when it was cut off by a form on its way
    go: (url) => expect(() => web.goto(url, { waitUntil: 'domcontentloaded' })).toPass(),
    press: async (x, y, host) => {
      const corner = host && (await (await frameOf(host).frameElement()).boundingBox())
      return pressAt(web, x + (corner ? corner.x : 0), y + (corner ? corner.y : 0))
    },
    touch: (x, y) => web.touchscreen.tap(x, y),
    key: (key) => web.keyboard.press(key),
    forceColours: (on) => web.emulateMedia({ forcedColors: on ? 'active' : null }),
  }
  return { inside, tab, sleep, close }
}

const KEYS: Record<string, string> = {
  Enter: '\uE007', Tab: '\uE004', Backspace: '\uE003', Escape: '\uE00C', ArrowLeft: '\uE012', ArrowUp: '\uE013', ArrowRight: '\uE014', ArrowDown: '\uE015',
}

const firefox = async (build: string) => {
  // its own list of what was sent before opens over a field at the second press there, and takes the first Escape
  const prefs = { 'network.dns.forceResolve': '127.0.0.1', 'browser.formfill.enable': false }
  const { send, evaluate, page, close } = await openFirefox({ build, prefs })
  const inside = await page('test.html')
  const [{ context }] = (await send('browsingContext.getTree')).contexts
  const [{ context: window }] = (await send('browsingContext.getTree', { 'moz:scope': 'chrome' })).contexts
  const sleep: Sleep = () => evaluate(window, 'WebExtensionPolicy.getByID("vault@fkn.app").extension.terminateBackground()')
  const contextOf = async (host?: string) => {
    const [{ children }] = (await send('browsingContext.getTree', { root: context })).contexts
    return host ? children.find(({ url }: { url: string }) => url.includes(`/${host}`)).context : context
  }
  // a press on the page does not get into a frame of another website (162)
  let last = context
  const act = (type: string, actions: object[], pointerType = 'mouse') =>
    send('input.performActions', { context: last, actions: [{ type, id: type + pointerType, ...(type === 'pointer' && { parameters: { pointerType } }), actions }] })
  const press = (x: number, y: number, pointerType?: string) => {
    const move = { type: 'pointerMove', x: Math.round(x), y: Math.round(y) }
    return act('pointer', [move, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }], pointerType)
  }
  const tab: Tab = {
    evaluate: async (expression, host) => evaluate(await contextOf(host), expression),
    go: async (url) => {
      // the test build gives the keyboard to every page. The official one only to the tab in front, and there Tab can lead out of the page
      await evaluate(window, 'void (window.focus(), gBrowser.selectedTab = gBrowser.tabs[0], gBrowser.selectedBrowser.focus())')
      last = context
      await send('browsingContext.navigate', { context, url, wait: 'interactive' })
    },
    press: async (x, y, host) => {
      last = await contextOf(host)
      return press(x, y)
    },
    touch: (x, y) => press(x, y, 'touch'),
    key: (key) => act('key', ['keyDown', 'keyUp'].map((type) => ({ type, value: KEYS[key] ?? key }))),
    forceColours: (on) => evaluate(window, `Services.prefs.setIntPref('browser.display.document_color_use', ${on ? 2 : 0})`),
  }
  return { inside: inside.evaluate, tab, sleep, close }
}

const here = (name: string) => join(import.meta.dirname, name)
const bundle = (input: string, outDir: string, name: string) => {
  const rolldownOptions = { input: here(input), output: { entryFileNames: name } }
  return build({ configFile: false, logLevel: 'error', build: { outDir, emptyOutDir: false, target: 'esnext', rolldownOptions } })
}

export const STYLE = `<style>
  body { margin: 0; font: 15px system-ui }
  input { display: block; box-sizing: border-box; width: 260px; height: 38px; margin: 10px; padding: 0 12px }
  iframe { border: 0 }
</style>`

/** Answers `/any/path?<html>` with that html, under every name. */
const serve = async (folder: string) => {
  await bundle('react.mjs', folder, 'react.js')
  const scripts: Record<string, string> = {
    '/react.js': await readFile(join(folder, 'react.js'), 'utf8'),
    '/tools.js': await readFile(here('tools.js'), 'utf8'),
  }
  const server = createServer(({ url = '' }, response) => {
    const { pathname, search } = new URL(url, 'http://shop.example')
    if (scripts[pathname]) return response.setHeader('content-type', 'text/javascript').end(scripts[pathname])
    if (pathname === '/never') return
    response.setHeader('content-type', 'text/html; charset=utf-8')
    if (pathname.startsWith('/strict')) response.setHeader('content-security-policy', "default-src 'none'; script-src 'self'; require-trusted-types-for 'script'")
    // no frame gets in there that does not say it may. Only where the browser trusts the connection, so under a name such as `shop.localhost`
    if (pathname.startsWith('/alone')) response.setHeader('cross-origin-embedder-policy', 'require-corp')
    response.end(`<!doctype html><title>Shop</title>${STYLE}<script src="/tools.js"></script><body>${decodeURIComponent(search.slice(1))}`)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const stop = () => new Promise((done) => {
    server.close(done)
    server.closeAllConnections()
  })
  return { port: (server.address() as AddressInfo).port, stop }
}

/** The built extension, with the background of these tests and a page that stands in for the popup. */
const extend = async (folder: string, browser: 'chrome' | 'firefox') => {
  await cp(resolve(`build/${browser}`), folder, { recursive: true })
  await bundle('background.ts', folder, 'background.js')
  await bundle('popup.ts', folder, 'test.js')
  await writeFile(join(folder, 'test.html'), '<script type="module" src="test.js"></script>')
}

const start = async (browser: 'chrome' | 'firefox') => {
  const folder = await mkdtemp(join(tmpdir(), 'vault-page-'))
  await extend(folder, browser)
  const { port, stop } = await serve(folder)
  const { inside, tab, sleep, close } = await (browser === 'chrome' ? chromium : firefox)(folder)

  const address = (html: string, { host = 'shop.example', path = '/' } = {}) => `http://${host}:${port}${path}?${encodeURIComponent(html)}`
  const popup = (expression: string) =>
    inside(`(async (tab) => ${expression})((await chrome.tabs.query({})).find(({ url }) => url?.startsWith('http://')).id)`)
  /** Presses the middle of an element. */
  const press = async (selector: string, host?: string) => {
    const [x, y] = await tab.evaluate(`middle(${JSON.stringify(selector)})`, host)
    await tab.press(x, y, host)
  }
  const inFrame = (expression: string): Promise<any> => tab.evaluate(expression, FRAME).catch(() => undefined)
  /** Looks into what lies over the page, as only an extension can: `icon`, and the `frames` of the menu and the card. */
  const peek = (expression: string) =>
    popup(`(await chrome.scripting.executeScript({ target: { tabId: tab }, func: () => {
      const all = [...document.querySelectorAll('div[style="display: contents !important;"]')].map((host) => (chrome.dom?.openOrClosedShadowRoot(host) ?? host.openOrClosedShadowRoot).firstChild)
      const [icon, frames] = [all.find(({ localName }) => localName === 'button'), all.filter(({ localName }) => localName === 'iframe')]
      return ${expression}
    } }))[0].result`)
  return {
    ...tab,
    address,
    press,
    pressAt: tab.press,
    touchAt: tab.touch,
    peek,
    open: (html: string, options?: { host?: string, path?: string }) => tab.go(address(html, options)),
    type: async (text: string) => {
      for (const key of text) await tab.key(key)
    },
    /** What the background answers from now on. */
    give: (given: Given) => inside(`chrome.storage.session.set(${JSON.stringify(given)})`),
    /** Forgets what was given and what was heard. */
    forget: () => inside(`navigator.locks.request('heard', () => chrome.storage.session.clear())`),
    /** What the background says to a page and to its frames. */
    tell: (order: Order) => popup(`await chrome.tabs.sendMessage(tab, ${JSON.stringify(order)})`),
    /** All that the background heard of one kind, such as `typed`, or `call` from a frame of the extension. */
    heard: (kind: string): Promise<any[]> => inside(`(await chrome.storage.session.get({ heard: [] })).heard.filter((said) => '${kind}' in said)`),
    look: (kind?: 'card' | 'identity'): Promise<Seen[]> => popup(`await look(tab, ${kind && `(kind) => kind === '${kind}'`})`),
    fill: (seen: Seen, values: Values): Promise<string[]> => popup(`await type(...${JSON.stringify([seen, values])})`),
    /** Fills in an item of the vault, with all that it has. */
    fillItem: (seen: Seen, item: Partial<Entry>): Promise<string[]> => popup(`await typeItem(...${JSON.stringify([seen, { sites: [], parts: {}, lines: [], ...item }])})`),
    /** Looks into the frame of the menu or the card. Nothing when there is none. */
    inFrame,
    /** Presses a button in there, as soon as a press gets to it. */
    choose: async (name: string) => {
      const button = `[...document.querySelectorAll('button')].find((one) => (one.ariaLabel ?? (one.querySelector('b') ?? one).innerText) === ${JSON.stringify(name)})`
      const middle = '(({ left, top, width, height }) => [left + width / 2, top + height / 2])'
      await expect.poll(() => inFrame(`!!${button}`)).toBe(true)
      const [[left, top], [x, y]] = [await peek('(({ left, top }) => [left, top])(frames[0].getBoundingClientRect())'), await inFrame(`${middle}(${button}.getBoundingClientRect())`)]
      await expect.poll(() => tab.evaluate(`!!oursAt(${left + x}, ${top + y})`)).toBe(true)
      await tab.press(left + x, top + y)
    },
    inside,
    sleep,
    close: async () => {
      await close()
      await stop()
      await rm(folder, { recursive: true, force: true, maxRetries: 5 })
    },
  }
}

export type Rig = Awaited<ReturnType<typeof start>>

/** The same tests in both browsers. */
export const inBoth = (tests: (rig: () => Rig, name: 'chrome' | 'firefox') => void) => {
  for (const [name, browser] of [['Chromium', 'chrome'], ['Firefox', 'firefox']] as const) {
    test.describe(name, () => {
      let rig: Rig
      test.beforeAll(async () => { rig = await start(browser) })
      test.afterAll(() => rig?.close())
      tests(() => rig, browser)
    })
  }
}

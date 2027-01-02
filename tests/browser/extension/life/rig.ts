import { execFileSync } from 'node:child_process'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'

import { expect, test } from '@playwright/test'

import type { Bitwarden } from '../../../bitwarden'
import { addKey, standInPasskey, type Touch } from '../../hands'
import { openChromium, pressAt } from '../chromium'
import { openFirefox } from '../firefox'

type Evaluate = (expression: string) => Promise<any>
type Document = { url: string, evaluate: Evaluate, press: (button: string) => Promise<unknown> }
/** A page in a tab, with a real mouse and real keys. */
type Tab = {
  evaluate: Evaluate
  /** Its own document and those of its frames. */
  documents: () => Promise<Document[]>
  go: (url: string) => Promise<unknown>
  press: (x: number, y: number) => Promise<unknown>
  type: (text: string) => Promise<unknown>
  picture: () => Promise<Buffer>
}
type Browser = {
  /** How the addresses of the extension's own pages begin. */
  home: string
  /** Where its files are. With `isAllowed` no other test has the same ones. */
  build: string
  /** Every document that is open, in tabs and in frames. */
  documents: () => Promise<Document[]>
  /** The tab whose address begins like that, once it is there. */
  find: (url: string) => Promise<Tab>
  /** Opens another tab of the extension, once it runs again. */
  openOwn: () => Promise<unknown>
  /** Stops the background, as the browser does after 30 seconds. */
  sleep: () => Promise<unknown>
  /** A key of the extension over the tab in front, by its name in the manifest. */
  key: (command: string) => Promise<unknown>
  /** An entry of its right-click menu over that tab. */
  choose: (entry: string) => Promise<unknown>
  /** Presses its button in the toolbar over the tab with this address, which is in front. A popup that a script opens may do less. */
  pressButton: (url: string) => Promise<unknown>
  /** The file with the icon that is on the button now. */
  icon: () => Promise<string>
  /** What comes of each touch from now on. Firefox has a key of its own for tests, which knows only yes and no. */
  touch: (how: Touch) => Promise<unknown>
  /** The browser has a key for the website in this tab, and somebody touches it each time. */
  giveKey: (url: string) => Promise<unknown>
  /** Runs in the open popup, whose window is `view`, also in a private window. There no other page of the extension gets to it. */
  inPopup?: Evaluate
  /** Puts the button beside the address, or gives the extension the key that fills in a login, as a person does in Chromium. Firefox does both by itself. */
  byHand?: (what: 'button' | 'key') => Promise<unknown>
  /** Runs in the window of the browser itself, which only Firefox lets a test do. */
  inWindow?: Evaluate
  close: () => Promise<void>
}

export const TAB = '\uE004'
export const ENTER = '\uE007'
export const UP = '\uE013'
export const DOWN = '\uE015'
export const ESCAPE = '\uE00C'
const KEYS_OF: Record<string, string> = { [TAB]: 'Tab', [ENTER]: 'Enter', [UP]: 'ArrowUp', [DOWN]: 'ArrowDown', [ESCAPE]: 'Escape' }
export const PASSWORD = 'correct horse battery staple'
/** What stands in the fields of a page. */
export const VALUES = `[...document.querySelectorAll('input')].map(({ value }) => value)`

// Nobody can press the browser's own question in a test, so with `isAllowed` it has its answer already

const chromium = async (isAllowed: boolean, port: string): Promise<Browser> => {
  let build = 'build/life-chrome'
  if (isAllowed) {
    cpSync(build, (build += `-allowed-${test.info().parallelIndex}`), { recursive: true })
    const manifest = JSON.parse(readFileSync(`${build}/manifest.json`, 'utf8'))
    writeFileSync(`${build}/manifest.json`, JSON.stringify({ ...manifest, permissions: [...manifest.permissions, ...manifest.optional_permissions], optional_permissions: [] }))
  }
  // on its usual screen of 800 x 600 no popup gets its 600 px of height, and it is wider then by a scrollbar where that takes room
  const args = ['--screen-info={1920x1200}', `--host-resolver-rules=MAP *.bitwarden.com 127.0.0.1:${port}, MAP * 127.0.0.1`, '--ignore-certificate-errors', '--enable-unsafe-extension-debugging']
  const { context, documents, page, close } = await openChromium({ build, args })
  const session = await context.newCDPSession(context.pages()[0]!)
  await session.send('ServiceWorker.enable')
  const change = async (expression: string) => {
    const list = await context.newPage()
    await list.goto('chrome://extensions')
    await list.evaluate(`(async ({ developerPrivate }) => { ${expression} })(chrome)`)
    await list.close()
  }
  // or Chromium switches the extension off when it starts again, since it is not from its store
  await change('await developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })')
  const inBackground: Evaluate = (expression) => context.serviceWorkers()[0]!.evaluate(expression)
  // no test gets to the keys, the menus and the button of its window
  const say = (event: string, what: unknown) =>
    inBackground(`chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => ${event}.dispatch(${JSON.stringify(what)}, tab))`)
  await inBackground(`(({ setIcon }) => { chrome.action.setIcon = (given) => { globalThis.icon = given.path[16]; return setIcon(given) } })(chrome.action)`)
  return {
    home: 'chrome-extension://',
    build,
    documents,
    key: (command) => say('chrome.commands.onCommand', command),
    choose: (menuItemId) => say('chrome.contextMenus.onClicked', { menuItemId }),
    pressButton: async (url) => {
      const driver = await context.browser()!.newBrowserCDPSession()
      const { targetInfos } = await driver.send('Target.getTargets', { filter: [{ type: 'tab' }] })
      await driver.send('Extensions.triggerAction', { id: await inBackground('chrome.runtime.id'), targetId: targetInfos.find((tab) => tab.url === url)!.targetId })
    },
    icon: () => inBackground('globalThis.icon'),
    find: async (url) => {
      await expect.poll(() => context.pages().some((page) => page.url().startsWith(url))).toBe(true)
      const page = context.pages().findLast((page) => page.url().startsWith(url))!
      return {
        evaluate: (expression) => page.evaluate(`(async () => ${expression})()`),
        documents: () => documents(page),
        // again when it was cut off by a form on its way
        go: (url) => expect(() => page.goto(url)).toPass(),
        press: (x, y) => pressAt(page, x, y),
        type: async (text) => {
          // one that closes our frame can come up when that is gone, and Playwright says so. The tests look at what came of it
          for (const key of text) await page.keyboard.press(KEYS_OF[key] ?? key).catch(() => {})
        },
        picture: () => page.screenshot(),
      }
    },
    openOwn: () => expect(() => page('tab.html')).toPass({ timeout: 5000 }),
    sleep: () => session.send('ServiceWorker.stopAllWorkers'),
    // one of Chromium's own lives in a single tab, so the tab that the popup opens would have none
    touch: async (how) => {
      await context.addInitScript(standInPasskey, how)
      for (const page of context.pages()) if (page.url().startsWith('chrome-extension:')) await page.evaluate(standInPasskey, how)
    },
    giveKey: (url) => addKey(context.pages().find((page) => page.url() === url)!),
    byHand: (what) => change(`const [{ id: extensionId }] = await developerPrivate.getExtensionsInfo(); await developerPrivate.${
      what === 'button' ? 'updateExtensionConfiguration({ extensionId, pinnedToToolbar: true })' : `updateExtensionCommand({ extensionId, commandName: 'login', keybinding: 'Ctrl+Shift+L' })`
    }`),
    close,
  }
}

const EXTENSION = 'WebExtensionPolicy.getByID("vault@fkn.app")'
const KEYS = `Cc['@mozilla.org/webauthn/service;1'].getService(Ci.nsIWebAuthnService)`
const firefox = async (isAllowed: boolean, port: string): Promise<Browser> => {
  const build = 'build/life-firefox'
  const { send, go, evaluate, inWindow, allow, documents, close } = await openFirefox({
    build,
    prefs: {
      'network.dns.forceResolve': '127.0.0.1',
      'network.socket.forcePort': `443=${port}`,
      'extensions.webextOptionalPermissionPrompts': !isAllowed,
      // no real security key, and never the window of the system
      'security.webauth.webauthn_enable_softtoken': true,
      'security.webauth.webauthn_enable_usbtoken': false,
      'security.webauthn.enable_macos_passkeys': false,
    },
  })
  // the driver starts an extension twice in a row to allow private windows. Installed by a person, who allows them there, it starts once
  await send('webExtension.uninstall', { extension: 'vault@fkn.app' })
  await allow('add', { permissions: ['internal:privateBrowsingAllowed'] })
  await send('webExtension.install', { extensionData: { type: 'path', path: resolve(build) } })

  const key = await inWindow(`${KEYS}.addVirtualAuthenticator('ctap2_1', 'usb', true, true, true, true)`)

  type Context = { context: string, url: string, children: Context[] }
  const search = async (url: string) => ((await send('browsingContext.getTree')).contexts as Context[]).findLast((tab) => tab.url.startsWith(url))?.context
  /** The document in which a person is, maybe that of a frame. The driver gives keys to the one that it is told. */
  const withKeyboard = async (root: string): Promise<string> => {
    const [{ children }] = (await send('browsingContext.getTree', { root })).contexts as [Context]
    for (const { context } of children) {
      if (await evaluate(context, 'document.hasFocus() && document.activeElement !== document.body').catch(() => false)) return withKeyboard(context)
    }
    return root
  }
  return {
    // another one than before the second install, so a tab that was left from there is not taken for a new one
    home: await inWindow(`${EXTENSION}.getURL('')`),
    build,
    documents,
    find: async (url) => {
      await expect.poll(() => search(url)).toBeTruthy()
      const context = (await search(url))!
      const act = (type: string, actions: object[], where = context) => send('input.performActions', { context: where, actions: [{ type, id: type, actions }] })
      return {
        evaluate: (expression) => evaluate(context, expression),
        documents: () => documents(context),
        go: (url) => go(context, url),
        press: (x, y) => act('pointer', [{ type: 'pointerMove', x: Math.round(x), y: Math.round(y) }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]),
        type: async (text) => act('key', [...text].flatMap((value) => [{ type: 'keyDown', value }, { type: 'keyUp', value }]), await withKeyboard(context)),
        picture: async () => Buffer.from((await send('browsingContext.captureScreenshot', { context })).data, 'base64'),
      }
    },
    openOwn: async () => {
      await expect.poll(() => inWindow(`!!${EXTENSION}?.active`)).toBe(true)
      await inWindow(`void (gBrowser.selectedTab = gBrowser.addTrustedTab(${EXTENSION}.getURL('tab.html')))`)
    },
    sleep: () => inWindow(`${EXTENSION}.extension.terminateBackground()`),
    key: (command) => inWindow(`void ${EXTENSION}.extension.shortcuts.onCommand('${command}')`),
    choose: (menuItemId) => inWindow(`void ${EXTENSION}.extension.emit('webext-menu-menuitem-click', ${JSON.stringify({ menuItemId })}, gBrowser.selectedTab)`),
    pressButton: () => inWindow(`void document.getElementById('vault_fkn_app-BAP').click()`),
    icon: () => inWindow(`/[\\w-]+-16\\.png/.exec(document.getElementById('vault_fkn_app-BAP').style.getPropertyValue('--webextension-toolbar-image'))[0]`),
    touch: (how) => inWindow(`${KEYS}.setUserVerified('${key}', ${how === 'fine'})`),
    giveKey: async () => {},
    inWindow,
    inPopup: async (expression) => {
      const { value, error } = await inWindow(`new Promise((done) => {
        const { messageManager } = Services.wm.getMostRecentWindow('navigator:browser').document.querySelector('browser[webextension-view-type=popup]')
        const name = 'vault ' + Math.random()
        setTimeout(done, 2000, { error: 'the popup closed' })
        messageManager.addMessageListener(name, ({ data }) => done(data))
        messageManager.loadFrameScript('data:,' + encodeURIComponent('((view) => { try { sendAsyncMessage("' + name + '", { value: ' + ${JSON.stringify(expression)} + ' }) } catch (error) { sendAsyncMessage("' + name + '", { error: String(error) }) } })(content)'), false)
      })`)
      if (error) throw Error(error)
      return value
    },
    close,
  }
}

/** What the extension lays over a page is an element without a name, and only its place tells of the rest. */
const HOST = 'div[style="display: contents !important;"]:empty'
const HEAD = `<style>body { margin: 24px; font: 15px system-ui } input { display: block; box-sizing: border-box; width: 260px; height: 38px; margin: 10px 0; padding: 0 12px }</style>
<script>
  var came = 0
  new MutationObserver((all) => {
    for (const { addedNodes } of all) for (const node of addedNodes) if (node instanceof Element && node.matches('${HOST}')) came += 1
  }).observe(document, { childList: true, subtree: true })
</script>`

/** Answers `/any/path?<html>` with that html, under every name, on http and on https. At Bitwarden is the account that the test puts in `there`. */
const serve = async () => {
  const there: { bitwarden?: Bitwarden } = {}
  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const { url = '', method, headers } = request
    if (/\.bitwarden\.com$/.test(headers.host!)) {
      const text = Buffer.concat(await request.toArray()).toString()
      const body = headers['content-type']?.includes('form') ? new URLSearchParams(text) : text
      const { status, ...came } = await there.bitwarden!.fetch(`https://${headers.host}${url}`, { method, body, headers: headers as Record<string, string>, credentials: headers.cookie ? 'include' : 'omit' })
        .then(async (answer) => ({ status: answer.status, text: await answer.text() }))
      return void response.writeHead(status).end(came.text)
    }
    const { pathname, search } = new URL(url, 'http://shop.example')
    // some websites never come to an end of their loading
    if (pathname === '/never') return
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(`<!doctype html><title>Shop</title>${HEAD}${pathname === '/in' ? '<h1>Welcome</h1><img src="/never">' : decodeURIComponent(search.slice(1))}`)
  }
  const pem = execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=shop.example', '-keyout', '-', '-out', '-'], { stdio: ['ignore', 'pipe', 'ignore'] })
  const servers = { http: createServer(answer), https: createSecureServer({ key: pem, cert: pem }, answer) }
  for (const server of Object.values(servers)) await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return {
    there,
    originOf: (host: string, scheme: keyof typeof servers = 'https') => `${scheme}://${host}:${(servers[scheme].address() as AddressInfo).port}`,
    stop: () => {
      for (const server of Object.values(servers)) {
        server.closeAllConnections()
        server.close()
      }
    },
  }
}

/** What a person does on a screen of the extension, whose window is `view`. While a dialog is open nothing else can be pressed. */
const HANDS = `({
  text: () => view.document.body.innerText,
  find: (name, row) => {
    const part = row ? [...view.document.querySelectorAll('li')].find((one) => one.innerText.includes(row)) : view.document.querySelector('dialog') ?? view.document
    const found = [...part.querySelectorAll('button, a'), ...part.querySelectorAll('.check')].find((one) => one.innerText.trim().split('\\n').includes(name) || one.ariaLabel === name)
    if (!found) throw Error('no button ' + name + ' in: ' + view.document.body.innerText)
    return found
  },
  field: (label) => {
    const found = [...view.document.querySelectorAll('input, textarea, select')].find((one) => one.ariaLabel === label || one.labels[0]?.innerText === label)
    if (!found) throw Error('no field ' + label + ' in: ' + view.document.body.innerText)
    return found
  },
  type(label, text) {
    const field = this.field(label)
    field.value = [...(field.options ?? [])].find((one) => one.text === text)?.value ?? text
    for (const name of ['input', 'change']) field.dispatchEvent(new view.Event(name, { bubbles: true }))
  },
})`
const MIDDLE = '(({ x, y, width, height }) => [x + width / 2, y + height / 2])'
const OURS = `(x, y) => !!document.elementFromPoint(x, y)?.matches('${HOST}')`
/** Where a frame of the extension begins. The icon is not as wide. */
const CORNER = `(() => {
  const isOurs = ${OURS}
  for (let y = 2; y < innerHeight; y += 6) for (let x = 2; x < innerWidth; x += 12) {
    if (!isOurs(x, y) || !isOurs(x + 60, y)) continue
    let [left, top] = [x, y]
    while (isOurs(x + 30, top - 1)) top -= 1
    while (isOurs(left - 1, top + 20)) left -= 1
    return [left, top]
  }
})()`

const start = async (name: 'chrome' | 'firefox', isAllowed: boolean) => {
  const { there, originOf, stop } = await serve()
  const browser = await { chrome: chromium, firefox }[name](isAllowed, new URL(originOf('localhost')).port)
  const close = async () => {
    await browser.close()
    stop()
  }
  const findOwn = () => browser.find(browser.home)
  // the tab that opens by itself after installing
  let own = await findOwn().catch(async (error) => {
    await close()
    throw error
  })
  const inside: Evaluate = (expression) => own.evaluate(expression)
  /** Asks the background as the screens do. */
  const ask = (call: string, ...given: unknown[]) => inside(`chrome.runtime.sendMessage(${JSON.stringify({ call, given })})`)
  /** As a person does it, since Firefox asks them something only after a real press, and about what they really typed. */
  const pressOwn = async (what: string) => {
    const [x, y] = await inside(`${MIDDLE}(((view) => ${HANDS}.${what})(window).getBoundingClientRect())`)
    await own.press(x, y)
  }

  const inPopup: Evaluate = browser.inPopup ?? ((expression) => inside(`((view) => ${expression})(chrome.extension.getViews({ type: 'popup' })[0])`))

  const screen = (evaluate: Evaluate) => {
    const act = (expression: string) => evaluate(`${HANDS}.${expression}`)
    return {
      text: (): Promise<string> => act('text()').catch(() => ''),
      /** `row` is some of the text of a row, for a button that each of them has. */
      press: (button: string, row?: string) => act(`find(${JSON.stringify([button, row]).slice(1, -1)}).click()`),
      type: (label: string, text: string) => act(`type(${JSON.stringify(label)}, ${JSON.stringify(text)})`),
      valueOf: (label: string): Promise<string> => act(`field(${JSON.stringify(label)}).value`),
    }
  }

  return {
    ...browser,
    there,
    originOf,
    inside,
    own: {
      ...screen((expression) => inside(`((view) => ${expression})(window)`)),
      press: (button: string) => pressOwn(`find(${JSON.stringify(button)})`),
      type: async (label: string, text: string) => {
        await pressOwn(`field(${JSON.stringify(label)})`)
        await own.type(text)
      },
    },
    /** The extension starts again, as it does for an update, or because of `what`. Its tabs are gone then, so it opens another one. */
    restart: async (what = () => inside('chrome.runtime.reload()')) => {
      await what().catch(() => {})
      await expect.poll(() => inside('true').catch(() => false)).toBe(false)
      await browser.openOwn()
      own = await findOwn()
    },
    popup: {
      ...screen(inPopup),
      evaluate: inPopup,
      isOpen: (): Promise<boolean> => inPopup('!!view').catch(() => false),
      /** As the button in the toolbar opens it. Now and then Chromium (159) has no active window for a moment, and then opens none. */
      open: () => expect(() => inside('chrome.action.openPopup()')).toPass({ timeout: 5000 }),
      close: () => inPopup('void view.setTimeout(() => view.close())').catch(() => {}),
      /** The popup as a window of its own, once it is there. */
      findWindow: async () => {
        const { evaluate } = await browser.find(await inside(`chrome.runtime.getURL('popup.html')`))
        return screen((expression) => evaluate(`((view) => ${expression})(window)`))
      },
    },
    ask,
    /** Makes a choice of the settings, once the background is through with what it was asked before. */
    set: async (change: object) => {
      await ask('status')
      await inside(`chrome.storage.local.set(${JSON.stringify(change)})`)
    },
    /** The clipboard, which each of these browsers has for itself. */
    clipboard: {
      read: (): Promise<string> => inside(`((field) => { document.body.append(field); field.focus(); document.execCommand('paste'); field.remove(); return field.value })(document.createElement('textarea'))`),
      write: (text: string) => inside(`((field) => { field.value = ${JSON.stringify(text)}; document.body.append(field); field.select(); document.execCommand('copy'); field.remove() })(document.createElement('textarea'))`),
    },
    /** Opens a web page in a new tab in front, or in a new `window`. */
    visit: async (html: string, { host = 'shop.example', scheme = 'https', window }: { host?: string, scheme?: 'http' | 'https', window?: object } = {}) => {
      const address = (html: string) => new URL(`${originOf(host, scheme)}/${crypto.randomUUID()}?${encodeURIComponent(html)}`).href
      const url = address(html)
      const open = window ? `chrome.windows.create({ ...${JSON.stringify(window)}, url }).then(({ tabs }) => tabs[0])` : 'chrome.tabs.create({ url })'
      const { id, windowId } = await inside(`((url) => ${open})(${JSON.stringify(url)})`)
      const tab = await browser.find(url)
      await expect.poll(() => tab.evaluate('document.readyState').catch(() => '')).toBe('complete')
      const press = async (selector: string) => {
        const [x, y] = await tab.evaluate(`${MIDDLE}(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect())`)
        await tab.press(x, y)
      }
      return {
        ...tab,
        id: id as number,
        url,
        show: () => inside(`Promise.all([chrome.windows.update(${windowId}, { focused: true }), chrome.tabs.update(${id}, { active: true })]).then(() => {})`),
        /** Another page on the same website. */
        address,
        press,
        fill: async (texts: Record<string, string>) => {
          for (const [selector, text] of Object.entries(texts)) {
            await press(selector)
            await tab.type(text)
          }
        },
        values: (): Promise<string[]> => tab.evaluate(VALUES).catch(() => []),
        text: (): Promise<string> => tab.evaluate('document.body.innerText').catch(() => ''),
        badge: (): Promise<string> => inside(`chrome.action.getBadgeText({ tabId: ${id} })`),
        /** Runs as a script of the extension does it in this page. */
        inPage: (func: string) => inside(`chrome.scripting.executeScript({ target: { tabId: ${id} }, func: ${func} }).then(([{ result }]) => result)`),
        /** How many icons, menus and cards the extension has put into this page since it was loaded. */
        came: (): Promise<number> => tab.evaluate('came'),
        /** The menu at a field, or the card, which are frames of the extension in the page. */
        frame: (() => {
          const evaluate: Evaluate = async (expression) => (await tab.documents()).findLast(({ url }) => url.includes('/inside.html#'))!.evaluate(expression)
          const inFrame = (expression: string) => evaluate(`((view) => ${HANDS}.${expression})(window)`)
          return {
            evaluate,
            /** It is there, and takes a press. Also in a frame of the page. */
            isOpen: async () => (await Promise.all((await tab.documents()).map(({ evaluate }) => evaluate(CORNER).catch(() => {})))).some(Boolean),
            /** How high it is, as any page can find out. */
            height: (): Promise<number> => tab.evaluate(`(() => {
              const [left, top] = ${CORNER}
              return Array.from({ length: innerHeight }, (_, y) => y).filter((y) => y >= top && (${OURS})(left + 30, y)).length
            })()`),
            text: (): Promise<string> => inFrame('text()').catch(() => ''),
            type: (label: string, text: string) => inFrame(`type(${JSON.stringify(label)}, ${JSON.stringify(text)})`),
            /** As a person does it, since nothing else counts there, and once it takes a press. */
            press: async (button: string, row?: string) => {
              const found = `((view) => ${HANDS}.find(${JSON.stringify([button, row]).slice(1, -1)}))(window)`
              const where = async () => {
                const [[left, top], [x, y]] = await Promise.all([tab.evaluate(CORNER), evaluate(`${MIDDLE}(${found}.getBoundingClientRect())`)])
                return [left + x, top + y] as const
              }
              await expect(where).toPass({ timeout: 15_000 })
              await tab.press(...(await where()))
            },
          }
        })(),
        /** Presses the icon in the field that has the keyboard. */
        pressIcon: async () => {
          const found = `(() => {
            const { right, top, height } = document.activeElement.getBoundingClientRect()
            const x = Array.from({ length: 60 }, (_, at) => right - at).find((x) => (${OURS})(x, top + height / 2))
            return x && [x - 8, top + height / 2]
          })()`
          await expect.poll(() => tab.evaluate(found)).toBeTruthy()
          const [x, y] = await tab.evaluate(found)
          await tab.press(x, y)
        },
      }
    },
    close,
  }
}
export type Rig = Awaited<ReturnType<typeof start>>

/** The same tests in both browsers, each with a fresh one, where the extension was just installed. */
export const inBoth = (tests: (rig: () => Rig, name: 'chrome' | 'firefox') => void, isAllowed = false) => {
  for (const name of ['chrome', 'firefox'] as const) {
    test.describe(name, () => {
      test.describe.configure({ mode: 'parallel', timeout: 90_000 })
      let rig: Rig | undefined
      test.beforeEach(async () => { rig = await start(name, isAllowed) })
      test.afterEach(async () => {
        await rig?.close()
        rig = undefined
      })
      tests(() => rig!, name)
    })
  }
}

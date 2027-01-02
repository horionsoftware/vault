// The screens in a normal page: `?popup` or `?tab` with a stand-in of the extension's side, else with the website's own. FKN is a stand-in in all
import { render } from 'preact'

import { left } from '../../../src/extension/left'
import { startPin } from '../../../src/extension/pin'
import { scan } from '../../../src/extension/scan'
import { settings } from '../../../src/extension/settings'
import { App } from '../../../src/screens/app'
import type { Draft, Host, Left, Page } from '../../../src/screens/host'
import { move } from '../../../src/screens/place'
import { alone, store } from '../../../src/vault/disk'
import { startVault, type Vault } from '../../../src/vault/vault'
import { reach, signIn } from './fkn'

globalThis.close = () => void standIn.calls.push(['close'])

/** One of `chrome.storage`, which a reload of this page does not clear either. */
const area = (of: string) => {
  const all = () => JSON.parse(sessionStorage.getItem(of) ?? '{}')
  const write = (next: object) => sessionStorage.setItem(of, JSON.stringify(next))
  return {
    get: async () => all(),
    set: async (change: object) => write({ ...all(), ...change }),
    remove: async (names: string | string[]) => write(Object.fromEntries(Object.entries(all()).filter(([name]) => ![names].flat().includes(name)))),
  }
}
const captureVisibleTab = async () => (await standIn.shows) ?? Promise.reject(new Error("Either the '<all_urls>' or 'activeTab' permission is required."))
Object.assign(globalThis, { chrome: { storage: { local: area('local'), session: area('session') }, tabs: { captureVisibleTab } } })
const { session } = chrome.storage

const asked = new URLSearchParams(location.search)
const origin = asked.get('page') ?? 'https://shop.example'
const owner = (address: string) => new URL(address).host.split('.').slice(-2).join('.')
const page: Page = {
  href: new URL(origin).href,
  kinds: async () => (asked.get('kinds') ?? 'username password').split(' '),
  isNear: (address) => owner(address) === owner(origin),
  fill: async (id, given) => {
    const answer = given?.frame === standIn.fills || standIn.fills
    if (answer === true) await vault.use(id)
    // whoever sees the call can go by it that the use is written
    standIn.calls.push(['fill', id, given])
    return answer
  },
  scan: () => scan(1),
}

const real = startVault(store, alone, reach)
const pin = startPin(real)
/** As the popup does it: it goes on where it was left. */
const was: Left = asked.has('popup') ? await left.read() : {}
if (was.place) move(was.place, true)

/** In place of the icon that Chrome has of a website. */
const iconOf = (address: string) => {
  standIn.drawn += 1
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#2a5cab" d="M0 0h16v16H0z"/><text x="8" y="12" font-size="11" text-anchor="middle" fill="#fff">${new URL(address).host[0]}</text></svg>`)}`
}

/** What the extension does with a Bitwarden account. */
const meets = (name: string) => async (...given: unknown[]) => {
  standIn.calls.push([name, ...given])
  const { next } = standIn
  if (next instanceof Error) throw next
  if (next !== 'no') standIn.bitwarden = next
  return next !== 'no'
}
const act = (name: string) => async () => void (await meets(name)())

/** The first of the steps is among the settings, too. */
const SAVING = standIn.steps[0]!
const extension = (): Host => ({
  vault: {
    ...real,
    status: async () => ({ ...(await real.status()), pin: await pin.length(), bitwarden: standIn.bitwarden }),
    lock: () => {
      real.lock()
      void session.remove('left')
    },
  },
  pin,
  hearsLock: true,
  listen: (heard) => {
    standIn.tell = heard
    return () => {}
  },
  signIn: () => real.signIn(signIn),
  bitwarden: { connect: meets('connect'), agree: act('agree'), meet: act('meet'), drop: act('drop') },
  settings,
  draft: {
    read: async () => (vault.key() && (await session.get<{ draft?: Draft }>()).draft) || undefined,
    write: (draft) => (draft ? session.set({ draft }) : session.remove('draft')),
  },
  copied: (text) => void standIn.calls.push(['copied', text]),
  iconOf,
  shortcut: { read: async () => 'Ctrl+Shift+L', change: async () => void standIn.calls.push(['change']) },
  saving: {
    name: SAVING,
    read: async () => !standIn.steps.includes(SAVING),
    turn: async (isOff) => {
      // a browser grants a permission only inside of the press
      if (event?.isTrusted) standIn.steps = [...(isOff ? [] : [SAVING]), ...standIn.steps.filter((name) => name !== SAVING)]
    },
  },
  ...(asked.has('popup') && {
    page: asked.has('alone') ? undefined : page,
    openTab: async (place) => void standIn.calls.push(['openTab', place]),
    popOut: async () => void standIn.calls.push(['popOut']),
    left: was,
    leave: (change) => void left.write(Object.assign(was, change)),
  }),
  ...(asked.has('tab') && {
    steps: async () => standIn.steps.map((name) => ({
      name,
      ...(name !== 'Pin Vault' && { start: async () => {
        // a browser grants a permission only inside of the press
        if (event?.type === 'click') standIn.steps = standIn.steps.filter((other) => other !== name)
      } }),
    })),
  }),
})

// it has listeners and timers, so it is loaded only where it is used
const host = asked.has('popup') || asked.has('tab') ? extension() : (await import('../../../src/site/host')).host
const vault = (standIn.vault = host.vault as Vault)

// as the extension does it: open until the browser closes
const last = sessionStorage.getItem('key')
if (last) await vault.unlock(Uint8Array.fromHex(last))
addEventListener('pagehide', () => sessionStorage.setItem('key', vault.key()?.toHex() ?? ''))

render(<App host={host} />, document.getElementById('app')!)

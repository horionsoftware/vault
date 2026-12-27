// The screens in a normal page: `?popup` or `?tab` with a stand-in of the extension's side, else with the website's own. FKN is a stand-in in all
import { render } from 'preact'

import { App } from '../../../src/screens/app'
import { type Draft, type Host, type Page, type Settings, SETTINGS } from '../../../src/screens/host'
import { alone, store } from '../../../src/vault/disk'
import type { Bytes } from '../../../src/vault/file'
import { startVault, type Vault } from '../../../src/vault/vault'
import { reach, signIn } from './fkn'

globalThis.close = () => void standIn.calls.push(['close'])

const session = <T,>(name: string) => ({
  read: async () => JSON.parse(sessionStorage.getItem(name) ?? 'null') as T | null,
  write: async (value?: T) => sessionStorage.setItem(name, JSON.stringify(value ?? null)),
})

const key = session<string>('key')
const settings = session<Settings>('settings')
const draft = session<Draft>('draft')
const DEFAULT: Settings = { ...SETTINGS, never: ['https://news.example'] }

const asked = new URLSearchParams(location.search)
const origin = asked.get('page') ?? 'https://shop.example'
const owner = (address: string) => new URL(address).host.split('.').slice(-2).join('.')
const page: Page = {
  href: new URL(origin).href,
  kinds: (asked.get('kinds') ?? 'username password').split(' ').filter(Boolean),
  isNear: (address) => owner(address) === owner(origin),
  fill: async (...given) => {
    standIn.calls.push(['fill', ...given])
    return standIn.fills
  },
}

const real = startVault(store, alone, reach)
let pin: { text: string, key: Bytes } | undefined
const extension = (): Host => ({
  vault: { ...real, status: async () => ({ ...(await real.status()), pin: pin?.text.length }) },
  pin: {
    set: async (text) => void (pin = text ? { text, key: real.key()! } : undefined),
    open: async (text) => {
      if (text !== pin?.text) return false
      await real.unlock(pin.key)
      return true
    },
  },
  hearsLock: true,
  listen: (heard) => {
    standIn.tell = heard
    return () => {}
  },
  signIn,
  settings: {
    read: async () => ({ ...DEFAULT, ...(await settings.read()) }),
    write: async (change) => settings.write({ ...DEFAULT, ...(await settings.read()), ...change }),
  },
  draft: { read: async () => (vault.key() && (await draft.read())) || undefined, write: draft.write },
  shortcut: { read: async () => 'Ctrl+Shift+L', change: async () => void standIn.calls.push(['change']) },
  ...(asked.has('popup') && {
    page: asked.has('alone') ? undefined : page,
    openTab: async (place) => void standIn.calls.push(['openTab', place]),
    popOut: async () => void standIn.calls.push(['popOut']),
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
const last = await key.read()
if (last) await vault.unlock(Uint8Array.fromHex(last))
addEventListener('pagehide', () => key.write(vault.key()?.toHex()))

render(<App host={host} />, document.getElementById('app')!)

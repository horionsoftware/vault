import type { Draft, Host } from '../screens/host'
import type { Background } from './background'
import { far } from './bridge'
import { iconOf } from './icons'
import { saving } from './saving'
import { SENT } from './sent'
import { settings } from './settings'

export const background = far<Background>()

/** Beside a private window nothing is written to the disk by itself: neither what somebody used nor what the generator made, which only waits in memory. */
const quiet: Host['vault'] = Object.assign(Object.create(background), { use: async () => {}, keepMade: (made: string) => background.keepMade(made, true) })
export const vaultFor = (isPrivate?: boolean): Host['vault'] => (isPrivate ? quiet : background)

/** Firefox asks the person before anything leaves. The question comes first after the press, or Firefox does not ask. */
const mayLeave = async () => import.meta.env.MODE !== 'firefox' || browser.permissions.request({ data_collection: SENT })

/** What the popup and the tab have in common. */
export const host: Host = {
  vault: background,
  listen: (heard) => {
    const hear = (message: object) => {
      if ('changed' in message) heard()
    }
    chrome.runtime.onMessage.addListener(hear)
    return () => chrome.runtime.onMessage.removeListener(hear)
  },
  signIn: async () => (await mayLeave()) && background.signIn(),
  bitwarden: {
    connect: async (account) => {
      const isLet = await mayLeave()
      if (isLet) await background.connectBitwarden(account)
      return isLet
    },
    agree: background.agreeBitwarden,
    sync: async () => void ((await mayLeave()) && (await background.syncBitwarden())),
    drop: background.dropBitwarden,
  },
  pin: { set: background.setPin, open: background.openWithPin },
  hearsLock: !!chrome.idle,
  settings: {
    read: settings.read,
    write: async (change) => {
      await settings.write(change)
      await background.use()
    },
  },
  draft: {
    read: async () => {
      const { draft } = await chrome.storage.session.get<{ draft?: Draft | string }>('draft')
      return typeof draft === 'object' ? draft : undefined
    },
    write: (draft) => (draft ? chrome.storage.session.set({ draft }) : chrome.storage.session.remove('draft')),
  },
  copied: (text) => void background.copied(text),
  iconOf,
  saving,
  shortcut: {
    read: async () => (await chrome.commands.getAll()).find(({ name }) => name === 'login')?.shortcut,
    change: async () => {
      if (import.meta.env.MODE === 'firefox') await (chrome.commands as unknown as { openShortcutSettings: () => Promise<void> }).openShortcutSettings()
      else await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })
    },
  },
}

// Whoever loaded a folder by hand can have a newer build in it by now, while the browser still runs the background from before. That one does not know what
// these pages ask
if (import.meta.env.BUILD) void background.build().catch(() => 0).then((build) => build === import.meta.env.BUILD || chrome.runtime.reload())

// what is new in a Bitwarden account comes in by the time that somebody looks
void background.meetBitwarden().catch(() => {})
// opening one of these pages counts too
void background.use()
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => void background.use(), true)

/**
 * Firefox (159) asks whether it should keep what stands in a password field as soon as its form is sent, before any listener hears of that. Here it would
 * be the main password. So no form of these pages is sent, and its listeners hear of it all the same.
 */
HTMLFormElement.prototype.requestSubmit = function () {
  if (this.reportValidity()) this.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
}
// Enter in a field comes as a click on the button, too
addEventListener('click', (event) => {
  const { form, type } = (event.target as Element).closest('button') ?? {}
  if (!form || type !== 'submit') return
  event.preventDefault()
  form.requestSubmit()
})

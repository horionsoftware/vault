import type { Host } from '../screens/host'
import { background, host } from './host'
import { ofBrowser, saving } from './saving'

/** Firefox tells about hidden tabs once, when the first one is hidden: the one that a sync needs. */
const hasHidden = async () => (await chrome.tabs.query({ url: 'https://vault.fkn.app/carry/*' })).some((tab) => 'hidden' in tab && tab.hidden)

/** What is left to do in this browser. */
export const steps: NonNullable<Host['steps']> = async () => [
  ...((await ofBrowser())?.value === false ? [] : [{ name: saving.name, start: () => saving.turn(true) }]),
  ...((await chrome.action.getUserSettings()).isOnToolbar ? [] : [{ name: 'Pin Vault' }]),
  // Chrome (151 to 160) gives Ctrl+Shift+L to no extension by itself, only a person can
  ...((await host.shortcut!.read()) ? [] : [{ name: 'Set the autofill shortcut', start: host.shortcut!.change }]),
  ...(import.meta.env.MODE === 'firefox' && !(await hasHidden()) ? [{ name: 'Press Keep Tabs Hidden', start: async () => void (await background.hideTab()) }] : []),
]

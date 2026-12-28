import { code } from '../vault/code'
import { make } from '../vault/maker'
import type { Vault } from '../vault/vault'
import { copy } from './clipboard'
import type { Fills } from './fills'
import { openPopup } from './left'
import type { Made } from './made'
import { settings } from './settings'

/**
 * The menu of a right click. It says the same on every page and names no item: Chrome (159) writes these words to the disk as they are, in the file
 * `Extension State` of the profile.
 */
const ENTRIES = [
  ['login', 'Autofill login'], ['username', 'Copy username'], ['password', 'Copy password'], ['code', 'Copy verification code'], [],
  ['identity', 'Autofill identity'], ['card', 'Autofill card'], [],
  ['make', 'Generate password (copied)'],
]
export const showEntries = async () => {
  await chrome.contextMenus.removeAll()
  if (!(await settings.read()).rightClick) return
  ENTRIES.forEach(([id, title], at) => chrome.contextMenus.create({
    id: id ?? `line ${at}`, title, type: title ? 'normal' : 'separator', contexts: ['page', 'frame', 'editable', 'selection', 'link', 'image'], documentUrlPatterns: ['*://*/*'],
  }))
}

/** What the keyboard and a right click start in a web page. Where the person has to say more, it goes on in the popup. */
export const startPresses = (vault: Pick<Vault, 'key'> & Pick<Made, 'memory' | 'keepMade'>, fills: Fills, lock: () => Promise<void>) => {
  const makeOne = async (tab?: chrome.tabs.Tab) => {
    if (!vault.key()) return
    const { choices } = await vault.memory()
    const made = await make({ ...choices, kind: choices.kind === 'words' ? 'words' : 'password' })
    await copy(made)
    await vault.keepMade(made, tab?.incognito)
  }
  const fill = async (tab: chrome.tabs.Tab, id: string) => {
    // a frame of another site needs a yes
    if (typeof (await fills.fill(tab.id!, id)) === 'string') await openPopup(tab, `fill/${id}`)
  }
  const isWeb = ({ url }: chrome.tabs.Tab) => /^https?:/.test(url ?? '')

  return {
    /** A `command` of the manifest: the item of this type that was used last, and pressed again soon after that the next one. */
    key: async (command: string, tab?: chrome.tabs.Tab) => {
      if (command === 'lock') return lock()
      if (command === 'make') return makeOne(tab)
      if (!tab || !isWeb(tab)) return
      if (!vault.key()) return openPopup(tab, `fill/${command}`)
      const item = await fills.next(tab, command)
      if (item) await (item.entry.reprompt ? openPopup(tab, `fill/${item.id}`) : fill(tab, item.id))
    },
    /** The one item that fits. When there are more, or none, the popup has them. */
    click: async (entry: string, tab?: chrome.tabs.Tab) => {
      if (!tab || !isWeb(tab)) return
      if (entry === 'make' && vault.key()) return makeOne(tab)
      const isFill = ['login', 'card', 'identity'].includes(entry)
      const all = (await fills.fitting(tab.url!)).filter(({ entry: { type, [entry as 'username']: value } }) => (isFill ? type === entry : type === 'login' && value))
      const [item] = all
      if (!item || all.length > 1) return openPopup(tab, '')
      if (item.entry.reprompt) return openPopup(tab, `${isFill ? 'fill' : 'view'}/${item.id}`)
      if (isFill) return fill(tab, item.id)
      const value = item.entry[entry as 'username' | 'password' | 'code']!
      await copy(entry === 'code' ? await code(value).then((now) => now.code, () => value) : value)
    },
  }
}

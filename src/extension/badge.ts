import type { Vault } from '../vault/vault'
import type { Fills } from './fills'
import { settings } from './settings'

const iconOf = (name: string) => ({ path: { 16: `${name}-16.png`, 32: `${name}-32.png` } })

/** Keeps the number of logins for a page on the button, in the tab in front of each window, and a lock on it while the vault is locked. */
export const startBadge = (vault: Pick<Vault, 'key' | 'status'>, fills: Pick<Fills, 'fitting'>) => {
  // Firefox would make it red, and nothing is wrong
  void chrome.action.setBadgeBackgroundColor({ color: '#2a5cab' })
  void chrome.action.setBadgeTextColor({ color: '#fff' })

  const show = async () => {
    const { count } = await settings.read()
    await chrome.action.setIcon(iconOf(!vault.key() && (await vault.status()).vault ? 'shut' : 'icon'))
    await Promise.all((await chrome.tabs.query({ active: true })).map(async ({ id, url }) => {
      const found = count && /^https?:/.test(url ?? '') ? (await fills.fitting(url!)).filter(({ entry }) => entry.type === 'login').length : 0
      await chrome.action.setBadgeText({ tabId: id, text: found > 9 ? '9+' : found ? String(found) : '' }).catch(() => {}) // the tab is gone
    }))
  }
  return show
}

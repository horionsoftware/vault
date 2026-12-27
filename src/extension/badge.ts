import type { Fills } from './fills'
import { settings } from './settings'

/** Keeps the number of logins for a page on the button, in the tab in front of each window. */
export const startBadge = (fills: Pick<Fills, 'fitting'>) => {
  // Firefox would make it red, and nothing is wrong
  void chrome.action.setBadgeBackgroundColor({ color: '#2a5cab' })
  void chrome.action.setBadgeTextColor({ color: '#fff' })

  const show = async () => {
    const { count } = await settings.read()
    await Promise.all((await chrome.tabs.query({ active: true })).map(async ({ id, url }) => {
      const found = count && /^https?:/.test(url ?? '') ? (await fills.fitting(url!)).filter(({ entry }) => entry.type === 'login').length : 0
      await chrome.action.setBadgeText({ tabId: id, text: found > 9 ? '9+' : found ? String(found) : '' }).catch(() => {}) // the tab is gone
    }))
  }
  return show
}

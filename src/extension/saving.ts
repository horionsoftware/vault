import type { Host } from '../screens/host'

const browserName = import.meta.env.MODE === 'firefox' ? 'Firefox' : navigator.userAgent.includes(' Edg/') ? 'Edge' : 'Chrome'
const privacy = { permissions: ['privacy' as const] }

/** How the browser's own password saving stands, and nothing before the person allowed Vault to ask. */
export const ofBrowser = async () => ((await chrome.permissions.contains(privacy)) ? chrome.privacy.services.passwordSavingEnabled.get({}) : undefined)

export const saving: NonNullable<Host['saving']> = {
  name: `Turn off ${browserName}'s password saving`,
  read: async () => (await ofBrowser())?.levelOfControl === 'controlled_by_this_extension',
  turn: async (isOff) => {
    // the first thing after the press, or Firefox does not ask the person
    if (!(await chrome.permissions.request(privacy))) return
    const { passwordSavingEnabled } = chrome.privacy.services
    await (isOff ? passwordSavingEnabled.set({ value: false }) : passwordSavingEnabled.clear({}))
  },
}

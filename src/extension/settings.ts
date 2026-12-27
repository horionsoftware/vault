import { type Settings, SETTINGS } from '../screens/host'

export const settings = {
  read: async (): Promise<Settings> => ({ ...SETTINGS, clear: 300, ...(await chrome.storage.local.get<Partial<Settings>>()) }),
  write: async (change: Partial<Settings>) => {
    await chrome.storage.local.set(change)
    // the browser leaves out what is `undefined`, and the value before would stay
    await chrome.storage.local.remove(Object.entries(change).flatMap(([name, value]) => (value === undefined ? [name] : [])))
  },
}

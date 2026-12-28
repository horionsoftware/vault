import type { Draft, Left } from '../screens/host'
import { toEntry } from '../vault/entry'
import type { Fields } from '../vault/items'

const TIME = 120_000

/** Where the popup was left, or where it goes on with what somebody began in a web page. In memory alone, and gone with the lock. */
export const left = {
  read: async (): Promise<Left> => {
    const { left } = await chrome.storage.session.get<{ left?: Left & { at: number } }>('left')
    if (!left || Date.now() - left.at > TIME) return {}
    const { at: _, ...rest } = left
    return rest
  },
  write: (left: Left) => chrome.storage.session.set({ left: { ...left, at: Date.now() } }),
}

/**
 * Opens the popup, at a `place` or where it was left. A window that a website opened for itself has no button of ours, so there the popup is a window as well.
 * So it is where the browser opens none, such as Firefox while a question of its own is open.
 */
export const openPopup = async ({ id, windowId }: chrome.tabs.Tab, place?: string) => {
  if (place !== undefined) await left.write({ place })
  const { type } = await chrome.windows.get(windowId)
  await (type === 'normal' ? chrome.action.openPopup({ windowId }).catch(() => openWindow(id)) : openWindow(id))
}
export const openWindow = (tabId?: number, stays = false) => chrome.windows.create({ type: 'popup', url: `popup.html?${tabId}${stays ? '&stays' : ''}`, width: 480, height: 640 })
/** Opens the form of a new item in the popup, with what is known of it. */
export const openForm = async (tab: chrome.tabs.Tab, id: string, fields: Fields, origin: string) => {
  const { draft } = await chrome.storage.session.get<{ draft?: Draft | string }>('draft')
  const entry = toEntry(fields)
  const others = Array.isArray(draft) ? draft.filter((one) => one.id !== id) : []
  await chrome.storage.session.set({ draft: [...others, { id, before: entry, after: entry, origin }] })
  await openPopup(tab, `edit/${id}`)
}

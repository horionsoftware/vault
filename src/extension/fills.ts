import type { Given } from '../screens/host'
import { code } from '../vault/code'
import { type Item, suggested, toItem } from '../vault/shown'
import { groupOf, isBlocked } from '../vault/site'
import type { Vault } from '../vault/vault'
import { copy } from './clipboard'
import { isNear, placeOf } from './near'
import { isPrivate, isSignIn, look, typeItem, type Where } from './page/tab'
import type { Asked } from './page/parts'
import { settings } from './settings'

const isOf = (site: string) => ({ origin }: { origin: string }) => origin === site || isNear(origin, site)
/** The fields that an item goes into. */
const asksFor = ({ entry: { type } }: Item) => (type === 'login' ? isSignIn : (kind: Asked) => kind === type)

/** Pressed again within this time, the keyboard goes on to the next item. */
const AGAIN = 3000

/** All that goes into web pages, whoever asks for it: the popup, the menu in a page, the keyboard or a right click. */
export const startFills = (vault: Pick<Vault, 'key' | 'list' | 'use'>) => {
  const items = async () => (vault.key() ? (await vault.list()).map(toItem) : [])

  /** What goes into a page, what was used last first. None while the vault is locked, and none where the person wants to see nothing of the extension. */
  const fitting = async (href: string) => {
    const { rule, blocked } = await settings.read()
    return isBlocked(blocked, href) ? [] : suggested(await items(), placeOf(href), rule)
  }

  /** Fills it into these documents. A login that got no field for its code leaves that in the clipboard, for the page that comes next. */
  const into = async (all: Where[], { id, entry }: Item, before?: string) => {
    const filled = (await Promise.all(all.map((where) => typeItem(where, entry, before).catch(() => [])))).flat()
    if (!filled.length) return false
    if (!(await isPrivate(all[0]!.tabId))) await vault.use(id)
    const now = entry.code && !filled.includes('code') && (await settings.read()).copyCode && (await code(entry.code).catch(() => undefined))
    if (now) await copy(now.code)
    return true
  }

  /** What a tab asks for in the one document that a login goes into: the page itself before a frame, and only a frame of its own site. */
  const kinds = async (tabId: number): Promise<string[]> => {
    const { url } = await chrome.tabs.get(tabId)
    return (await look(tabId)).find(isOf(new URL(url!).origin))?.kinds ?? []
  }

  /** Fills an item into a tab, as `Page.fill` of the screens says. */
  const fill = async (tabId: number, id: string, { sure = false, frame, before }: Given = {}): Promise<boolean | string> => {
    const item = (await items()).find((item) => item.id === id && !item.deleted)
    const { url } = await chrome.tabs.get(tabId)
    if (!item || !/^https?:/.test(url ?? '')) return false
    const { origin } = new URL(url!)
    const all = await look(tabId, asksFor(item))
    const own = all.filter(isOf(origin))
    if (item.entry.type === 'login') {
      const { rule } = await settings.read()
      const isFor = (href: string) => groupOf(item.entry.sites, placeOf(href), rule) !== 'other'
      const first = own.find(({ origin, href }) => origin === frame || isFor(href)) ?? own[0]
      if (!first) return false
      // It can be for the page, and not for a frame of the same owner that has the form. One from the address of the page is as good as the page
      const isForPage = isFor(url!)
      if (!sure && !isFor(first.href) && !(isForPage && [origin, frame].includes(first.origin))) return isForPage && first.origin
      return into([first], item, before)
    }
    // A shop can have the form for a card in a frame of its bank, or a frame for each field. Any other frame, such as an advert, could show such a form as
    // well. So it is one that somebody was in already, or agrees to
    const rest = own.length ? own : all.filter(({ origin, isUsed }) => isUsed || origin === frame)
    if (!rest.length) return all[0]?.origin ?? false
    return into(rest.filter(({ origin }) => origin === rest[0]!.origin), item)
  }

  let last: { tabId: number, type: string, ids: string[], at: number, time: number } | undefined
  /** What the keyboard fills in: the item of a type that was used last, and soon after that the next one. */
  const next = async (tab: chrome.tabs.Tab, type: string) => {
    const isAgain = last && last.tabId === tab.id && last.type === type && Date.now() - last.time < AGAIN
    const ids = isAgain ? last!.ids : (await fitting(tab.url!)).filter(({ entry }) => entry.type === type).map(({ id }) => id)
    const at = isAgain ? (last!.at + 1) % ids.length : 0
    last = { tabId: tab.id!, type, ids, at, time: Date.now() }
    return (await items()).find(({ id }) => id === ids[at])
  }

  return { items, fitting, into, kinds, fill, next }
}
export type Fills = ReturnType<typeof startFills>

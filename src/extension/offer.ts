import { newId } from '../vault/entry'
import type { Fields } from '../vault/items'
import type { Item } from '../vault/shown'
import { groupOf, isBlocked } from '../vault/site'
import { hostOf } from '../vault/tidy'
import type { Vault } from '../vault/vault'
import type { Fills } from './fills'
import { openForm } from './left'
import { type Row, toRow } from './menu'
import { isNear, placeOf } from './near'
import type { Order, Typed } from './page/page'
import { look } from './page/tab'
import { settings } from './settings'

/**
 * What somebody typed in a tab. `id` is for a new login, and `turn` tells one sign-in from the next one. `alone` is a username that came without a
 * password: a sign-in can be spread over two pages.
 */
type Waiting = Typed & { id: string, site: string, turn: string, alone?: string }

const isSame = (one: string | undefined, other: string) => one?.trim().toLowerCase() === other.trim().toLowerCase()

/** What the vault does not have of a sign-in, a new account or a new password: a new login, or the password of one of those in `updates`. */
export const compare = ({ site, username, password, newPassword }: Omit<Waiting, 'turn' | 'id'>, items: Item[]): { fields: Fields, updates: Item[] } | undefined => {
  const now = newPassword ?? password
  const page = placeOf(site)
  const meant = items.filter(({ deleted, entry }) =>
    !deleted && entry.sites.some(({ address }) => page.isNear(address)) && (!username || !entry.username || isSame(entry.username, username)))
  if (meant.some(({ entry }) => entry.password === now)) return undefined
  const updates = [
    // only at this very address, since two services of one company can know somebody by the same name
    meant.filter(({ entry }) => username && entry.username && groupOf(entry.sites, page) === 'here'),
    // a new password is for the login with the one before
    meant.filter(({ entry }) => newPassword && password && entry.password === password),
    // or for one of those there, when nothing says for which
    meant.filter(() => newPassword && !username),
  ].find(({ length }) => length)
  return { fields: { name: hostOf(site), username, password: now, [`site ${site}`]: true }, updates: updates ?? [] }
}

/** What the card in a page shows: a login that can be saved, or those that can get the new password. Nothing but the way to unlock while the vault is locked. */
export type Card = { isShut: true } | { isShut: false, login?: Row, folders: string[], updates: Row[] }

const nameOf = (tabId: number) => `typed ${tabId}`
const read = async (tabId: number) => (await chrome.storage.session.get<Record<string, Waiting | undefined>>(nameOf(tabId)))[nameOf(tabId)]
const drop = (tabId: number) => chrome.storage.session.remove(nameOf(tabId))

/** What somebody typed to sign in waits in memory for five minutes, one sign-in for each tab. */
export const startOffers = (vault: Pick<Vault, 'key' | 'status' | 'set' | 'folders'>, fills: Pick<Fills, 'items'>) => {
  /** Nothing while the vault is locked, and what it has already does not wait any longer. */
  const offer = async (tabId: number) => {
    const typed = await read(tabId)
    if (!vault.key() || !(typed?.password || typed?.newPassword)) return undefined
    const { offers, updates } = await settings.read()
    const items = await fills.items().catch(() => undefined)
    // it can lock in the middle of this, too
    if (!items || !vault.key()) return undefined
    const found = compare(typed, items)
    if (found && (found.updates.length ? updates : offers)) return { ...found, id: typed.id, site: typed.site }
    await drop(tabId)
    return undefined
  }

  const tell = (tabId: number, order: Order) => chrome.tabs.sendMessage(tabId, order, { frameId: 0 }).catch(() => {}) // it goes on to another page
  /** Its card says so, and then closes by itself. */
  let saved: string | undefined

  /** Shows the card once the page has taken what was typed, on every page that follows. */
  const watch = async (tabId: number, { site, turn, newPassword }: Waiting, documentId: string) => {
    let isShown = false
    for (let calm = 0; (await read(tabId))?.turn === turn; await new Promise((done) => setTimeout(done, 1000))) {
      const tab = await chrome.tabs.get(tabId).catch(() => undefined)
      // a page also says what was typed while its tab closes, and that can come after the browser said that it is closed
      if (!tab) return drop(tabId)
      const seen = await look(tabId)
      // another page of this website that wants the password again: it did not take this one
      const asksAgain = seen.some(({ origin, documentId: other, kinds }) =>
        other !== documentId && isNear(origin, site) && kinds.includes('password') && !kinds.includes('newPassword'))
      if (asksAgain && !newPassword) await drop(tabId)
      // a page that still asks did not take the password, or not yet. One for a new password often stays as it is
      const isFree = tab.url?.startsWith('http') && !isBlocked((await settings.read()).blocked, tab.url)
      calm = isFree && (newPassword || !seen.length) ? calm + 1 : 0
      // while the vault is locked nobody can tell whether a sign-in is new
      if (calm < 2 || !(vault.key() ? await offer(tabId) : newPassword)) continue
      await tell(tabId, { card: turn })
      isShown = true
    }
    if (isShown && saved !== turn) await tell(tabId, { card: null })
  }

  /** What waits in a tab, when the card in it is the one with this `turn`. */
  const waiting = async (tabId: number, turn: string) => {
    const typed = await read(tabId)
    return typed?.turn === turn ? typed : undefined
  }

  return {
    /** Takes in what a document says. */
    hear: async (typed: Typed, site: string, tabId: number, documentId: string) => {
      const heard = await navigator.locks.request('typed', async () => {
        const { offers, updates, never, blocked } = await settings.read()
        if (!(offers || updates) || never.includes(site) || isBlocked(blocked, site) || !(await vault.status()).vault) return undefined
        const before = await read(tabId)
        const turn = newId()
        const isWhole = typed.password || typed.newPassword
        // the same username once more, alone: the website did not take the password, and wants to know where to send a new one
        const isRefused = !isWhole && !before?.newPassword && isSame(before?.username, typed.username!)
        const waits: Waiting = before && !isRefused && isNear(before.site, site) ? before : { id: newId(), site, turn }
        // another one that comes alone leaves the sign-in that waits as it is: the next page can ask for one more address
        const next: Waiting = isWhole ? { id: waits.id, username: waits.alone ?? waits.username, ...typed, site, turn } : { ...waits, alone: typed.username }
        await chrome.storage.session.set({ [nameOf(tabId)]: next })
        // and a password does not wait longer because of it
        if (isWhole || !(next.password || next.newPassword)) await chrome.alarms.create(nameOf(tabId), { delayInMinutes: 5 })
        return isWhole ? next : undefined
      })
      if (!heard) return
      await offer(tabId)
      await watch(tabId, heard, documentId)
    },
    waiting,
    show: async (tabId: number): Promise<Card | undefined> => {
      if (!vault.key()) return { isShut: true }
      const found = await offer(tabId)
      if (!found) return undefined
      const { fields: { name, username }, id, site, updates } = found
      const login = { id, type: 'login', name: name as string, detail: (username as string) ?? '', website: site }
      return { isShut: false, login: updates.length ? undefined : login, folders: await vault.folders(), updates: updates.map(toRow) }
    },
    /** Saves it as a new login, in a `folder`, or as the password of the login with this id. Answers the id of the one that has it now. */
    save: async (tabId: number, { id, folder }: { id?: string, folder?: string }) => {
      const found = await offer(tabId)
      if (!found) return undefined
      await (id ? vault.set(id, { password: found.fields.password }) : vault.set(found.id, { ...found.fields, ...(folder && { folder }) }))
      saved = (await read(tabId))?.turn
      await drop(tabId)
      return id ?? found.id
    },
    /** Goes on in the form, where everything can be changed before it is saved. */
    edit: async (tab: chrome.tabs.Tab) => {
      const found = await offer(tab.id!)
      if (found) await openForm(tab, found.id, found.fields, found.site)
    },
    drop,
  }
}

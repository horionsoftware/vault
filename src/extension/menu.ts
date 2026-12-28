import { code } from '../vault/code'
import { newId } from '../vault/entry'
import { usernameOf } from '../vault/kinds'
import { make } from '../vault/maker'
import type { Item } from '../vault/shown'
import { isBlocked } from '../vault/site'
import { hostOf } from '../vault/tidy'
import type { Vault } from '../vault/vault'
import type { Fills } from './fills'
import { openForm, openPopup } from './left'
import type { Made } from './made'
import type { Order, Shows } from './page/page'
import type { Asked } from './page/parts'
import { isPrivate, look, type, type Where } from './page/tab'
import type { Passkeys } from './passkeys'
import { settings } from './settings'

/**
 * A field with the menu under it: what it is for, and where. `isNew`: its form makes an account, or a password. `part` is what would go into it of an identity.
 * One for each tab.
 */
type Field = Where & { token: string, href: string, kind: Asked, isNew: boolean, part?: string }

/** What a row of the menu shows. `code` is that of this moment, with the seconds that it has left, and `passkey` the id of the one that it is for. */
export type Row = { id: string, type: string, name: string, detail: string, website?: string, code?: { code: string, left: number }, passkey?: string }
/** `made` is a password that is ready to be taken, and `makes` what a new item would be. */
export type Menu = { isShut: boolean, rows: Row[], made?: string, makes?: 'login' | 'card' | 'identity' }

const nameOf = (tabId: number) => `field ${tabId}`

/**
 * Chrome says whether something lies over the menu (`isVisible`), and Firefox (159) does not. There nothing else of the page lies above it as long as it is
 * open. This is a rule of the person's own, which no page gets over, and no page can read the token.
 */
const alone = (token: string) =>
  `:popover-open:not([data-vault="${token}"]), ::view-transition { display: none !important; transition: none !important } :root { filter: none !important; transition: none !important }`

export const toRow = ({ id, name, detail, entry: { type, sites } }: Item): Row => ({ id, type, name, detail, website: sites.find(({ address, rule }) => rule !== 'pattern' && /^https?:/.test(address))?.address })

const drop = (tabId: number) => chrome.storage.session.remove(nameOf(tabId))

/** The background's half of the menu in a page. The other one is a frame of the extension in there, and `token` says which field it belongs to. */
export const startMenu = (vault: Pick<Vault, 'key' | 'status'> & Pick<Made, 'memory' | 'keepMade'>, fills: Fills, passkeys: Pick<Passkeys, 'beside'>) => {
  const read = async (tabId: number, token: string) => {
    const { [nameOf(tabId)]: field } = await chrome.storage.session.get<Record<string, Field>>(nameOf(tabId))
    return field?.token === token ? field : undefined
  }
  const tell = ({ tabId, documentId }: Where, order: Order) => chrome.tabs.sendMessage(tabId, order, { documentId }).catch(() => {}) // the page is gone

  /** Somebody is in a field. Answers what may show there. */
  const hear = async ({ kind, isNew, part }: Pick<Field, 'kind' | 'isNew' | 'part'>, where: Where & { href: string }): Promise<Shows | undefined> => {
    const { menu, blocked, cards, identities } = await settings.read()
    if (menu === 'nothing' || (kind === 'card' && !cards) || (kind === 'identity' && !identities)) return undefined
    if (isBlocked(blocked, where.href) || !(await vault.status()).vault) return undefined
    if (kind === 'code' && vault.key() && !(await fills.fitting(where.href)).some(({ entry }) => entry.code)) return undefined
    const token = newId()
    await chrome.storage.session.set({ [nameOf(where.tabId)]: { ...where, token, kind, isNew, part } })
    return { token, opens: menu === 'menu', isShut: !vault.key() }
  }

  const show = async (field: Field): Promise<Menu> => {
    const { kind, isNew, part, href } = field
    const makes = kind === 'card' || kind === 'identity' ? kind : 'login'
    if (!vault.key()) return { isShut: true, rows: [] }
    if (kind === 'newPassword') {
      const { choices } = await vault.memory()
      return { isShut: false, rows: [], made: await make({ ...choices, kind: choices.kind === 'words' ? 'words' : 'password' }) }
    }
    const all = await fills.fitting(href)
    const of = (type: string) => all.filter(({ entry }) => entry.type === type)
    if (kind === 'code') {
      const logins = await Promise.all(of('login').map(async (item) => ({ item, now: await code(item.entry.code ?? '').catch(() => undefined) })))
      // one that wants the main password first shows no code before it
      return { isShut: false, rows: logins.filter(({ now }) => now).map(({ item, now }) => ({ ...toRow(item), code: item.entry.reprompt ? undefined : now })) }
    }
    const keys = makes === 'login' ? await passkeys.beside(field) : []
    // one with nothing else to fill in is there once
    const own = of(makes).filter(({ id, entry }) => entry.password || !keys.some((key) => key.id === id)).map(toRow)
    // where somebody has no login yet, they may sign in with an address of theirs
    const isAddress = kind === 'username' && part && (isNew || !(own.length || keys.length)) && (await settings.read()).identities
    const addresses = isAddress ? of('identity').map((item) => ({ ...toRow(item), detail: usernameOf(item.entry.parts, part) ?? '' })).filter(({ detail }) => detail) : []
    return { isShut: false, rows: [...keys, ...addresses, ...own], makes: isNew || !(own.length || keys.length) ? makes : undefined }
  }

  /** The keyboard goes back to the field first, so that its form is the one that gets it. */
  const end = (field: Field) => tell(field, { token: field.token, end: 'field' })

  return {
    hear,
    read,
    show,
    drop,
    /** The page with this field is gone. Another one of the tab can have a field by now. */
    leave: async (tabId: number, token: string) => void ((await read(tabId, token)) && (await drop(tabId))),
    turn: ({ tabId, documentId }: Where, token: string, isOpen: boolean) =>
      chrome.scripting[isOpen ? 'insertCSS' : 'removeCSS']({ target: { tabId, documentIds: [documentId] }, css: alone(token), origin: 'USER' }).catch(() => {}),
    pick: async (tab: chrome.tabs.Tab, field: Field, id: string) => {
      const item = (await fills.fitting(field.href)).find((item) => item.id === id)
      if (!item) return
      if (item.entry.reprompt) return openPopup(tab, `fill/${id}`)
      await end(field)
      // the parts of one card can each have a frame of their own
      const all = field.kind === 'card' ? (await look(field.tabId, (kind) => kind === 'card')).filter(({ origin }) => origin === field.origin) : []
      await fills.into(all.length ? all : [field], item)
    },
    /** Puts a new password into every field for one. The old one is nothing that this knows. */
    take: async (field: Field, password: string) => {
      await end(field)
      await type(field, { password, before: '' })
      await vault.keepMade(password, await isPrivate(field.tabId))
      // the card offers to save it before the page can lose it
      await tell(field, { typed: true })
    },
    add: (tab: chrome.tabs.Tab, { origin, kind }: Field) => {
      const type = kind === 'card' || kind === 'identity' ? kind : 'login'
      return openForm(tab, newId(), type === 'login' ? { name: hostOf(origin), [`site ${origin}`]: true } : { type }, origin)
    },
  }
}

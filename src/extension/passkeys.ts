import { newId, several } from '../vault/entry'
import { ALGORITHM, idOf, make, type Passkey, use } from '../vault/passkey'
import { type Item, order } from '../vault/shown'
import { isBlocked } from '../vault/site'
import { hostOf } from '../vault/tidy'
import type { Vault } from '../vault/vault'
import type { Fills } from './fills'
import { openPopup } from './left'
import { type Row, toRow } from './menu'
import type { Order } from './page/page'
import type { Where } from './page/tab'
import type { Answer, Asked } from './page/way'
import { settings } from './settings'

type Get = Extract<Asked, { get: object }>
/**
 * A page that waits for a passkey, one for each tab. `passkey` is the name that the page has for it, `turn` that of the card, and `rpId` the website that
 * the passkey is for.
 */
type Waits = Where & { passkey: string, turn: string, href: string, rpId: string } & (Extract<Asked, { create: object }> | Get)
type Found = { item: Item, passkey: Passkey }

/**
 * What the card in a page asks: where a new passkey goes, which is one of the `rows` or a new `login`, or which of them to sign in with. `isThere`: the
 * website wants a new one only where these are not.
 */
export type Question = { isNew: boolean, isShut: boolean, isThere?: boolean, rows: Row[], login?: Row, folders: string[] }

/** After this time the website hears that nobody answered. */
const TIME = 5 * 60_000

const nameOf = (tabId: number) => `passkey ${tabId}`
const read = async (tabId: number) => (await chrome.storage.session.get<Record<string, Waits | undefined>>(nameOf(tabId)))[nameOf(tabId)]
const write = (waits: Waits) => chrome.storage.session.set({ [nameOf(waits.tabId)]: waits })
const drop = (tabId: number) => chrome.storage.session.remove(nameOf(tabId))
/** Answers whether the page is still there. */
const tell = ({ tabId, documentId }: Where, order: Order) => chrome.tabs.sendMessage(tabId, order, { documentId }).then(() => true, () => false)
/** The website waits no longer, and hears the answer once the card is gone: the browser refuses its own passkeys to a page without the keyboard. */
const end = async (waits: Waits, answer?: Answer) => {
  await drop(waits.tabId)
  await tell(waits, { card: null, isAsked: true })
  if (answer) await tell(waits, { passkey: waits.passkey, ...answer })
}

/** A website can use the name of its host, or of what that is under, but none that others have a part of as well, such as `co.uk`. */
const isOwn = (rpId: string, hostname: string) =>
  !/^[\d.]+$|^\[/.test(hostname) &&
  (rpId === hostname || (hostname.endsWith(`.${rpId}`) && chrome.publicSuffix.getDomain(rpId, { allowIPAddress: false, allowUnknownSuffix: true }) !== null))

const nameIn = ({ item, passkey }: Found) => `${item.name} ${passkey.userName}`
const passkeysOf = ({ entry }: Item) => several<Passkey>(entry, 'passkey').map(([, passkey]) => passkey)
const toRows = (all: Found[]): Row[] => all.map(({ item, passkey }) => ({ ...toRow(item), detail: passkey.userName || item.detail, passkey: idOf(passkey) }))

/** The passkeys that websites make and use. What is not for Vault is left to the browser. */
export const startPasskeys = (vault: Pick<Vault, 'key' | 'status' | 'set' | 'use' | 'folders'>, fills: Pick<Fills, 'items' | 'fitting'>) => {
  /** Those for a website which it `named`, or any that says by itself whose it is. First what was used last. */
  const find = async (rpId: string, named: { id: string }[] = []): Promise<Found[]> =>
    (await fills.items())
      .flatMap((item) => passkeysOf(item).map((passkey) => ({ item, passkey })))
      .filter(({ item, passkey }) => !item.deleted && passkey.rpId === rpId && (named.length ? named.some(({ id }) => id === idOf(passkey)) : passkey.discoverable !== 'false'))
      .sort((one, other) => other.item.used - one.item.used || order(nameIn(one), nameIn(other)))
  const fitting = ({ rpId, get }: Waits & Get) => find(rpId, get.allowCredentials)
  /** Those that a website does not want a second one of. */
  const excluded = async ({ rpId, ...asked }: Waits) => ('create' in asked && asked.create.excludeCredentials?.length ? find(rpId, asked.create.excludeCredentials) : [])

  /** Keeps the card there for as long as the website waits: a page can draw itself anew. */
  const watch = async (waits: Waits) => {
    for (const until = Date.now() + TIME; (await read(waits.tabId))?.turn === waits.turn; await new Promise((done) => setTimeout(done, 1000))) {
      if (Date.now() > until) await end(waits, { refused: 'NotAllowedError' })
      // it went on to another page
      else if (!(await tell(waits, { card: waits.turn, isAsked: true }))) await drop(waits.tabId)
    }
    // it can have come once more after the end
    if (!(await read(waits.tabId))) await tell(waits, { card: null, isAsked: true })
  }

  const signIn = async (waits: Waits & Get, { item, passkey }: Found) => {
    // one that counted in another password manager goes on with that, or the website could take it for a copy
    const count = Number(passkey.counter ?? 0)
    const next = count ? { ...passkey, counter: String(count + 1) } : passkey
    if (count) await vault.set(item.id, { [`passkey ${passkey.credentialId}`]: next })
    await end(waits, { answer: await use(next, waits.get, waits.origin, (await vault.status()).shared) })
    await vault.use(item.id)
  }

  return {
    drop,
    /** Takes in what a page wants. Without an answer that waits for the person. */
    hear: async (passkey: string, asked: Asked, where: Where & { href: string }): Promise<Answer | undefined> => {
      const before = await read(where.tabId)
      if ('gone' in asked) return before?.passkey === passkey ? void (await end(before)) : undefined
      const { passkeys, blocked, never } = await settings.read()
      if (!passkeys || isBlocked(blocked, where.href) || never.includes(where.origin) || !(await vault.status()).vault) return { native: true }
      if ('has' in asked) return asked
      const { hostname } = new URL(where.origin)
      const { rpId = hostname } = 'get' in asked ? asked.get : { rpId: asked.create.rp.id }
      if (!isOwn(rpId, hostname)) return { native: true }
      const waits: Waits = { ...where, ...asked, passkey, rpId, turn: newId() }
      const isQuiet = 'get' in waits && waits.isQuiet
      if ('create' in waits) {
        const { pubKeyCredParams: kinds, user } = waits.create
        // a name of 1 to 64 bytes, or the browser says what is wrong with it
        if ((kinds.length && !kinds.some(({ alg }) => alg === ALGORITHM)) || !/^.{1,86}$/.test(user.id)) return { native: true }
      } else if (!isQuiet && vault.key() && !(await fitting(waits)).length) return { native: true }
      if (before) await end(before, { refused: 'AbortError' })
      await write(waits)
      if (!isQuiet) void watch(waits)
      return undefined
    },

    /** What waits in a tab, when the card in it is the one with this `turn`. */
    waiting: async (tabId: number, turn: string) => {
      const waits = await read(tabId)
      return waits?.turn === turn ? waits : undefined
    },
    show: async (waits: Waits): Promise<Question> => {
      const nothing = { isShut: false, rows: [], folders: [] }
      if (!vault.key()) return { ...nothing, isNew: 'create' in waits, isShut: true }
      if ('get' in waits) return { ...nothing, isNew: false, rows: toRows(await fitting(waits)) }
      const there = toRows(await excluded(waits))
      if (there.length) return { ...nothing, isNew: true, isThere: true, rows: there }
      const { rp, user } = waits.create
      return {
        ...nothing,
        isNew: true,
        rows: (await fills.fitting(waits.href)).filter(({ entry }) => entry.type === 'login').map(toRow),
        login: { id: newId(), type: 'login', name: rp.name || hostOf(waits.origin)!, detail: user.name, website: waits.origin },
        folders: await vault.folders(),
      }
    },
    /** For the menu at a field of a page that waits quietly. */
    beside: async ({ tabId, documentId }: Where): Promise<Row[]> => {
      const waits = await read(tabId)
      return waits && 'get' in waits && waits.isQuiet && waits.documentId === documentId ? toRows(await fitting(waits)) : []
    },

    /** Saves a new passkey in the login with this id, or in a new one, and only then tells the website. Answers whether it did. */
    save: async (waits: Waits, { id, folder }: { id?: string, folder?: string }) => {
      if (!('create' in waits) || !vault.key()) return false
      const { rpId, origin, create } = waits
      const { passkey, answer } = await make({ ...create, rp: { ...create.rp, id: rpId } }, origin, (await vault.status()).shared)
      const field = { [`passkey ${passkey.credentialId}`]: passkey }
      const item = id && (await fills.items()).find((item) => item.id === id)
      if (item) {
        // a website has one of each person here, and this one takes its place
        const old = passkeysOf(item).filter((one) => one.rpId === rpId && one.userHandle === passkey.userHandle)
        const username = item.entry.username || create.user.name
        await vault.set(item.id, { ...Object.fromEntries(old.map(({ credentialId }) => [`passkey ${credentialId}`, null])), ...field, username })
      } else await vault.set(newId(), { name: create.rp.name || hostOf(origin), username: create.user.name, [`site ${origin}`]: true, ...(folder && { folder }), ...field })
      await end(waits, { answer })
      return true
    },
    /** Signs in with the passkey that has this id. A login that wants the main password first goes on in the popup. */
    pick: async (tab: chrome.tabs.Tab, id: string) => {
      const waits = await read(tab.id!)
      if (!waits || !('get' in waits)) return
      const one = (await fitting(waits)).find(({ passkey }) => idOf(passkey) === id)
      if (!one?.item.entry.reprompt) return one && signIn(waits, one)
      await write({ ...waits, isQuiet: false })
      await openPopup(tab, `fill/${one.item.id}`)
    },
    /** The popup gives this login to the page. Answers whether that waits for a passkey of it. */
    give: async (tabId: number, item: string) => {
      const waits = await read(tabId)
      if (!waits || !('get' in waits)) return false
      const one = (await fitting(waits)).find((one) => one.item.id === item)
      // one that waits quietly gets a password, if there is one
      if (!one || (waits.isQuiet && one.item.entry.password)) return false
      await signIn(waits, one)
      return true
    },
    /** The person wants one of the browser. */
    leave: (waits: Waits) => end(waits, { native: true }),
    decline: async (waits: Waits) => end(waits, { refused: (await excluded(waits)).length ? 'InvalidStateError' : 'NotAllowedError' }),
  }
}
export type Passkeys = ReturnType<typeof startPasskeys>

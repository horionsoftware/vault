import { newId, several } from '../vault/entry'
import { ALGORITHM, idOf, make, type Passkey, use } from '../vault/passkey'
import { type Item, order } from '../vault/shown'
import { isBlocked } from '../vault/site'
import { hostOf } from '../vault/tidy'
import type { Vault } from '../vault/vault'
import type { Fills } from './fills'
import { openPopup } from './left'
import { type Row, toRow } from './menu'
import { isNear } from './near'
import type { Order } from './page/page'
import { isPrivate, type Where } from './page/tab'
import type { Answer, Asked } from './page/way'
import { settings } from './settings'

type Create = Extract<Asked, { create: object }>
type Get = Extract<Asked, { get: object }>
/**
 * A page that waits for a passkey, one for each tab. `passkey` is the name that the page has for it, `turn` that of the card, and `rpId` the website that
 * the passkey is for. `picked` is the id of one whose login wants the main password first. `isThere`: somebody wanted to save a second one.
 */
type Waits = Where & { passkey: string, turn: string, href: string, rpId: string, picked?: string, isThere?: true } & (Create | Get)
type Found = { item: Item, passkey: Passkey }

/**
 * What the card in a page asks: where a new passkey goes, which is one of the `rows` or a new `login`, or which of them to sign in with. In a row that
 * `replaces` one, the new one takes the place of an older one of the same person.
 */
export type Question = { isNew: boolean, isShut: boolean, rows: (Row & { replaces?: boolean })[], login?: Row, folders: string[] }

/** After this time the website hears that nobody answered. */
const TIME = 5 * 60_000

const nameOf = (tabId: number) => `passkey ${tabId}`
const read = async (tabId: number) => (await chrome.storage.session.get<Record<string, Waits | undefined>>(nameOf(tabId)))[nameOf(tabId)]
const write = (waits: Waits) => chrome.storage.session.set({ [nameOf(waits.tabId)]: waits })
const drop = (tabId: number) => chrome.storage.session.remove(nameOf(tabId))
/** Answers whether the page is still there. */
const tell = ({ tabId, documentId }: Where, order: Order) => chrome.tabs.sendMessage(tabId, order, { documentId }).then(() => true, () => false)
/** One after the other: a page can ask twice at once, and somebody can press twice. */
const inTurn = <Result>(tabId: number, work: () => Promise<Result>) => navigator.locks.request(nameOf(tabId), work)
/** The website waits no longer. The card goes first, so that it is not beside what the browser shows then. Answers whether the page is still there. */
const end = async (waits: Waits, answer?: Answer) => {
  await drop(waits.tabId)
  const isThere = await tell(waits, { card: null, isAsked: true })
  return answer ? tell(waits, { passkey: waits.passkey, ...answer }) : isThere
}

/** A website can use the name of its host, or of what that is under, but none that is over other websites as well, such as `co.uk`. */
const isOwn = (rpId: string, { hostname, origin }: URL) =>
  !/^[\d.]+$|^\[/.test(hostname) && (rpId === hostname || (hostname.endsWith(`.${rpId}`) && isNear(`https://${rpId}`, origin)))
/** What Vault never has or makes. */
const isForBrowser = (asked: Create | Get) => {
  if ('get' in asked) {
    const { allowCredentials: named = [] } = asked.get
    // each of them is in a hardware key
    return named.length > 0 && named.every(({ transports }) => transports?.length && !transports.includes('internal'))
  }
  const { pubKeyCredParams: kinds, user } = asked.create
  // somebody has a name of 1 to 64 bytes, or the browser says what is wrong with it
  return (kinds.length > 0 && !kinds.some(({ alg }) => alg === ALGORITHM)) || !/^.{1,86}$/.test(user.id)
}

const nameIn = ({ item, passkey }: Found) => `${item.name} ${passkey.userName}`
const passkeysOf = ({ entry }: Item) => several<Passkey>(entry, 'passkey').map(([, passkey]) => passkey)
/** Those whose place a new one takes: a login has one of each person of a website. */
const oldOf = (item: Item, { rpId, create: { user } }: Waits & Create) => passkeysOf(item).filter((one) => one.rpId === rpId && one.userHandle === user.id)
const toRows = (all: Found[]): Row[] => all.map(({ item, passkey }) => ({ ...toRow(item), detail: passkey.userName || item.detail, passkey: idOf(passkey) }))

/** The passkeys that websites make and use. What is not for Vault is left to the browser. */
export const startPasskeys = (vault: Pick<Vault, 'key' | 'status' | 'set' | 'use' | 'folders'>, fills: Pick<Fills, 'items' | 'fitting'>) => {
  /** Those for a website which it `named`, or any that says by itself whose it is. First what was used last. */
  const find = async (rpId: string, named: { id: string }[] = []): Promise<Found[]> =>
    (await fills.items())
      .flatMap((item) => passkeysOf(item).map((passkey) => ({ item, passkey })))
      .filter(({ item, passkey }) => !item.deleted && passkey.rpId === rpId && (named.length ? named.some(({ id }) => id === idOf(passkey)) : passkey.discoverable !== 'false'))
      .sort((one, other) => other.item.used - one.item.used || order(nameIn(one), nameIn(other)))
  /** At a field all of the website's, also when it named some: it sees how high the menu is, and could ask for each of its accounts. */
  const fitting = ({ rpId, get, isQuiet }: Waits & Get) => find(rpId, isQuiet ? [] : get.allowCredentials)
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
    const isThere = await end(waits, { answer: await use(next, waits.get, waits.origin, (await vault.status()).shared) })
    if (!(await isPrivate(waits.tabId))) await vault.use(item.id)
    return isThere
  }

  return {
    drop,
    /**
     * Takes in what a page wants. Without an answer that waits for the person, also where they have none: a website could else ask for each of its accounts,
     * and know who is there before they press anything.
     */
    hear: (passkey: string, asked: Asked, where: Where & { href: string }, isPrivate = false) =>
      inTurn(where.tabId, async (): Promise<Answer | undefined> => {
        const before = await read(where.tabId)
        if ('gone' in asked) {
          if (before?.passkey === passkey) await end(before)
          return undefined
        }
        const { passkeys, blocked, never } = await settings.read()
        // nothing new is kept of a private window
        if (!passkeys || (isPrivate && !('get' in asked)) || isBlocked(blocked, where.href) || never.includes(where.origin) || !(await vault.status()).vault) return { native: true }
        if ('has' in asked) return { has: true }
        const site = new URL(where.origin)
        const { rpId = site.hostname } = 'get' in asked ? asked.get : { rpId: asked.create.rp.id }
        if (!isOwn(rpId, site) || isForBrowser(asked)) return { native: true }
        if (before) await end(before, { refused: 'AbortError' })
        // what the page says comes first, or it could say where it is
        const waits: Waits = { ...asked, ...where, passkey, rpId, turn: newId() }
        await write(waits)
        if ('create' in asked || !asked.isQuiet) void watch(waits)
        return undefined
      }),

    /** What waits in a tab, when the card in it is the one with this `turn`. */
    waiting: async (tabId: number, turn: string) => {
      const waits = await read(tabId)
      return waits?.turn === turn ? waits : undefined
    },
    show: async (waits: Waits): Promise<Question> => {
      const nothing = { isShut: false, rows: [], folders: [] }
      if (!vault.key()) return { ...nothing, isNew: 'create' in waits, isShut: true }
      if ('get' in waits) return { ...nothing, isNew: false, rows: toRows(await fitting(waits)) }
      const isThere = (await excluded(waits)).length > 0
      const { rp, user } = waits.create
      return {
        ...nothing,
        isNew: true,
        rows: (await fills.fitting(waits.href)).filter(({ entry }) => entry.type === 'login').map((item) => ({ ...toRow(item), replaces: !isThere && oldOf(item, waits).length > 0 })),
        login: { id: newId(), type: 'login', name: rp.name || hostOf(waits.origin)!, detail: user.name, website: waits.origin },
        folders: await vault.folders(),
      }
    },
    /** For the menu at a field of a page that waits quietly. */
    beside: async ({ tabId, documentId }: Where): Promise<Row[]> => {
      const waits = await read(tabId)
      return waits && 'get' in waits && waits.isQuiet && waits.documentId === documentId ? toRows(await fitting(waits)) : []
    },

    /**
     * Saves a new passkey in the login with this id, or in a new one, and only then tells the website. Answers whether it did, or `there` when the website
     * wants no second one. That shows only now, since a website that sees the card change could ask for each of its accounts.
     */
    save: (waits: Waits, { id, folder }: { id?: string, folder?: string }) =>
      inTurn(waits.tabId, async () => {
        if (!('create' in waits)) return false
        if ((await read(waits.tabId))?.turn !== waits.turn) return true
        if ((await excluded(waits)).length) {
          await write({ ...waits, isThere: true })
          return 'there'
        }
        const { rpId, origin, create } = waits
        const { passkey, answer } = await make({ ...create, rp: { ...create.rp, id: rpId } }, origin, (await vault.status()).shared)
        const field = { [`passkey ${passkey.credentialId}`]: passkey }
        const item = id && (await fills.items()).find((item) => item.id === id)
        if (item) {
          const old = oldOf(item, waits).map(({ credentialId }) => [`passkey ${credentialId}`, null])
          await vault.set(item.id, { ...Object.fromEntries(old), ...field, username: item.entry.username || create.user.name })
        } else await vault.set(newId(), { name: create.rp.name || hostOf(origin), username: create.user.name, [`site ${origin}`]: true, ...(folder && { folder }), ...field })
        await end(waits, { answer })
        return true
      }),
    /** Signs in with the passkey that has this id. A login that wants the main password first goes on in the popup. */
    pick: (tab: chrome.tabs.Tab, id: string) =>
      inTurn(tab.id!, async () => {
        const waits = await read(tab.id!)
        if (!waits || !('get' in waits)) return
        const one = (await fitting(waits)).find(({ passkey }) => idOf(passkey) === id)
        if (!one) return
        if (!one.item.entry.reprompt) return void (await signIn(waits, one))
        await write({ ...waits, picked: id })
        await openPopup(tab, `fill/${one.item.id}`)
      }),
    /** The popup gives this login to the page. Answers whether that waits for a passkey of it. */
    give: async (tabId: number, id: string) => {
      const waits = await read(tabId)
      if (!waits || !('get' in waits)) return false
      const all = (await fitting(waits)).filter(({ item }) => item.id === id)
      const picked = all.find(({ passkey }) => idOf(passkey) === waits.picked)
      const one = picked ?? all[0]
      // one that waits quietly gets a password, if there is one
      return !!one && (!!picked || !waits.isQuiet || !one.item.entry.password) && signIn(waits, one)
    },
    /** The person wants one of the browser. */
    leave: (waits: Waits) => end(waits, { native: true }),
    /** Whoever only closes the card tells the website nothing. After a press on `Save` it hears that they have one. */
    decline: (waits: Waits) => end(waits, { refused: waits.isThere ? 'InvalidStateError' : 'NotAllowedError' }),
  }
}
export type Passkeys = ReturnType<typeof startPasskeys>

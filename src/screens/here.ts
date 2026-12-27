import { type ComponentChild, createContext } from 'preact'
import { useContext } from 'preact/hooks'

import { type Entry, toEntry } from '../vault/entry'
import type { Fields } from '../vault/items'
import { detailOf } from '../vault/kinds'
import { nameFrom } from '../vault/tidy'
import type { Vault } from '../vault/vault'
import type { Draft, Host, Settings } from './host'

export type Status = Awaited<ReturnType<Vault['status']>>
/** `name` is never empty. `detail` stands under it, and `text` is what a search looks through. */
export type Item = { id: string, deleted: boolean, used: number, entry: Entry, name: string, detail: string, text: string }

/** What every screen gets from the app. */
export type Here = {
  host: Host
  status: Status
  /** All items by their names, the deleted ones too. */
  items: Item[]
  folders: string[]
  settings: Settings
  choose: (change: Partial<Settings>) => Promise<void>
  /** A sync runs that nobody pressed for. */
  syncs: boolean
  /** Reads the vault again. Whoever changed something waits for it before they go on. */
  refresh: () => Promise<void>
  /** The popup opens a few places in the extension's tab instead. */
  go: (place: string, replace?: boolean) => void
  draft: Draft
  /** Without an `edit` that item has none any more. */
  keep: (id: string, edit?: Draft[number]) => Promise<void>
  /** Says something for a moment. */
  say: (text: string) => void
  /** Shows a dialog over the screen, until it closes. */
  ask: (dialog: (close: () => void) => ComponentChild) => Promise<void>
}

export const Context = createContext<Here | undefined>(undefined)
export const useHere = () => useContext(Context)!

/** Without case and accents. */
export const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

export const order = new Intl.Collator(undefined, { numeric: true }).compare

type Listed = { id: string, deleted: boolean, fields: Fields, used?: number }
export const toItem = ({ id, deleted, fields, used = 0 }: Listed): Item => {
  const entry = toEntry(fields)
  const name = entry.name || nameFrom(entry) || 'No name'
  const detail = detailOf(entry) ?? ''
  return { id, deleted, used, entry, name, detail, text: plain([name, detail, ...entry.sites.map(({ address }) => address), entry.folder].join('\n')) }
}

export const number = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

/**
 * By the word and not by its class, which an error loses on its way out of the extension's background. `memory`: a main password needs 64 MiB for a moment,
 * and each browser says in its own words that they are not there.
 */
export const whyOf = (error: unknown) => (error as { why?: string }).why ?? (/RangeError|out of memory/.test(String(error)) ? 'memory' : '')

/** `why` this device's copy cannot be used: the disk gave back something else than was written, or a newer version of Vault wrote it. */
export type Seen = { status: Status, items: Item[], folders: string[], why?: 'damaged' | 'newer' }
const CLOSED: Status = { vault: true, open: false, shared: false, unsent: false, passkey: undefined, last: undefined }

/** Looks again until the disk answers. `wait` hears each time that it did not. */
export const look = async (vault: Host['vault'], wait: () => void): Promise<Seen> => {
  try {
    const status = await vault.status()
    if (!status.open) return { status, items: [], folders: [] }
    const [items, folders] = await Promise.all([vault.list(), vault.folders()])
    return { status, items: items.map(toItem).sort((one, other) => order(one.name, other.name)), folders: folders.sort(order) }
  } catch (error) {
    const why = whyOf(error)
    if (why === 'damaged' || why === 'newer') return { status: CLOSED, items: [], folders: [], why }
    // it was locked in between, or the disk did not answer: an iPhone stops the process for it while Vault is in the background
    if (why !== 'password') wait()
    await new Promise((done) => setTimeout(done, 1000))
    return look(vault, wait)
  }
}

export const WORDS: Record<string, string> = {
  password: 'Wrong password',
  empty: 'No vault in this account',
  other: 'Another vault in this account',
  newer: 'Update Vault to sync',
  damaged: 'The copy at FKN does not open',
  'signed out': 'Signed out of FKN',
  shut: 'FKN is locked',
  silent: 'FKN was not reached',
  memory: 'Not enough memory',
}
export const FILE_WORDS: typeof WORDS = { ...WORDS, newer: 'Update Vault to open it', damaged: 'Not a file that Vault can read' }

/** Such as `22 Dec`, with the year when it is another one. */
export const dayOf = (at: number) => {
  const year = new Date(at).getFullYear() === new Date().getFullYear() ? undefined : 'numeric'
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year })
}
/** Such as `22 Dec 2026, 14:05`. */
export const timeOf = (at: number) => new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })

/** What to say about an error, or nothing for one that nobody thought of. */
export const wordsFor = (error: unknown, words = WORDS) => {
  const { since } = error as { since?: number }
  return since ? `${words.password}. It was set on ${dayOf(since)}` : words[whyOf(error)]
}

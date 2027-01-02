import type { Account } from '../bitwarden/account'
import type { Done, Question } from '../bitwarden/sync'
import type { Entry, Rule } from '../vault/entry'
import type { Refused } from '../vault/file'
import type { Place } from '../vault/site'
import type { Unreached, Vault } from '../vault/vault'

/** The choices of this device. */
export type Settings = {
  /** Without one it is that of the system. */
  theme?: 'light' | 'dark'
  /** Minutes without use until the vault locks, or only when the `computer` does. Without one it stays open until the browser closes, on the website until the tab does. */
  lockAfter?: number | 'computer'
  /** Where an address counts that has no rule of its own. */
  rule: Rule
  /** The icons of websites. */
  icons: boolean
  /** The sections of the list that somebody closed, and whether the filters show above it. */
  closed: string[]
  chips: boolean

  // all others only in the extension

  /** What a field of a web page shows as soon as it is chosen: the menu, only the icon that opens it, or nothing. */
  menu: 'menu' | 'icon' | 'nothing'
  /** Whether cards and identities are among the suggestions. */
  cards: boolean
  identities: boolean
  /** How many suggestions there are, on the button of the extension. */
  count: boolean
  /** The entries in the menu of a right click. */
  rightClick: boolean
  /** Copies the one-time code after a login was filled in. */
  copyCode: boolean
  /** Seconds until something copied is gone again, and 0 for never. */
  clear: number
  /** Whether it asks to save a new login, and to update one. */
  offers: boolean
  updates: boolean
  /** Whether it saves and uses the passkeys of websites. */
  passkeys: boolean
  /** The sites that get no such question. */
  never: string[]
  /** The sites where nothing of the extension shows. */
  blocked: string[]
}

export const SETTINGS: Settings = {
  rule: 'domain',
  icons: true,
  closed: [],
  chips: true,
  menu: 'menu',
  cards: true,
  identities: true,
  count: true,
  rightClick: true,
  copyCode: true,
  clear: 300,
  offers: true,
  updates: true,
  passkeys: true,
  never: [],
  blocked: [],
}

/**
 * The edits that are not finished, one for each item and the last one at the end. A new item has an id that the vault does not know yet, from the moment
 * its form opens. `before` is what the form began with, and `origin` the web page beside it.
 */
export type Draft = { id: string, before: Entry, after: Entry, origin?: string }[]

/** Where somebody left the popup, which goes on there for two minutes. */
export type Left = { place?: string, query?: string, folder?: string, type?: string }

/**
 * What a person agreed to: that a login goes into a site it was not saved for, or an item into this `frame` of another site. `before` is the password from
 * before an edit, for a page that asks for the old one and the new one.
 */
export type Given = { sure?: boolean, frame?: string, before?: string }

/** The web page beside the popup. */
export type Page = Place & {
  /** What the fields are for that show there now. */
  kinds: () => Promise<string[]>
  /**
   * Fills it and closes the popup. Answers `false` when nothing was filled, since the page is gone or has no field for it, and the site of a frame that
   * the person has to agree to first.
   */
  fill: (id: string, given?: Given) => Promise<boolean | string>
  /**
   * The key for verification codes in a QR code that shows there, if there is one. Throws where the browser gives no picture of the page: it does once
   * somebody pressed the button of the extension there, or its key.
   */
  scan: () => Promise<string | undefined>
}

/**
 * How a Bitwarden account and the vault stand, and when both were last in step (`at`). `looks`: that is not known yet. `asks`: a person looks at the
 * `question` before anything is done. `kept in`: Firefox lets nothing leave before the person says yes. All others are why it did not work.
 */
export type Bitwarden = { email?: string, at?: number } & (
  { state: 'asks', question: Question } | ({ state: 'done' } & Done) | { state: 'looks' | 'kept in' | Refused['why'] | Unreached['why'] }
)

/** What differs between the places where the screens show: the website, the extension's tab and its popup. */
export type Host = {
  /** The key stays out of every screen. `pin` is how long the PIN is, when there is one, and `bitwarden` how it stands with an account there. */
  vault: Omit<Vault, 'key' | 'status' | 'signIn' | 'whole' | 'takeIn' | 'noteBitwarden'> & {
    status: () => Promise<Awaited<ReturnType<Vault['status']>> & { pin?: number, bitwarden?: Bitwarden }>
  }
  /** Calls `heard` when something changed that this window did not do: another window's edit, a sync, a lock. Answers how to stop. */
  listen: (heard: () => void) => () => void
  /** Shows FKN's own sign-in, or its unlock. Answers whether FKN can be asked now. A popup is closed by then. */
  signIn: () => Promise<boolean>
  settings: { read: () => Promise<Settings>, write: (change: Partial<Settings>) => Promise<void> }
  /** Keeps the edits while a popup is closed. The extension gives them back only while the vault is open. */
  draft: { read: () => Promise<Draft | undefined>, write: (draft?: Draft) => Promise<void> }
  /** Somebody copied this, and it does not stay in the clipboard for ever. */
  copied?: (text: string) => void
  /** The address of the icon of a website, where the browser has one. */
  iconOf?: (address: string) => string
  /** Only on the website, in a browser that deletes what a site keeps after a week without a visit. */
  erases?: boolean
  /** Only in the popup. */
  page?: Page
  /** Only in the popup, which closes when a file or a passkey is asked for: goes on in the extension's tab, at a place such as `#settings`. */
  openTab?: (place: string) => Promise<void>
  /** Only in the popup: goes on in a window that stays. */
  popOut?: () => Promise<void>
  /** Only in the popup: where it was left, and how it says so. */
  left?: Left
  leave?: (change: Left) => void
  /** Only in the extension: a PIN that opens the vault until the browser closes. `open` answers whether it did, and `set` without one takes it away. */
  pin?: { set: (pin?: string) => Promise<void>, open: (pin: string) => Promise<boolean> }
  /**
   * Only in the extension, since no website may ask Bitwarden: an account that is kept in step. `connect` takes a whole one, or what is new of it, and
   * answers whether the person let it.
   */
  bitwarden?: {
    connect: (account: Partial<Account>) => Promise<boolean>
    agree: () => Promise<void>
    /** Also tries again what was not taken before. */
    sync: () => Promise<void>
    drop: () => Promise<void>
  }
  /** Only where the browser says when the computer locks. */
  hearsLock?: boolean
  /** Only in the extension: how the keyboard fills in a login, and where the browser changes that. */
  shortcut?: { read: () => Promise<string | undefined>, change?: () => Promise<void> }
  /** Only in the extension: whether it keeps the browser's own password saving off, and the name of that. */
  saving?: { name: string, read: () => Promise<boolean>, turn: (isOff: boolean) => Promise<void> }
  /** Only in the extension's tab: what is still to do in this browser after installing, in its own words. A step without `start` is the person's. */
  steps?: () => Promise<{ name: string, start?: () => Promise<void> }[]>
}

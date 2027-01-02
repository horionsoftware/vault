import { alone, store } from '../vault/disk'
import { encode, lockKey, unlockKey } from '../vault/file'
import { startVault, Unreached } from '../vault/vault'
import { startBadge } from './badge'
import { LAST, OPEN, startBitwarden } from './bitwarden'
import { answer, type Call } from './bridge'
import { clear, copied } from './clipboard'
import { startFills } from './fills'
import { hideTab, reach, signIn } from './fkn'
import { openPopup } from './left'
import { startMade } from './made'
import { manifest } from './manifest'
import { startMenu } from './menu'
import { startOffers } from './offer'
import type { Message, Order } from './page/page'
import { startPasskeys } from './passkeys'
import { startPin } from './pin'
import { showEntries, startPresses } from './presses'
import { settings } from './settings'

/** Every open page of the extension looks again, and its frames in web pages, which Firefox (159) reaches only through their tab. There may be none. */
const tell = async () => {
  const tabs = await chrome.tabs.query({ active: true })
  await Promise.all([
    chrome.runtime.sendMessage({ changed: true }).catch(() => {}),
    ...tabs.map(({ id }) => chrome.tabs.sendMessage<Order>(id!, { again: true, isShut: !key() }).catch(() => {})),
    count(),
  ])
}

const { key, ...own } = startVault(
  {
    read: store.read,
    write: async (kept) => {
      await store.write(kept)
      void tell()
      bitwarden.changed(kept)
    },
  },
  alone,
  // not waited for: the outcome is noted right after this, and only then do they look
  (work) => reach(work).finally(() => void tell()),
)
const vault = { ...own, ...startMade({ key, ...own }) }
const bitwarden = startBitwarden({ key, ...own }, tell)

/** The edits that are not finished have passwords in them. So they are locked with the vault, as one text, and open with it. */
const turnDraft = async (before?: string, now?: string) => {
  const { draft } = await chrome.storage.session.get<{ draft?: string | object }>('draft')
  const put = (draft: string | object) => chrome.storage.session.set({ draft })
  if (before && !now && typeof draft === 'object') await put((await lockKey(encode(JSON.stringify(draft)), Uint8Array.fromHex(before))).toHex())
  if (now && typeof draft === 'string') {
    const text = await unlockKey(Uint8Array.fromHex(draft), Uint8Array.fromHex(now))
    await put(JSON.parse(new TextDecoder().decode(text)))
  }
}

/** The browser stops this script after half a minute. The key of an open vault stays in its memory until it closes, where no website gets to. */
let kept: string | undefined
const keep = async () => {
  const now = key()?.toHex()
  if (now === kept) return
  const before = kept
  kept = now
  await (now ? chrome.storage.session.set({ key: now }) : chrome.storage.session.remove(['key', ...OPEN]))
  // another vault took the place of the one that it opens
  if (before && now) await pin.set()
  await turnDraft(before, now).catch(() => {}) // nobody waits for a vault because of it
  void tell()
  if (now) void bitwarden.meet()
}
const ready = (async () => {
  kept = (await chrome.storage.session.get<{ key?: string }>('key')).key
  if (kept) await vault.unlock(Uint8Array.fromHex(kept)).catch(() => {})
  await keep()
})()

const lock = async () => {
  vault.lock()
  await keep()
  await chrome.storage.session.remove('left')
  await clear()
}
/** An alarm can come late: in Firefox it stands still while the computer sleeps. */
const lockIfLate = async () => {
  const alarm = await chrome.alarms.get('lock')
  if (alarm && alarm.scheduledTime < Date.now()) await lock()
}

const all = { key, ...vault }
const fills = startFills(all)
const count = startBadge(all, fills)
const passkeys = startPasskeys(all, fills)
const menu = startMenu(all, fills, passkeys)
const offers = startOffers(all, fills)
const presses = startPresses(all, fills, lock)
const pin = startPin(all)

// with all earlier values, and for no page
const { whole: _, takeIn: __, noteBitwarden: ___, ...open } = vault

/** What the extension's own pages can ask. The key is not among it. */
const asked = {
  ...open,
  build: (): number => import.meta.env.BUILD,
  status: async () => ({ ...(await vault.status()), pin: await pin.length(), bitwarden: await bitwarden.status() }),
  connectBitwarden: bitwarden.connect,
  agreeBitwarden: bitwarden.agree,
  meetBitwarden: bitwarden.meet,
  syncBitwarden: bitwarden.again,
  dropBitwarden: bitwarden.drop,
  setPin: pin.set,
  openWithPin: pin.open,
  lock,
  /** Takes with it what was typed and is not saved yet, and the websites that somebody named in the settings, or the next vault on this device would show them. */
  forget: async () => {
    const isSignedIn = await vault.forget()
    await clear().catch(() => {})
    await chrome.storage.session.clear()
    await chrome.storage.local.remove(LAST)
    await settings.write({ never: [], blocked: [] })
    return isSignedIn
  },
  kinds: fills.kinds,
  fill: async (...[tabId, id, given]: Parameters<typeof fills.fill>) => (await passkeys.give(tabId, id)) || fills.fill(tabId, id, given),
  copied,
  /** The person did something, so the time until the vault locks begins again. An item with this `id` counts as used last. */
  use: async (id?: string) => {
    if (id) await vault.use(id)
    const { lockAfter } = await settings.read()
    await (typeof lockAfter === 'number' && lockAfter ? chrome.alarms.create('lock', { delayInMinutes: lockAfter }) : chrome.alarms.clear('lock'))
  },
  signIn: async () => {
    await vault.signIn(signIn)
    const { state } = await vault.sync()
    if (state === 'silent') throw new Unreached(state)
    return !['signed out', 'shut'].includes(state)
  },
  hideTab,
  /** From the tab that asked for a passkey to the page where the person was. When it `opened` the vault, the popup goes on there. */
  goBack: async (own: chrome.tabs.Tab, from: number, opened: boolean) => {
    // they went on to another tab meanwhile
    if (!own.active) return chrome.tabs.remove(own.id!)
    // the question also ends by itself, and by then they may be in another program
    const { focused } = await chrome.windows.get(own.windowId)
    // by its id: Chrome would rather show another tab that was opened from that page
    const page = await chrome.tabs.update(from, { active: true }).catch(() => undefined)
    // it is gone, and with this tab the whole window could be. They go on here
    if (!page) return
    if (opened || focused) await chrome.windows.update(page.windowId, { focused: true })
    // first the tab: Chrome closes a popup when another tab goes, and Firefox opens none
    await chrome.tabs.remove(own.id!)
    if (opened) await openPopup(page).catch(() => {})
  },
}
export type Background = typeof asked

/** What a frame of the extension in a web page can ask, and nothing else: the menu at a field, or a card. Its `name` begins with the token that says which one. */
const inside = (tab: chrome.tabs.Tab, name: string) => {
  const tabId = tab.id!
  const token = name.split('.')[0]!
  const field = () => menu.read(tabId, token)
  const website = () => passkeys.waiting(tabId, token)
  // every frame of the tab hears it, and one knows the token
  const say = (order: Order) => chrome.tabs.sendMessage(tabId, order).catch(() => {})
  return {
    look: async () => {
      const { theme, icons } = await settings.read()
      const at = await field()
      if (at) return { theme, icons, menu: await menu.show(at) }
      const waits = await website()
      if (waits) return { theme, icons, question: await passkeys.show(waits) }
      const card = (await offers.waiting(tabId, token)) && (await offers.show(tabId))
      return card && { theme, icons, card }
    },
    size: (height: number) => say({ token: name, height }),
    end: (to: 'field' | 'away') => say({ token: name, end: to }),
    view: (id: string) => openPopup(tab, `view/${id}`),
    unlock: () => openPopup(tab, 'back'),

    pick: async (id: string) => {
      const at = await field()
      if (at) await menu.pick(tab, at, id)
    },
    take: async (password: string) => {
      const at = await field()
      if (at) await menu.take(at, password)
    },
    add: async () => {
      const at = await field()
      if (at) await menu.add(tab, at)
    },

    save: (given: { id?: string, folder?: string }) => offers.save(tabId, given),
    edit: () => offers.edit(tab),
    decline: () => offers.drop(tabId),

    usePasskey: async (id: string) => {
      const at = await field()
      if (at) await say({ token, end: 'field' })
      if (at || (await website())) await passkeys.pick(tab, id)
    },
    /** What the card says to a website that waits: a new passkey is saved, the browser has one, or there is none. */
    answer: async (how: 'save' | 'leave' | 'decline', given: { id?: string, folder?: string } = {}) => {
      const waits = await website()
      return waits && passkeys[how](waits, given)
    },
  }
}
export type Inside = ReturnType<typeof inside>

chrome.runtime.onMessage.addListener((message: Call | Message, { origin, tab, frameId, documentId, url }) => {
  // a page of the extension. Whoever else sends something runs in a website
  if (origin === location.origin) {
    if (!('call' in message)) return undefined
    const table = (frameId ? inside(tab!, message.token!) : asked) as Record<string, (...given: unknown[]) => unknown>
    return ready.then(lockIfLate).then(() => answer(() => table[message.call]!(...message.given))).finally(keep)
  }
  // a frame of a page is left to the browser, and what a page has locked in has no address of its own, so nothing can be filled in or saved there
  if ('passkey' in message && (frameId || !origin?.startsWith('http'))) return Promise.resolve({ native: true })
  if (!origin?.startsWith('http')) return undefined
  const where = { tabId: tab!.id!, documentId: documentId!, origin, href: url?.startsWith(origin) ? url : origin }
  if ('open' in message) void openPopup(tab!).catch(() => {})
  if ('left' in message) void menu.leave(where.tabId, message.left)
  if ('menu' in message) void menu.turn(where, message.menu, message.isOpen)
  if ('field' in message) {
    return ready.then(lockIfLate).then(() => menu.hear({ kind: message.field, isNew: message.isNew, part: message.part }, where)).catch(() => undefined)
  }
  if ('passkey' in message) {
    return ready.then(lockIfLate).then(() => passkeys.hear(message.passkey, message.asked, where, tab!.incognito)).catch(() => ({ native: true }))
  }
  // nothing is kept of a private window
  if ('typed' in message && !tab!.incognito) void ready.then(lockIfLate).then(() => offers.hear(message.typed, origin, where.tabId, where.documentId)).catch(() => {})
  return undefined
})

chrome.commands.onCommand.addListener((command, tab) => void ready.then(lockIfLate).then(() => presses.key(command, tab)).catch(() => {}))
chrome.contextMenus.onClicked.addListener(({ menuItemId }, tab) => void ready.then(lockIfLate).then(() => presses.click(String(menuItemId), tab)).catch(() => {}))
chrome.tabs.onActivated.addListener(() => void ready.then(count))
chrome.tabs.onUpdated.addListener((_, { url, status }) => {
  if (url || status === 'complete') void ready.then(count)
})
// no address of a page is kept longer than its tab
chrome.tabs.onRemoved.addListener((tabId) => {
  for (const { drop } of [menu, offers, passkeys]) void drop(tabId)
})
chrome.storage.local.onChanged.addListener((change) => {
  if ('rightClick' in change) void showEntries()
  // it reads the whole vault, which nobody needs because of a section that somebody closes
  if (['count', 'rule', 'blocked'].some((name) => name in change)) void ready.then(count)
})

chrome.alarms.onAlarm.addListener(async ({ name }) => {
  await ready
  if (name === 'lock') await lock()
  else if (name === 'copied') await clear()
  else if (name === 'bitwarden') await bitwarden.meet()
  else if (name !== 'sync') await chrome.storage.session.remove(name)
  else {
    const { shared, unsent } = await vault.status()
    if (shared && unsent) await vault.sync()
  }
})
void (async () => {
  if (!(await chrome.alarms.get('sync'))) await chrome.alarms.create('sync', { periodInMinutes: 15 })
})()

// on a Mac, and in Edge anywhere, a browser without a window goes on
chrome.windows.onRemoved.addListener(async () => {
  if ((await chrome.windows.getAll()).length) return
  await ready
  await lock()
})

// not in Firefox, which does not say when the computer locks
chrome.idle?.onStateChanged.addListener(async (state) => {
  if (state !== 'locked' || !(await settings.read()).lockAfter) return
  await ready
  await lock()
})

// Somebody listens, so Firefox takes an update at its next start. It would close the pages of the extension at once, with an unfinished edit in them
chrome.runtime.onUpdateAvailable.addListener(() => {})

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  void showEntries()
  if (reason === 'install') await chrome.tabs.create({ url: 'tab.html' })
  // Firefox puts them into tabs that are older than the extension by itself. A tab that has them already is none the worse for a second time
  if (import.meta.env.MODE === 'firefox') return
  for (const { js, matches, exclude_matches, all_frames, world } of manifest('chrome').content_scripts.slice(0, 2)) {
    const not = (await chrome.tabs.query({ url: exclude_matches })).map(({ id }) => id)
    for (const { id } of await chrome.tabs.query({ url: matches })) {
      if (!not.includes(id)) chrome.scripting.executeScript({ target: { tabId: id!, allFrames: all_frames }, files: js, world }).catch(() => {})
    }
  }
})

import { type Reach, Unreached } from '../vault/vault'
import type { Answer, Asked, Calls } from './carry'
import { SENT } from './sent'

/** An empty page of the vault's site. FKN talks only to websites, so `carry.ts` runs there and asks it for the extension. */
const page = 'https://vault.fkn.app/carry/'

/** A browser stops a background that has not called it for half a minute, also in the middle of its work. */
const awake = async <T>(work: () => Promise<T>) => {
  const beat = setInterval(() => chrome.runtime.getPlatformInfo(), 15_000)
  return work().finally(() => clearInterval(beat))
}

/** The tab that the person was in last. Private windows are signed in on their own, so they count only when there is no other. */
const latest = async () => {
  const last = await chrome.tabs.query({ active: true, lastFocusedWindow: true, windowType: 'normal' })
  const all = await chrome.tabs.query({ active: true, windowType: 'normal' })
  return [...last, ...all].find((tab) => !tab.incognito) ?? all[0]
}

/** Chrome and Edge: the window of a sign-in that never shows. It has no tab, so the page calls us, by the name in its address. */
const openUnseen = async () => {
  const name = crypto.randomUUID()
  const { promise, resolve, reject } = Promise.withResolvers<chrome.runtime.Port>()
  const listen = (port: chrome.runtime.Port) => void (port.name === name && resolve(port))
  chrome.runtime.onConnect.addListener(listen)
  const flow = { url: `${page}#${name}`, interactive: false, abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 60_000 }
  chrome.identity.launchWebAuthFlow(flow).then(reject, reject)
  const port = await promise.finally(() => chrome.runtime.onConnect.removeListener(listen))
  return {
    /** One call at a time: whatever comes back next is its answer. */
    ask: (asked: Asked) =>
      new Promise<Answer>((resolve) => {
        port.onMessage.addListener(resolve)
        port.postMessage(asked)
      }),
    close: async () => port.disconnect(),
  }
}

/** The end is the name that Firefox gave this install. No website knows it, so a tab with this address is ours. */
const address = `${page}#${new URL(chrome.runtime.getURL('')).hostname}`
const ours = async () => (await browser.tabs.query({ url: `${page}*` })).filter((tab) => tab.url === address)

/** Answers once a page is in the tab, ours or Firefox's own about an error. An unloaded tab says "complete" once before it begins. */
const load = async (tabId: number) => {
  const { promise, resolve } = Promise.withResolvers<unknown>()
  let began = false
  const seen = (_: number, { status }: { status?: string }) => {
    if (status === 'loading') began = true
    else if (began) resolve(status)
  }
  browser.tabs.onUpdated.addListener(seen, { tabId, properties: ['status'] })
  await browser.tabs.reload(tabId)
  await promise.finally(() => browser.tabs.onUpdated.removeListener(seen))
}

/** What `carry.ts` leaves in the page in Firefox, which waits for the answer. */
declare const carry: (asked: Asked) => Answer

/** Firefox: a hidden tab, unloaded between runs. A new one each time could blink, and would stand in the list of closed tabs. Answers its id. */
export const hideTab = async () => {
  const last = await latest()
  const kept = (await ours()).find((tab) => tab.incognito === last?.incognito)
  const tab = kept ?? (await browser.tabs.create({ url: address, windowId: last?.windowId, active: false, discarded: true }))
  if (!tab.hidden) await browser.tabs.hide(tab.id!)
  return tab.id!
}
const openHidden = async () => {
  const tabId = await hideTab()
  const loaded = load(tabId)
  return {
    ask: async (asked: Asked): Promise<Answer> => {
      await loaded
      const answer = (await browser.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: (asked: Asked) => carry(asked), args: [asked] }))[0]!.result!
      // with only private windows open the sign-in of the others stays, and whoever removes the vault has to hear that
      return asked[0] === 'signOut' && (await browser.tabs.get(tabId)).incognito ? { why: 'silent' } : answer
    },
    close: async () => {
      // without the permission, which a person can take back, we may not read its address, and would not find it again
      const mayRead = await browser.permissions.contains({ origins: [page] })
      if (mayRead) await browser.tabs.discard(tabId)
      const { url, hidden } = await browser.tabs.get(tabId)
      // and Firefox (162) can lose the address itself when it unloads a page that nobody answered for. Not while somebody is at another page in it
      if (!mayRead || (hidden && url !== address)) await browser.tabs.remove(tabId)
    },
  }
}

const open = import.meta.env.MODE === 'firefox' ? openHidden : openUnseen
const silent = () => {
  throw new Unreached('silent')
}

/** In Firefox only after the person agreed to it, which they can take back at any time in its list of extensions. */
const mayLeave = async () => import.meta.env.MODE !== 'firefox' || browser.permissions.contains({ data_collection: SENT })

const run: Reach = async (work) => {
  if (!(await mayLeave())) throw new Unreached('signed out')
  const { ask, close } = await open().catch(silent)
  const call = <Name extends keyof Calls>(name: Name) =>
    (async (...asked: unknown[]) => {
      // the page has the same limit, but it can go away in the middle, and then nothing in it answers
      const late = new Promise<never>((_, reject) => setTimeout(reject, 30_000))
      const answer = await Promise.race([ask([name, ...asked]), late]).catch(silent)
      if ('why' in answer) throw new Unreached(answer.why)
      if ('error' in answer) throw new Error(answer.error)
      return answer.value
    }) as Calls[Name]
  const write = call('write')
  try {
    return await work({ look: call('look'), read: call('read'), name: call('name'), write: (file, over) => write(file.toBase64(), over), signOut: call('signOut') })
  } finally {
    await close().catch(() => {})
  }
}

/** In Firefox a background that was stopped in the middle left its tab loaded. */
const cleaned = import.meta.env.MODE === 'firefox' && ours().then((tabs) => browser.tabs.discard(tabs.map(({ id }) => id!))).catch(() => {})

export const reach: Reach = async (work) => {
  await cleaned
  return awake(() => run(work))
}

/** Opens the page in a tab, where FKN asks the person, and answers once that tab is gone. It closes by itself when they are through. */
export const signIn = () =>
  awake(async () => {
    const from = await latest()
    const tab = await chrome.tabs.create({ url: `${page}#sign-in`, windowId: from?.windowId, openerTabId: from?.id })
    const { promise, resolve } = Promise.withResolvers<void>()
    const gone = (id: number) => void (id === tab.id && resolve())
    chrome.tabs.onRemoved.addListener(gone)
    // not in front yet when the person comes from a private window
    await chrome.windows.update(tab.windowId, { focused: true })
    await promise.finally(() => chrome.tabs.onRemoved.removeListener(gone))
  })

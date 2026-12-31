// Stands in for the background: answers what a test wants to be shown, does for a frame in a page what the real one does, and keeps all that was said.
import { answer, type Call } from '../../../../src/extension/bridge'
import type { Fills } from '../../../../src/extension/fills'
import { type Menu, startMenu } from '../../../../src/extension/menu'
import type { Card } from '../../../../src/extension/offer'
import type { Message, Order, Shows } from '../../../../src/extension/page/page'
import type { Passkeys } from '../../../../src/extension/passkeys'
import { newId } from '../../../../src/vault/entry'
import type { Vault } from '../../../../src/vault/vault'

/**
 * What a test gives: what may show at a field, or nothing, and what is in the menu there or in the card. One that `stays` is as in the moment before the
 * page hears that it is over, and one that `waits` as in the moment before the frame hears what to show.
 */
export type Given = { shows?: Omit<Shows, 'token'>, menu?: Menu, card?: Card, stays?: boolean, waits?: boolean }

// only for its rule in Firefox, which asks none of them
const { turn } = startMenu({} as Vault, {} as Fills, {} as Passkeys)

/** One after the other, and never while a test forgets it all. */
const keep = (said: object) =>
  void navigator.locks.request('heard', async () => {
    const { heard = [] } = await chrome.storage.session.get<{ heard?: object[] }>('heard')
    await chrome.storage.session.set({ heard: [...heard, said] })
  })

const given = () => chrome.storage.session.get<Given>()
const inside = (tabId: number, name: string): Record<string, (...given: any[]) => unknown> => {
  const say = (order: Order) => chrome.tabs.sendMessage(tabId, order).catch(() => {})
  const end = async (to: 'field' | 'away') => (await given()).stays || say({ token: name, end: to })
  return {
    look: async () => {
      while ((await given()).waits) await new Promise((done) => setTimeout(done, 10))
      const { menu, card } = await given()
      return { icons: false, ...(name.startsWith('card.') ? { card } : { menu }) }
    },
    size: (height: number) => say({ token: name, height }),
    end,
    pick: () => end('field'),
    take: () => end('field'),
  }
}

chrome.runtime.onMessage.addListener((message: Call | Message, { origin, tab, frameId, documentId }) => {
  if (origin === location.origin) {
    if (!('call' in message) || !frameId) return undefined
    const { call, given, token } = message
    keep({ call, given })
    return answer(() => inside(tab!.id!, token!)[call]?.(...given))
  }
  keep({ origin, ...message })
  if ('menu' in message) void turn({ tabId: tab!.id!, documentId: documentId!, origin: origin! }, message.menu, message.isOpen)
  if ('field' in message) return given().then(({ shows }) => shows && { token: newId(), ...shows })
  return undefined
})

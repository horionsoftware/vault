import './once'

import { formWith, isField, kinds } from './fields'
import { attend, away, hear, touched } from './layer'
import { type Asked, isControl, read } from './parts'
import { type Answer, type Asked as Passkey, WAY } from './way'

/**
 * What a page tells the background: a field that somebody is in, with the `part` of an identity that can go into it, that the page with that field is `left`,
 * that the menu with a token opened or closed, that they want the popup, what they typed to sign in, or a passkey that the page itself wants, by a name. The
 * site is `sender.origin`.
 */
export type Message =
  | { field: Asked, isNew: boolean, part?: string }
  | { left: string }
  | { menu: string, isOpen: boolean }
  | { open: true }
  | { typed: Typed }
  | { passkey: string, asked: Passkey }
export type Typed = { username?: string, password?: string, newPassword?: string }
/** What may show at that field: the icon, and the menu, which `opens` by itself or after a press. `token` is for the frame with the menu. */
export type Shows = { token: string, opens: boolean, isShut: boolean }
/**
 * What a page is told: how high one of its frames is, that one is over, which card it shows, or that a new password stands in it, which counts as typed.
 * `isAsked`: the website waits for that card, and no other one takes its place. `again`: something in the vault changed, and maybe it locked or opened. The
 * frames hear that as well. `passkey` is what became of the one with this name.
 */
export type Order = { token: string, height: number } | { token: string, end: 'field' | 'away' } | { card: string | null, isAsked?: true } | { typed: true } | { again: true, isShut: boolean } | ({ passkey: string } & Answer)

const getReady = async (field: HTMLInputElement) => {
  const { signIn, rest, isNew } = read(formWith(field, isControl).filter((other) => other.checkVisibility({ visibilityProperty: true })))
  const slot = rest.get(field)
  const kind = signIn.get(field) ?? slot?.of
  if (!kind) return
  // a card and an address go into any site, and a page can move the keyboard by itself
  if (!signIn.has(field) && !navigator.userActivation.hasBeenActive) return
  const shows = await chrome.runtime.sendMessage<Message, Shows | undefined>({ field: kind, isNew, part: slot?.part })
  if (shows) attend(field, shows)
}

const onFocus = (event: Event) => {
  const [field, ...around] = event.composedPath()
  // a move inside of a shadow root is not heard outside of it
  for (const node of around) if (node instanceof ShadowRoot) node.addEventListener('focusin', onFocus)
  // and not when a page only says so. A tab has one menu, which belongs to the field with the keyboard
  if (isField(field) && field.matches(':focus')) void getReady(field)
}

/** Fields that somebody typed into, and those of them that nothing was said about since. */
const typed = new WeakSet<HTMLInputElement>()
const fresh = new Set<HTMLInputElement>()

const send = () => {
  const last = [...fresh].at(-1)
  if (!last) return
  const found = [...kinds(formWith(last, isField).filter((field) => field.value))]
  const said = found.filter(([field, kind]) => kind === 'username' || (kind !== 'code' && typed.has(field)))
  // a page that nobody has touched can type too, and press its own button
  if (navigator.userActivation.hasBeenActive && said.some(([field]) => fresh.has(field))) {
    const username = said.filter(([, kind]) => kind === 'username').map(([field]) => field.value).join(' ')
    // from the last to the first, so that the first new password stays: after it come its repetition or a PIN
    const all = said.toReversed().map(([field, kind]) => [kind, kind === 'username' ? username : field.value])
    void chrome.runtime.sendMessage<Message>({ typed: Object.fromEntries(all) })
  }
  fresh.clear()
}

window.addEventListener('focusin', onFocus, true)
/** A page that comes back as it was still has the keyboard in its field, and nothing says so again. */
let last: HTMLInputElement | undefined
window.addEventListener('pagehide', () => (last = away()))
window.addEventListener('pageshow', () => last?.matches(':focus') && void getReady(last))
window.addEventListener('input', (event) => {
  const [field] = event.composedPath()
  // a page can say this too, of what it put there itself
  if (!event.isTrusted || !isField(field)) return
  typed.add(field)
  fresh.add(field)
  touched(field)
}, true)
window.addEventListener('click', (event) => {
  const [field] = event.composedPath()
  if (!isField(field)) send()
  // such as after Escape
  else if (event.isTrusted) touched(field)
}, true)
window.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') send()
}, true)
window.addEventListener('submit', send, true)
window.addEventListener('pagehide', send)

/** What the page waits for, by the name that the background has for it. */
const waiting = new Map<string, MessagePort>()
const tellPage = ({ passkey, ...answer }: { passkey: string } & Answer) => {
  waiting.get(passkey)?.postMessage(answer)
  waiting.delete(passkey)
}
window.addEventListener(WAY, (event) => {
  // in a page that was open during an update of Vault the script from before hears it as well, and reaches nobody any more. Nor on a page without a lock
  if (!chrome.runtime?.id || !isSecureContext) return
  event.preventDefault()
  const [port] = (event as MessageEvent).ports
  const passkey = crypto.randomUUID()
  waiting.set(passkey, port!)
  port!.onmessage = async ({ data }: MessageEvent<Passkey>) => {
    // without an answer it waits for the person
    const answer = await chrome.runtime.sendMessage<Message, Answer | undefined>({ passkey, asked: data }).catch((): Answer => ({ native: true }))
    if (answer) tellPage({ passkey, ...answer })
  }
})
window.addEventListener('pagehide', () => {
  for (const passkey of waiting.keys()) void chrome.runtime.sendMessage<Message>({ passkey, asked: { gone: true } })
})

chrome.runtime.onMessage.addListener((order: Order) => ('typed' in order ? send() : 'passkey' in order ? tellPage(order) : hear(order)))

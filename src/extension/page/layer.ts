import { MARK, SHUT } from '../../screens/mark'
import { closest, within } from './fields'
import type { Message, Order, Shows } from './page'

const SVG = 'http://www.w3.org/2000/svg'
const ICON = 20
const GAP = 4
/** The least room for a menu, which is one row of it, and the most that it takes. */
const LEAST = 56
const MOST = 320
/**
 * A press on something that comes or moves under the mouse is meant for what was there before, and goes there. A page could do that on purpose. In ms, a
 * little more than a person takes to see it.
 */
const STILL = 450

/**
 * Something of ours over a web page, above everything in it. The page gets to nothing inside: the tree is closed, and its host is a `div`, since a page
 * that defines an element by another name is given the tree of ours (`attachInternals`, measured in Chromium and Firefox 159).
 */
const layer = <Tag extends 'button' | 'iframe'>(tag: Tag, token: string, style: string) => {
  const inner = document.createElement(tag)
  inner.popover = 'manual'
  inner.dataset.vault = token // for the rule that the background has in Firefox
  inner.style.cssText = `all: initial; position: fixed; inset: 0 auto auto 0; box-sizing: border-box; visibility: hidden; color-scheme: light dark; ${style}`
  const paper = document.createElement('style')
  paper.textContent = '@media print { button, iframe { display: none !important } }' // Chrome would print the names
  const host = document.createElement('div')
  host.style.setProperty('display', 'contents', 'important')
  host.attachShadow({ mode: 'closed' }).append(inner, paper)
  return {
    host,
    inner,
    show: (home: Element) => {
      home.append(host) // at the end, or React 18 finds something that is not its own and draws the whole page again
      inner.showPopover()
    },
  }
}
/** From another number on in each page, since a card goes along to the next one under the same token. */
let count = Date.now()
/** One that was taken away can still say something late, also under the same token. So each has a `name` of its own, and only the one that is there is heard. */
const frame = (token: string, style: string) => {
  const name = `${token}.${(count += 1)}`
  const made = layer('iframe', token, `border-radius: 12px; box-shadow: 0 6px 20px rgb(0 0 0 / .2); pointer-events: none; ${style}`)
  made.inner.title = 'Vault'
  made.inner.setAttribute('credentialless', '') // or it stays empty in Chrome where a page has a `cross-origin-embedder-policy`
  made.inner.src = chrome.runtime.getURL(`inside.html#${name}`)
  return { ...made, name }
}

/** Not an image, since the rules of a page can forbid them. */
const makeIcon = ({ token, isShut }: Shows) => {
  const made = layer('button', token, `display: grid; width: ${ICON}px; height: ${ICON}px; cursor: pointer`)
  made.inner.ariaLabel = 'Vault'
  made.inner.tabIndex = -1
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 512 512')
  for (const [d, fill] of isShut ? SHUT : MARK) {
    const path = document.createElementNS(SVG, 'path')
    path.setAttribute('d', d)
    path.setAttribute('fill', fill)
    path.setAttribute('fill-rule', 'evenodd')
    svg.append(path)
  }
  made.inner.append(svg)
  return made
}

/** The field that somebody is in, with what shows for it. The `height` comes from the menu itself, once it has something to show. */
let now: {
  field: HTMLInputElement
  shows: Shows
  icon: ReturnType<typeof makeIcon>
  menu?: ReturnType<typeof frame>
  height: number
  /** When it came or moved for the last time. */
  moved: number
  /** The keyboard has reached a row of it. */
  isLit: boolean
} | undefined
/** `before` is what had the keyboard, when the card has it now. */
let card: (ReturnType<typeof frame> & { token: string, isAsked: boolean, before?: Element | null }) | undefined

const isOurs = (node: unknown) => !!node && [now?.icon.host, now?.menu?.host, card?.host].includes(node as HTMLDivElement)

/** Nothing outside of an open dialog can be pressed. */
const homeOf = (field: Element) => closest(field, ':modal, :popover-open') ?? document.body
const roomAround = (field: Element) => {
  const { top, bottom } = field.getBoundingClientRect()
  return { above: top - 2 * GAP, below: innerHeight - bottom - 2 * GAP }
}

const isFirefox = import.meta.env.MODE === 'firefox'
/** Only Firefox has a rule for the time that a menu is open. */
const tell = (isOpen: boolean) => {
  if (isFirefox) void chrome.runtime.sendMessage<Message>({ menu: now!.shows.token, isOpen })
}
const closeMenu = () => {
  if (!now?.menu) return
  now.menu.host.remove()
  Object.assign(now, { menu: undefined, height: 0, isLit: false })
  tell(false)
}
const openMenu = () => {
  if (!now || now.menu) return
  const { above, below } = roomAround(now.field)
  // such as in a frame that is as high as its one field. And in Firefox nothing else of the page lies above it, so what the field is in has to stay
  if (Math.max(above, below) < LEAST || (isFirefox && closest(now.field, ':popover-open'))) return
  now.menu = frame(now.shows.token, '')
  now.menu.inner.tabIndex = -1 // the arrows lead there
  now.menu.show(homeOf(now.field))
  tell(true)
}
const leave = () => {
  closeMenu()
  now?.icon.host.remove()
  now = undefined
}

/** Whether one of these is the first thing of the page there. */
const isFirst = (own: Element[], x: number, y: number): boolean => {
  const root = own[0]!.getRootNode() as Document | ShadowRoot
  const first = root.elementsFromPoint(x, y).find((one) => !isOurs(one))
  // a shadow root in Firefox (159) leaves out what lies over it from outside
  return own.includes(first!) && (root instanceof Document || isFirst([root.host], x, y))
}

/** Answers whether it moved. */
const put = ({ host, inner: { style } }: { host: HTMLElement, inner: HTMLElement }, isSeen: boolean, x: number, y: number) => {
  const next = {
    visibility: isSeen ? 'visible' : 'hidden',
    translate: `${Math.round(x)}px ${Math.round(y)}px`,
    zoom: String(1 / (host.parentElement?.currentCSSZoom ?? 1)), // that the page has set for itself
  }
  const isMoved = style.visibility !== next.visibility || style.translate !== next.translate
  Object.assign(style, next)
  return isMoved
}

let turn = 0
/** Keeps icon and menu at their field, for as long as that has the keyboard. */
const follow = () => {
  if (!now) return
  const { field, icon, menu, height } = now
  if (!field.matches(':focus')) return leave()

  const { left, right, top, bottom, width } = field.getBoundingClientRect()
  const middle = (top + bottom) / 2
  const { borderRightWidth, paddingRight } = getComputedStyle(field)
  let x = right - parseFloat(borderRightWidth) - parseFloat(paddingRight) - ICON
  // further in than a button of the page
  const own = [field, ...(field.labels ?? [])]
  while (x > left && ![ICON / 2, ICON - 1].every((part) => isFirst(own, x + part, middle))) x -= ICON
  // something hides the field, and not only an envelope at its start
  const isCovered = ![ICON, width / 2].some((part) => isFirst(own, left + part, middle))
  put(icon, !isCovered && x > left && width >= 4 * ICON, x, middle - ICON / 2)

  if (menu) {
    const { above, below } = roomAround(field)
    const isAbove = height > below && above > below
    const high = Math.min(height, MOST, isAbove ? above : below)
    const wide = Math.min(Math.max(width, 260), document.documentElement.clientWidth - 2 * GAP)
    Object.assign(menu.inner.style, { width: `${wide}px`, height: `${high}px` })
    const start = Math.max(GAP, Math.min(left, document.documentElement.clientWidth - wide - GAP))
    if (put(menu, !!height && !isCovered, start, isAbove ? top - GAP - high : bottom + GAP)) now.moved = performance.now()
    menu.inner.style.pointerEvents = performance.now() - now.moved > STILL ? 'auto' : 'none'
  }
  turn = requestAnimationFrame(follow)
}

/** The last field of this page that the background knows of. */
let known: string | undefined
/** The page goes, and the background forgets the address that it has with that field. Answers the one that somebody is in. */
export const away = () => {
  const field = now?.field
  if (known) void chrome.runtime.sendMessage<Message>({ left: known })
  known = undefined
  leave()
  return field
}

/** Shows what the background allows for a field that somebody is in. */
export const attend = (field: HTMLInputElement, shows: Shows) => {
  known = shows.token
  if (!field.matches(':focus')) return
  leave()
  now = { field, shows, icon: makeIcon(shows), height: 0, moved: 0, isLit: false }
  now.icon.show(homeOf(field))
  // over what somebody typed it would only be in the way
  if (shows.opens && !field.value) openMenu()
  cancelAnimationFrame(turn)
  follow()
}

/** Somebody typed into a field, or pressed it. */
export const touched = (field: HTMLInputElement) => {
  if (field !== now?.field) return
  if (field.value) closeMenu()
  else if (now.shows.opens) openMenu()
}

/** The card with this token, or none. It hears that once a second: a page can draw itself anew, or open a dialog, and nothing outside of that can be pressed. */
const showCard = (token: string | null, isAsked = false) => {
  if (card?.isAsked && !isAsked) return
  const home = within(document, (node): node is HTMLDialogElement => node instanceof HTMLDialogElement && node.matches(':modal')).at(-1) ?? document.body
  if (card && (card.token !== token || card.host.parentElement !== home)) {
    const { host, before } = card
    const isIn = document.activeElement === host
    host.remove()
    card = undefined
    if (isIn) (before as HTMLElement | undefined)?.focus()
  }
  // over an open menu it would close that in Chrome. The next order comes within a second
  if (!token || card || now?.menu) return
  card = { token, isAsked, ...frame(token, 'inset: 12px 12px auto auto; width: min(380px, 100vw - 24px)') }
  card.show(home)
}

export const hear = (order: Order) => {
  if ('card' in order) return showCard(order.card, order.isAsked)
  if ('again' in order) return now && now.shows.isShut !== order.isShut ? attend(now.field, { ...now.shows, isShut: order.isShut }) : undefined
  if (!('token' in order)) return
  if (order.token === card?.name) {
    if ('end' in order) return showCard(null, true)
    const { inner, isAsked } = card
    const isFirst = inner.style.visibility === 'hidden'
    Object.assign(inner.style, { height: `${order.height}px`, visibility: 'visible' })
    setTimeout(() => (inner.style.pointerEvents = 'auto'), STILL)
    // the website waits, so whoever uses the keyboard goes on in there
    if (isAsked && isFirst) {
      card.before = document.activeElement
      inner.focus()
    }
  }
  // the background knows the field alone, not the frame that is there
  if (!now || ![now.menu?.name, now.shows.token].includes(order.token)) return
  if ('height' in order) return void (now.height = order.height)
  if (order.end === 'field') now.field.focus()
  closeMenu()
}

// a page would take a press on one of these for one outside of its dialog, and close it. So this listens before any script of the page does
for (const type of ['pointerdown', 'mousedown', 'touchstart', 'pointerup', 'mouseup', 'touchend', 'click']) {
  addEventListener(type, (event) => {
    if (!isOurs(event.composedPath()[0])) return
    event.stopImmediatePropagation()
    if (type === 'mousedown') event.preventDefault() // the field keeps the keyboard
    if (type !== 'click' || !event.isTrusted) return
    if (now?.menu) return closeMenu()
    openMenu()
    if (!now?.menu) void chrome.runtime.sendMessage<Message>({ open: true })
  }, true)
}

// a dialog of the page that keeps the keyboard inside would take it back out of the card
for (const type of ['focusin', 'focusout'] as const) {
  addEventListener(type, (event: FocusEvent) => void ((isOurs(event.composedPath()[0]) || isOurs(event.relatedTarget)) && event.stopImmediatePropagation()), true)
}

/** Keys that went into the menu, so that the page does not hear them come up either. */
const taken = new Set<string>()
// The field keeps the keyboard, or the page would hear of it, and Chrome gives it to no frame that nobody has pressed in
window.addEventListener('keydown', (event) => {
  if (!event.isTrusted || event.isComposing || !now || event.composedPath()[0] !== now.field) return
  const { key } = event
  if (key === 'Escape' && now.menu) closeMenu()
  else if (key === 'ArrowDown' && !now.menu) {
    openMenu()
    if (!now.menu) return
  } else if (key === 'ArrowDown' || (now.isLit && ['ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(key))) {
    now.isLit = !!now.height
    now.menu!.inner.contentWindow!.postMessage({ token: now.menu!.name, key }, '*')
  } else return
  taken.add(event.code)
  event.preventDefault()
  event.stopImmediatePropagation()
}, true)
window.addEventListener('keyup', (event) => {
  if (taken.delete(event.code)) event.stopImmediatePropagation()
}, true)

import { MARK } from '../../screens/mark'
import { closest } from './fields'
import type { Message, Order, Shows } from './page'

const SVG = 'http://www.w3.org/2000/svg'
const ICON = 20
const GAP = 4
const SHUT: typeof MARK = [
  ['M100 16h312a84 84 0 0 1 84 84v312a84 84 0 0 1-84 84H100a84 84 0 0 1-84-84V100a84 84 0 0 1 84-84z', '#15181c'],
  ['M170 226v-46a86 86 0 0 1 172 0v46h22v170H148V226zm44 0h84v-46a42 42 0 0 0-84 0z', '#eceef1'],
]
/** The least room for a menu, which is one row of it, and the most that it takes. */
const LEAST = 56
const MOST = 320

/**
 * Something of ours over a web page, above everything in it. The page gets to nothing inside: the tree is closed, and its host is a `div`, since a page
 * that defines an element by another name is given the tree of ours (`attachInternals`, measured in Chromium and Firefox 159).
 */
const layer = <Tag extends 'button' | 'iframe'>(tag: Tag, style: string) => {
  const inner = document.createElement(tag)
  inner.popover = 'manual'
  inner.style.cssText = `all: initial; position: fixed; inset: 0 auto auto 0; box-sizing: border-box; visibility: hidden; color-scheme: light dark; ${style}`
  const host = document.createElement('div')
  host.style.setProperty('display', 'contents', 'important')
  host.attachShadow({ mode: 'closed' }).append(inner)
  return {
    host,
    inner,
    show: (home: Element) => {
      home.append(host) // at the end, or React 18 finds something that is not its own and draws the whole page again
      inner.showPopover()
      inner.style.zoom = String(1 / home.currentCSSZoom) // that the page has set for itself
    },
  }
}
const frame = (token: string, style: string) => {
  const made = layer('iframe', `border-radius: 12px; box-shadow: 0 6px 20px rgb(0 0 0 / .2); ${style}`)
  made.inner.title = 'Vault'
  made.inner.src = chrome.runtime.getURL(`inside.html#${token}`)
  return made
}

/** Vault's mark, and a lock while the vault is locked. No image, since the rules of a page can forbid them. */
const makeIcon = (isShut: boolean) => {
  const made = layer('button', `display: grid; width: ${ICON}px; height: ${ICON}px; cursor: pointer`)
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
let now: { field: HTMLInputElement, shows: Shows, icon: ReturnType<typeof makeIcon>, menu?: ReturnType<typeof frame>, height: number } | undefined
let card: (ReturnType<typeof frame> & { token: string }) | undefined

const isOurs = (node: unknown) => !!node && [now?.icon.host, now?.menu?.host, card?.host].includes(node as HTMLDivElement)

/** Nothing outside of an open dialog can be pressed. */
const homeOf = (field: Element) => closest(field, ':modal, :popover-open') ?? document.body
const roomAround = (field: Element) => {
  const { top, bottom } = field.getBoundingClientRect()
  return { above: top - 2 * GAP, below: innerHeight - bottom - 2 * GAP }
}

const closeMenu = () => {
  now?.menu?.host.remove()
  if (now) Object.assign(now, { menu: undefined, height: 0 })
}
const openMenu = () => {
  if (!now || now.menu) return
  const { above, below } = roomAround(now.field)
  // such as in a frame that is as high as its one field
  if (Math.max(above, below) < LEAST) return
  now.menu = frame(now.shows.token, '')
  now.menu.show(homeOf(now.field))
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

const put = ({ inner }: { inner: HTMLElement }, isSeen: boolean, x: number, y: number) => {
  inner.style.visibility = isSeen ? 'visible' : 'hidden'
  inner.style.translate = `${x}px ${y}px`
}

let turn = 0
/** Keeps icon and menu at their field, for as long as one of them has the keyboard. */
const follow = () => {
  if (!now) return
  const { field, icon, menu, height } = now
  const isInMenu = !!menu && document.hasFocus() && (menu.host.getRootNode() as Document | ShadowRoot).activeElement === menu.host
  if (!field.matches(':focus') && !isInMenu) return leave()

  const { left, right, top, bottom, width } = field.getBoundingClientRect()
  const middle = (top + bottom) / 2
  const { borderRightWidth, paddingRight } = getComputedStyle(field)
  let x = right - parseFloat(borderRightWidth) - parseFloat(paddingRight) - ICON
  // further in than a button of the page
  const own = [field, ...(field.labels ?? [])]
  while (x > left && ![ICON / 2, ICON - 1].every((part) => isFirst(own, x + part, middle))) x -= ICON
  // something hides the field
  const isCovered = !isFirst(own, left + Math.min(ICON, width / 2), middle)
  put(icon, !isCovered && x > left && width >= 4 * ICON, x, middle - ICON / 2)

  if (menu && height) {
    const { above, below } = roomAround(field)
    const isAbove = height > below && above > below
    const high = Math.min(height, MOST, isAbove ? above : below)
    const wide = Math.min(Math.max(width, 240), document.documentElement.clientWidth - 2 * GAP)
    Object.assign(menu.inner.style, { width: `${wide}px`, height: `${high}px` })
    const start = Math.max(GAP, Math.min(left, document.documentElement.clientWidth - wide - GAP))
    put(menu, !isCovered, start, isAbove ? top - GAP - high : bottom + GAP)
  }
  turn = requestAnimationFrame(follow)
}

/** Shows what the background allows for a field that somebody is in. */
export const attend = (field: HTMLInputElement, shows: Shows) => {
  if (!field.matches(':focus')) return
  leave()
  now = { field, shows, icon: makeIcon(shows.isShut), height: 0 }
  now.icon.show(homeOf(field))
  // over what somebody typed it would only be in the way
  if (shows.opens && !field.value) openMenu()
  cancelAnimationFrame(turn)
  follow()
}

/** Somebody typed into a field. */
export const typed = (field: HTMLInputElement) => {
  if (field !== now?.field) return
  if (field.value) closeMenu()
  else if (now.shows.opens) openMenu()
}

/** The card with this token, or none. */
const showCard = (token: string | null) => {
  if (card && (card.token !== token || !card.host.isConnected)) {
    card.host.remove()
    card = undefined
  }
  if (!token || card) return
  card = { token, ...frame(token, 'inset: 12px 12px auto auto; width: min(380px, 100vw - 24px)') }
  card.show(document.body)
}

export const hear = (order: Order) => {
  if ('card' in order) return showCard(order.card)
  if (order.token === card?.token) {
    if ('end' in order) return showCard(null)
    Object.assign(card.inner.style, { height: `${order.height}px`, visibility: 'visible' })
  }
  if (order.token !== now?.shows.token) return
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
    if (now?.height) return closeMenu()
    openMenu()
    // no room for it, or a page that lets no frame in
    if (!now?.menu) void chrome.runtime.sendMessage<Message>({ open: true })
  }, true)
}
// the same for the keyboard on its way into the menu and back
for (const type of ['focus', 'focusin', 'blur', 'focusout']) {
  addEventListener(type, (event) => {
    if (isOurs(event.composedPath()[0]) || isOurs((event as FocusEvent).relatedTarget)) event.stopImmediatePropagation()
  }, true)
}
window.addEventListener('keydown', (event) => {
  if (!event.isTrusted || event.isComposing || !now || event.composedPath()[0] !== now.field) return
  if (event.key === 'ArrowDown') {
    openMenu()
    now.menu?.inner.focus()
  } else if (event.key === 'Escape' && now.menu) closeMenu()
  else return
  event.preventDefault()
  event.stopImmediatePropagation()
}, true)

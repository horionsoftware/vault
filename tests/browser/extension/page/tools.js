// What the tests ask in a page. `all` looks into open shadow roots too.
const all = (selector, root = document) =>
  [...root.querySelectorAll('*')].flatMap((element) => [...(element.matches(selector) ? [element] : []), ...(element.shadowRoot ? all(selector, element.shadowRoot) : [])])
const box = (element) => {
  if (!element) return null
  const { left, top, width, height } = element.getBoundingClientRect()
  return { left, top, width, height }
}

/** What the extension lays over a page is an element without a name and with nothing in it: one each for the icon, the menu and the card. */
const OURS = 'div[style="display: contents !important;"]:empty'

Object.assign(globalThis, {
  all,
  box,
  middle: (selector) => { const { left, top, width, height } = box(all(selector)[0]); return [left + width / 2, top + height / 2] },
  ours: () => all(OURS),
  /** A page cannot look into it, so this asks where a press would meet it: how far the one at this place reaches. */
  oursAt: (...place) => {
    const [x, y] = place.map(Math.round)
    const host = document.elementFromPoint(x, y)
    if (!host?.matches(OURS)) return null
    const far = (byX, byY, at = 1) => (document.elementFromPoint(x + byX * at, y + byY * at) === host ? far(byX, byY, at + 1) : at - 1)
    const [left, top] = [x - far(-1, 0), y - far(0, -1)]
    return { left, top, width: x + far(1, 0) + 1 - left, height: y + far(0, 1) + 1 - top }
  },
})

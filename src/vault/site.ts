import type { Rule, Site } from './entry'

/** The whole address of a web page, and whether another one has the same registrable domain, by the browser's own list. */
export type Place = { href: string, isNear: (address: string) => boolean }
export type Group = 'here' | 'near' | 'other'

/** Whether somebody wants nothing of Vault on this page: they named its host, or one that it is under. */
export const isBlocked = (blocked: string[], href: string) => {
  const { hostname } = new URL(href)
  return blocked.some((site) => hostname === site || hostname.endsWith(`.${site}`))
}

const inPattern = (pattern: string, href: string) => {
  try {
    return new RegExp(pattern, 'i').test(href)
  } catch {
    return false // what a person typed there is none
  }
}

/** A router or a computer at home: a number, or a name, that only its own network knows. It has no certificate as a rule. */
const isAtHome = ({ hostname }: URL) =>
  /^(10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168)(\.\d+)+$|^\[(::1]|f[cd]|fe[89ab])|^[^.[]+$|\.(local|lan|home|internal|localhost|home\.arpa)$/.test(hostname)

/**
 * How an item stands to a web page, by the addresses it was saved for. `here`: the same host and port, or what its rule says. `near`: another host of the
 * same owner. A page on http gets only what was saved there, but not at home: an address that was written without `http://` is kept with `https://`.
 * `usual` is the rule of an address without one of its own.
 */
export const groupOf = (sites: Site[], { href, isNear }: Place, usual: Rule = 'domain'): Group => {
  const page = new URL(href)
  const isSure = page.protocol === 'https:' || isAtHome(page)
  const groups = sites.map(({ address, rule = usual }): Group => {
    const saved = URL.parse(address)
    const isHere = saved?.origin === page.origin || (isSure && !!saved && /^https?:$/.test(saved.protocol) && saved.host === page.host)
    // `saved.href` ends the host with a slash, so that `https://shop.example` is no beginning of `https://shop.example.net`
    const holds = {
      domain: isHere,
      host: isHere,
      start: !!saved && page.href.startsWith(saved.href),
      exact: saved?.href === page.href,
      pattern: inPattern(address, page.href),
      never: false,
    }[rule]
    return holds ? 'here' : rule === 'domain' && isSure && isNear(address) ? 'near' : 'other'
  })
  return groups.includes('here') ? 'here' : groups.includes('near') ? 'near' : 'other'
}

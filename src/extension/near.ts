import type { Place } from '../vault/site'

declare global {
  // Chrome's types know it only from 0.3 on, which do not go together with those of Firefox
  namespace chrome.publicSuffix {
    const getDomain: (hostname: string, options: { allowIPAddress: boolean, allowUnknownSuffix: boolean }) => string | null
  }
}

const domainOf = (address: string) => {
  const url = URL.parse(address)
  if (!url || !/^https?:$/.test(url.protocol)) return undefined
  try {
    // a computer at home has a number, or a name that is on no list
    return chrome.publicSuffix.getDomain(url.hostname, { allowIPAddress: true, allowUnknownSuffix: true }) ?? url.hostname
  } catch {} // it refuses names that `URL` takes, such as `*.shop.example`
}

export const placeOf = (href: string): Place => {
  const domain = domainOf(href)
  return { href, isNear: (address) => domain !== undefined && domain === domainOf(address) }
}
/** Whether two addresses have the same registrable domain, by the browser's own list. */
export const isNear = (one: string, other: string) => placeOf(one).isNear(other)

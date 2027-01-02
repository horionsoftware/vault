import { type Entry, type Line, type Site, toFields } from './entry'
import type { Fields } from './items'

/** Only what says something. */
export const filled = (fields: object): Fields =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value && (typeof value !== 'object' || Object.keys(value).length)))

/** What stands among the addresses and is none is a line. Its id is this and the text, and no other line begins so. */
export const ADDRESS = '1 '

/**
 * Without `www.`, and nothing when it is no address. Stricter than `URL.canParse`, where browsers differ: the ids of a list come from its addresses and
 * have to be the same in all of them.
 */
export const hostOf = (address: string) =>
  URL.canParse(address) ? /^[a-z][\w+.-]*:\/\/(?:[^/?#\\]*@)?(?:www\.)?([\w.:[\]\-\u0080-\uffff]+)(?:[/?#]|$)/i.exec(address)?.[1] : undefined

/** A router or a computer at home: a number, or a name, that only its own network knows. It has no certificate as a rule. */
const AT_HOME = /^(10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168)(\.\d+)+$|^\[(::1]|f[cd]|fe[89ab])|^[^.[]+$|\.(local|lan|home|localhost|home\.arpa)$/

/** A whole address out of what somebody wrote, which can have another one inside. By the name that the browser reads in it, which can be one on the internet. */
export const addressOf = (text: string) => {
  if (/^[^/]*:\/\//.test(text)) return text
  const address = `https://${text}`
  return AT_HOME.test(URL.parse(address)?.hostname ?? '') ? `http://${text}` : address
}

/** For what has no name. */
export const nameFrom = ({ sites, username }: { sites: Site[], username?: string | null }) =>
  hostOf(sites.find(({ rule }) => rule !== 'pattern')?.address ?? '') || username

type Found = { [name in Exclude<keyof Entry, 'sites' | 'lines'>]?: Entry[name] | null } & { sites?: Site[], lines: Omit<Line, 'id'>[] }

/** By its name, so that a line that comes in later changes no other. All of them stand before those that a person adds. */
export const lineIds = (lines: { name: string }[]) => lines.map(({ name }, at) => `0${lines.slice(0, at).filter((line) => line.name === name).length} ${name}`)

/** The fields of what another program wrote, where anything can be missing, `null` or empty. `new URL` takes each address that is no pattern. */
export const tidy = ({ name, sites = [], lines, ...others }: Found): Fields => {
  const texts = sites.map(({ address, ...rule }) => ({ address: address.trim(), ...rule })).filter(({ address }) => address)
  const addresses = texts.map((site) => (site.rule === 'pattern' ? site : { ...site, address: addressOf(site.address) }))
  const isGood = ({ address, rule }: Site) => rule === 'pattern' || !!hostOf(address)
  const good = addresses.filter(isGood)
  const bad = texts.filter((_, at) => !isGood(addresses[at]!)).map(({ address }) => address)
  const ids = lineIds(lines)
  return toFields({
    ...filled({ name: name?.trim() || nameFrom({ sites: good, username: others.username }), ...others }),
    sites: good,
    lines: [
      ...lines.map((line, at) => ({ id: ids[at]!, ...line })),
      ...bad.map((value) => ({ id: ADDRESS + value, name: 'Website', value, hidden: false })),
    ],
  })
}

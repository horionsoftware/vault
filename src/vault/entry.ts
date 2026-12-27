import { random } from './file'
import { equal, type Fields } from './items'
import { isSecret, labelOf } from './kinds'

/**
 * Where an address counts: on its whole domain, on its host, on what begins like it, on exactly this address, as a regular expression, or nowhere. In the
 * order of the numbers that Bitwarden's files have for them.
 */
export const RULES = ['domain', 'host', 'start', 'exact', 'pattern', 'never'] as const
export type Rule = (typeof RULES)[number]
/** Without a rule of its own the choice of the device counts. */
export type Site = { address: string, rule?: Rule }

/** A `checkbox` has the value `true` or `false`, and a `linked` line the name of what goes into the field of a web page that is called like it. */
export type Line = { id: string, name: string, value: string, hidden: boolean, type?: 'checkbox' | 'linked' }

/** The fields of an item as docs/format.md has them, with everything that it can have several of as a list. */
export type Entry = {
  /** `login`, `note` or one of KINDS. An import can bring others. */
  type: string
  name?: string
  username?: string
  password?: string
  code?: string
  notes?: string
  folder?: string
  favourite?: boolean
  /** Asks for the main password before it shows or gives away anything. */
  reprompt?: boolean
  sites: Site[]
  /** Of a card, an identity or a key. */
  parts: Record<string, string>
  lines: Line[]
}

/** The id of the line that a part is, and no other line begins so. */
const PART = '0 '

export const several = <T>(fields: Fields, kind: string) =>
  Object.entries(fields).flatMap(([name, value]) => (name.startsWith(`${kind} `) ? [[name.slice(kind.length + 1), value as T] as const] : []))

const isLogin = (fields: Fields) => Object.entries(fields).some(([name, value]) => value && /^(username|password|code)$|^(site|passkey) /.test(name))
/** One without a word about it is a login when it has anything of one, and else a note. */
export const typeOf = (fields: Fields) => (fields.type as string | undefined) ?? (isLogin(fields) ? 'login' : 'note')

export const toEntry = (fields: Fields): Entry => {
  const lines = several<Omit<Line, 'id'>>(fields, 'line').map(([id, line]) => ({ id, ...line }))
  const parts = lines.filter(({ id }) => id.startsWith(PART))
  return {
    ...Object.fromEntries(Object.entries(fields).filter(([name]) => !/^(site|line) /.test(name))),
    type: typeOf(fields),
    sites: several<true | Rule>(fields, 'site').map(([address, rule]) => (rule === true ? { address } : { address, rule })),
    parts: Object.fromEntries(parts.map(({ id, value }) => [id.slice(PART.length), value])),
    lines: lines.filter((line) => !parts.includes(line)),
  }
}

export const toFields = ({ sites = [], parts = {}, lines = [], ...others }: Partial<Entry>): Fields => ({
  ...others,
  ...Object.fromEntries(sites.map(({ address, rule = true }) => [`site ${address}`, rule])),
  ...Object.fromEntries(Object.entries(parts).map(([part, value]) => [`line ${PART}${part}`, { name: labelOf(part), value, hidden: isSecret(part) }])),
  ...Object.fromEntries(lines.map(({ id, ...line }) => [`line ${id}`, line])),
})

/** The item that keeps the names of folders, so that one without an item in it stays, too. Its `kind` says that it is not one of the list. */
export const toFolders = (names: string[]) => ({ id: 'folders', fields: { kind: 'folders', ...Object.fromEntries(names.map((name) => [`folder ${name}`, true])) } })

export const newId = () => random(8).toHex()

/** Lines stand in the order of their ids, so that a new one goes to the end. */
export const newLineId = () => `${Date.now().toString(36)}${random(2).toHex()}`

/** What an edit changed, and nothing else: what came in from another device while the form was open stays. */
export const changes = (before: Entry, after: Entry): Fields => {
  const [was, is] = [toFields(before), toFields(after)]
  return Object.fromEntries(Object.keys({ ...was, ...is }).filter((name) => !equal(was[name], is[name])).map((name) => [name, is[name] ?? null]))
}

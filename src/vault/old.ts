import { type Line, RULES, several } from './entry'
import type { Fields } from './items'
import { KINDS } from './kinds'
import { ADDRESS, addressOf, filled } from './tidy'

type Before = {
  kind?: string
  type?: number
  rules?: { uri: string, match: number }[]
  fields?: { name?: string, type: number, linkedId?: number }[]
  reprompt?: number
}
const [CHECKBOX, LINKED] = [2, 3]

/**
 * Until 28 December 2026 an import put apart, in the field `bitwarden`, what has a place of its own now. This says what such an item lacks, and `null` for
 * what goes. No version that was published did so, and all of this can go as soon as no vault from then is left.
 */
export const missing = (fields: Fields): Fields => {
  const { kind, type, rules = [], fields: marks = [], reprompt, ...others } = (fields.bitwarden ?? {}) as Before
  if (!kind && !rules.length && !marks.length && !reprompt) return {}
  const lines = several<Omit<Line, 'id'>>(fields, 'line')
  const sites = rules.map(({ uri, match }): Fields => {
    const [rule, line] = [RULES[match], `line ${ADDRESS}${uri}`]
    const known = [uri, `https://${uri}`].find((address) => `site ${address}` in fields)
    if (known) return { [`site ${known}`]: rule }
    return line in fields ? { [line]: null, [`site ${rule === 'pattern' ? uri : addressOf(uri)}`]: rule } : {}
  })
  const more = marks.map(({ name = '', type, linkedId }): Fields => {
    const same = lines.filter(([, line]) => line.name === name)
    if (type === LINKED) return { [`line 0${same.length} ${name}`]: { name, value: linkedId === 101 ? 'password' : 'username', hidden: false, type: 'linked' } }
    const checked = same.filter(([, { value }]) => type === CHECKBOX && /^(true|false)$/.test(value))
    return Object.fromEntries(checked.map(([id, line]) => [`line ${id}`, { ...line, type: 'checkbox' }]))
  })
  const kept = filled({ ...others, type: kind && !KINDS[kind] && type })
  return Object.assign(
    // somebody may have made a login of a card meanwhile
    { ...(kind && { type: ['username', 'password', 'code'].some((name) => fields[name]) ? 'login' : kind }), ...(reprompt && { reprompt: true }) },
    ...sites,
    ...more,
    { bitwarden: Object.keys(kept).length ? kept : null },
  )
}

/** The same item as if it had been written today. */
export const renewed = (fields: Fields): Fields => {
  const more = missing(fields)
  if (!Object.keys(more).length) return fields
  return Object.fromEntries(Object.entries({ ...fields, ...more }).filter(([, value]) => value !== null).sort(([one], [other]) => (one < other ? -1 : 1)))
}

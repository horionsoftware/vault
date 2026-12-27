import { type Entry, type Rule, toEntry } from './entry'
import type { Fields } from './items'
import { detailOf } from './kinds'
import { groupOf, type Place } from './site'
import { nameFrom } from './tidy'

/** An item as a list shows it. `name` is never empty, `detail` stands under it, and `text` is what a search looks through. */
export type Item = { id: string, deleted: boolean, used: number, entry: Entry, name: string, detail: string, text: string }

/** Without case and accents. */
export const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

export const order = new Intl.Collator(undefined, { numeric: true }).compare

export const toItem = ({ id, deleted, fields, used = 0 }: { id: string, deleted: boolean, fields: Fields, used?: number }): Item => {
  const entry = toEntry(fields)
  const name = entry.name || nameFrom(entry) || 'No name'
  const detail = detailOf(entry) ?? ''
  return { id, deleted, used, entry, name, detail, text: plain([name, detail, ...entry.sites.map(({ address }) => address), entry.folder].join('\n')) }
}

/** What goes into a web page: a login where it was saved for, a card and an identity anywhere. First what was used last, then what was saved for this very address. */
export const suggested = (items: Item[], place: Place, rule: Rule) => {
  const far = ({ entry: { type, sites } }: Item) =>
    type === 'login' ? ['here', 'near', 'other'].indexOf(groupOf(sites, place, rule)) : type === 'card' || type === 'identity' ? 0 : 2
  return items
    .map((item) => ({ item, far: item.deleted ? 2 : far(item) }))
    .filter(({ far }) => far < 2)
    .sort((one, other) => other.item.used - one.item.used || one.far - other.far || order(one.item.name, other.item.name))
    .map(({ item }) => item)
}

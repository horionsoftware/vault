import { fromItem, type Item as Theirs, namesHere, toItem } from '../vault/bitwarden'
import { BITWARDEN, isThere } from '../vault/device'
import { several } from '../vault/entry'
import { equal, erase, type Fields, isFromFile, type Item, type Items, merge, set, shown } from '../vault/items'

/**
 * An item of the account: when it was `made` and last changed, and its fields as Vault has them. None for one that is left alone, since it belongs to others or
 * does not open. `own` is the item of ours that Vault has made it from.
 */
export type There = { id: string, made: number, at: number, fields?: Fields, own?: string }

/**
 * How an item stood here and there when both were last compared. `at` is when it had last changed there, where that is known, and `theirs` is missing when it
 * never got there. `stuck` says why the two are not in step.
 */
export type Seen = { ours: Fields, theirs?: Fields, at?: number, stuck?: string }

/** All that a comparison comes to. Nothing of it is done yet. */
export type Plan = {
  /** What is new there, as writes of the vault. */
  writes: Items
  /** What is new here: some fields of an item that is there as well, a whole item, perhaps in the place of one there (`over`), and that one was erased. */
  change: { id: string, there: string, send: Fields }[]
  make: { id: string, over?: string }[]
  drop: { id: string, there: string }[]
  /** What two devices have made there at the same time, but for the one that stays. */
  twice: string[]
  /** What was there the last time, and is not in the answer. */
  missing: string[]
  /** How many are left alone there, and not here at all. */
  apart: number
  pairs: Record<string, string>
  seen: Record<string, Seen>
}

const APART = 'Shared in Bitwarden, or in a form that Vault cannot read'

/**
 * As it comes back from there, where a line has no id, and a few things have no place. Only so can both be compared. Nothing is said of a folder in the trash,
 * since that one can be gone by the time that somebody takes the item back.
 */
export const asThere = (fields: Fields): Fields => {
  const folder = fields.deleted ? undefined : (fields.folder as string | undefined)
  // the name of a folder stands for its id
  const { bitwarden: _, ...back } = fromItem(toItem('', fields, folder) as Theirs, new Map([[folder, folder!]]))
  return { ...back, ...(fields.deleted === true && { deleted: true }) }
}

/** A passkey never changes: only its count does, which each side keeps in its own way. */
const isSame = (name: string, one: unknown, other: unknown) => (name.startsWith('passkey ') ? !one === !other : equal(one, other))
const namesOf = (...all: Fields[]) => [...new Set(all.flatMap(Object.keys))].filter((name) => name !== 'bitwarden')
const isLike = (one: Fields = {}, other: Fields = {}) => namesOf(one, other).every((name) => isSame(name, one[name], other[name]))

/** What a field of the account is called here. A line that is new gets a name that is free, since another one can have had that label before. */
const nameIn = (fields: Fields) => {
  const here = new Map<string, string>(namesHere(fields))
  return (name: string) => {
    let free = name
    if (/^line (0\d|1 )/.test(name)) while (free in fields) free += '+'
    return here.get(name) ?? free
  }
}

/**
 * Brings the two sides of one item together. What is new there comes among the writes here: above them where nothing changed here since, and else by its
 * time. So the later one shows, and the other one stays among the earlier values. `send` is what the account lacks after that.
 */
export const meet = (item: Item, { at, fields: theirs = {} }: There, by: string, seen?: Seen) => {
  const before = shown(item)
  const ours = asThere(before)
  const nameHere = nameIn(before)
  const names = namesOf(ours, theirs)
  const isNew = (name: string) => {
    if (name === 'folder' && theirs.deleted) return false
    if (seen?.theirs && !isSame(name, theirs[name], seen.theirs[name])) return true
    // The one date of an item is enough to say who was later with the trash. Another device can have brought that there and back since this one looked
    if (name === 'deleted') return !seen?.theirs || (!!seen.at && seen.at !== at)
    if (seen?.theirs) return false
    // before both were ever compared, what was here says how it was there, since an item with the same id came in from a file of that account
    const all = [nameHere(name), name].map((field) => item[field] ?? [])
    return name in theirs ? !all.flat().some(([, , value]) => isSame(name, value, theirs[name])) : !!all[0]![0] && isFromFile(all[0]![0]![0])
  }
  // what did not get there counts as new here until it does
  const isOurs = (name: string, now = ours) => !seen || !!seen.stuck || !isSame(name, now[name], seen.ours[name])
  const writes = names.filter((name) => !isSame(name, ours[name], theirs[name]) && isNew(name)).map((name) => {
    const field = nameHere(name)
    const last = Math.max(...[item[field], item.erased].map((all) => all?.[0]?.[0] ?? 0))
    return [field, [[isOurs(name) ? at : Math.max(at, last + 1), by, theirs[name] ?? null]]]
  })
  const fresh: Item = Object.fromEntries(writes)
  const now = asThere(shown(merge({ item }, { item: fresh }).item!))
  const send = namesOf(now, theirs).filter((name) => !isSame(name, now[name], theirs[name]) && !(name === 'folder' && now.deleted) && (isOurs(name, now) || isNew(name)))
  return { fresh, now, send: Object.fromEntries(send.map((name) => [name, now[name] ?? null])) }
}

/** All that another item ever had, under the names of this one. A passkey that both have stays as it is here, where it can have a secret more. */
const from = (other: Item, item: Item): Item => {
  const there = new Map([...namesHere(shown(other))].map(([name, field]) => [field as string, name as string]))
  const nameHere = nameIn(shown(item))
  const all = Object.entries(other).filter(([name]) => !['erased', 'bitwarden'].includes(name) && !(name.startsWith('passkey ') && item[name]))
  return Object.fromEntries(all.map(([field, writes]) => [nameHere(there.get(field) ?? field), writes]))
}

/** What says that two items are one and the same, when nothing else does. */
const textOf = (fields: Fields) =>
  JSON.stringify(Object.entries(fields).flatMap(([name, value]) => (['bitwarden', 'folder', 'favourite', 'deleted'].includes(name) ? [] : [[name, name.startsWith('passkey ') || value]])).sort())

/** `before` is what the last comparison on this device saw. What was not taken then is sent again once it changes, or when somebody asks for it (`isAsked`). */
export const planFor = (items: Items, there: There[], by: string, before: Record<string, Seen> = {}, isAsked = false): Plan => {
  const plan: Plan = { writes: {}, change: [], make: [], drop: [], twice: [], missing: [], apart: 0, pairs: {}, seen: {} }
  const write = (id: string, fresh: Item) => void (plan.writes[id] = merge({ [id]: plan.writes[id] ?? {} }, { [id]: fresh })[id]!)
  const partners = new Map(there.map((one) => [one.id, one]))
  // an item that came from the account has the same id here
  const pairs = new Map(several<string>(shown(items[BITWARDEN] ?? {}), 'pair'))

  const byAge = (one: There, other: There) => one.made - other.made || (one.id < other.id ? -1 : 1)
  // What Vault made there it knows again, whatever became of the answer, or of the connection. Two devices can have made it in the same moment, and then each
  // lets the first one stay. One that differs is a copy that somebody made there, and an item of its own
  for (const [id, all] of Map.groupBy(there.filter(({ own, fields }) => fields && isThere(items[own!])), ({ own }) => own!)) {
    const last = pairs.get(id)
    const one = partners.get(last ?? id) ?? all.sort(byAge)[0]!
    if (!one.fields) continue
    const same = [...new Set([one, ...all])].filter(({ fields }) => textOf(fields!) === textOf(one.fields!)).sort(byAge)
    const alive = same.filter(({ fields }) => !fields!.deleted)
    const first = alive[0] ?? same[0]!
    if (first.id !== (last ?? id)) pairs.set(id, (plan.pairs[id] = first.id))
    plan.twice.push(...alive.slice(1).map(({ id }) => id))
  }

  const claims = Map.groupBy(Object.keys(items).filter((id) => isThere(items[id]) && !items[id]!.kind), (id) => pairs.get(id) ?? id)
  const own = [...claims].map(([partner, ids]) => {
    // Two of ours stand for one there when a device saw it there before it heard from FKN that it is one of ours, or after a file of that account was
    // imported once more. The one with the pair goes on with all that the other one had, and that one goes without a trace
    const [id, ...others] = ids.sort((one, other) => +pairs.has(other) - +pairs.has(one) || (one < other ? -1 : 1)) as [string, ...string[]]
    for (const other of others) {
      write(id, from(items[other]!, items[id]!))
      write(other, { erased: erase(items, other)[other]!.erased! })
    }
    const item = merge({ [id]: items[id]! }, { [id]: plan.writes[id] ?? {} })[id]!
    return { id, item, fields: shown(item), partner, seen: ids.map((id) => before[id]).find(Boolean) }
  })
  const loose = new Set(there.filter(({ id, fields }) => fields && !fields.deleted && !claims.has(id) && !plan.twice.includes(id)))
  const alike = Map.groupBy(loose, ({ fields }) => textOf(fields!))
  plan.apart = there.filter(({ id, fields }) => !fields && !claims.has(id)).length

  for (const { id, item, fields, seen, ...one } of own) {
    const ours = asThere(fields)
    let partner = partners.get(one.partner)
    if (!partner && !fields.deleted) {
      if (seen?.theirs) plan.missing.push(one.partner)
      // both had it before they knew of each other, or it was all imported there once more
      partner = alike.get(textOf(ours))?.shift()
      if (partner) {
        plan.pairs[id] = partner.id
        loose.delete(partner)
      }
    }
    /** It was not taken, and nothing has changed since. */
    const isStuck = !isAsked && !!seen?.stuck && isLike(ours, seen.ours) && isLike(partner?.fields, seen.theirs)
    if (partner && !partner.fields) plan.seen[id] = { ours: {}, ...seen, stuck: fields.deleted ? undefined : APART }
    else if (partner) {
      const { fresh, now, send } = meet(item, partner, by, seen)
      const isDone = !Object.keys(send).length
      if (Object.keys(fresh).length) write(id, fresh)
      plan.seen[id] = isStuck && !isDone ? seen! : { ours: now, theirs: partner.fields!, at: partner.at }
      if (isStuck || isDone) continue
      // an item there stays what it is, a login or a note
      if ('type' in send) plan.make.push({ id, over: partner.id })
      else plan.change.push({ id, there: partner.id, send })
    } else if (seen?.theirs && isLike(ours, seen.ours)) {
      // somebody deleted it there for good, and here it can still be brought back
      if (!fields.deleted) write(id, { deleted: [[Math.max(Date.now(), (item.deleted?.[0]?.[0] ?? 0) + 1), by, true]] })
    } else if (isStuck) plan.seen[id] = seen!
    else if (!fields.deleted) plan.make.push({ id })
  }

  const names = new Map([...pairs].map(([id, there]) => [there, id]))
  for (const { id: partner, at, fields, own } of loose) {
    const id = names.get(partner) ?? (own && !isThere(items[own]) ? own : partner)
    const fresh = set(items, { [id]: fields! }, by, at)[id]!
    if (before[id]?.theirs && items[id]?.erased) plan.drop.push({ id, there: partner })
    // one without a name, or anything else, shows nowhere. And where ours has another one by now, this one came back from the trash there
    else if (isThere(fresh) && !isThere(items[id])) {
      plan.writes[id] = fresh
      plan.seen[id] = { ours: asThere(fields!), theirs: fields!, at }
    }
  }
  return plan
}

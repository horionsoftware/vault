import { fromItem, type Item as Theirs, namesHere, toItem } from '../vault/bitwarden'
import { isThere } from '../vault/device'
import { several } from '../vault/entry'
import { equal, type Fields, isFromFile, type Item, type Items, merge, set, shown } from '../vault/items'

/** The item of the vault that says how Vault signs in to a Bitwarden account. It is none of the list, and never goes there. */
export const ACCOUNT = 'bitwarden'

/** An item of the account: when it last changed, and its fields as Vault has them. None for one that is left alone, since it belongs to others or does not open. */
export type There = { id: string, at: number, fields?: Fields }

/** How an item stood here and there when both were last compared. `theirs` is missing when it never got there, and `stuck` says why. */
export type Seen = { ours: Fields, theirs?: Fields, stuck?: string }

/** All that a comparison comes to. Nothing of it is done yet. */
export type Plan = {
  /** What is new there, as writes of the vault. */
  writes: Items
  /** What is new here: some fields of an item that is there as well, a whole item, and that one was erased. It goes to the trash there. */
  change: { id: string, there: string, send: Fields }[]
  make: string[]
  drop: { id: string, there: string }[]
  pairs: Record<string, string>
  seen: Record<string, Seen>
}

/** As it comes back from there, where a line has no id, and a few things have no place. Only so can both be compared. */
export const asThere = (fields: Fields): Fields => {
  const folder = fields.folder as string | undefined
  // the name of a folder stands for its id
  const { bitwarden: _, ...back } = fromItem(toItem('', fields, folder) as Theirs, new Map([[folder, folder!]]))
  return { ...back, ...(fields.deleted === true && { deleted: true }) }
}

/** A passkey never changes: only its count does, which each side keeps in its own way. */
const isSame = (name: string, one: unknown, other: unknown) => (name.startsWith('passkey ') ? !one === !other : equal(one, other))
const namesOf = (...all: Fields[]) => [...new Set(all.flatMap(Object.keys))].filter((name) => name !== 'bitwarden')
const isLike = (one: Fields, other: Fields) => namesOf(one, other).every((name) => isSame(name, one[name], other[name]))

/**
 * Brings the two sides of one item together. What is new there comes among the writes here: above them where nothing changed here since, and else by its
 * time. So the later one shows, and the other one stays among the earlier values. `send` is what the account lacks after that.
 */
export const meet = (item: Item, { at, fields: theirs = {} }: There, by: string, seen?: Seen) => {
  const before = shown(item)
  const ours = asThere(before)
  const here = namesHere(before)
  const names = namesOf(ours, theirs)
  const fieldOf = (name: string) => here.get(name as `line ${string}`) ?? name
  /** Before both were ever compared, what was here says how it was there, since an item with the same id came in from a file of that account. */
  const isNew = (name: string) => {
    if (seen?.theirs) return !isSame(name, theirs[name], seen.theirs[name])
    const all = item[fieldOf(name)] ?? []
    return name in theirs ? !all.some(([, , value]) => isSame(name, value, theirs[name])) : !!all[0] && isFromFile(all[0][0])
  }
  const isOurs = (name: string, now = ours) => !seen || !isSame(name, now[name], seen.ours[name])
  const writes = names.filter((name) => !isSame(name, ours[name], theirs[name]) && isNew(name)).map((name) => {
    const field = fieldOf(name)
    const last = Math.max(...[item[field], item.erased].map((all) => all?.[0]?.[0] ?? 0))
    return [field, [[isOurs(name) ? at : Math.max(at, last + 1), by, theirs[name] ?? null]]]
  })
  const fresh: Item = Object.fromEntries(writes)
  const now = asThere(shown(merge({ item }, { item: fresh }).item!))
  const send = namesOf(now, theirs).filter((name) => !isSame(name, now[name], theirs[name]) && (isOurs(name, now) || isNew(name)))
  return { fresh, now, send: Object.fromEntries(send.map((name) => [name, now[name] ?? null])) }
}

/** What says that two items are one and the same, when nothing else does. */
const textOf = (fields: Fields) =>
  JSON.stringify(Object.entries(fields).flatMap(([name, value]) => (['bitwarden', 'folder', 'favourite'].includes(name) ? [] : [[name, name.startsWith('passkey ') || value]])).sort())

/** `before` is what the last comparison on this device saw. */
export const planFor = (items: Items, there: There[], by: string, before: Record<string, Seen> = {}): Plan => {
  const plan: Plan = { writes: {}, change: [], make: [], drop: [], pairs: {}, seen: {} }
  // an item that came from the account has the same id here
  const pairs = new Map(several<string>(shown(items[ACCOUNT] ?? {}), 'pair'))
  const partners = new Map(there.map((one) => [one.id, one]))
  const own = Object.entries(items).filter(([, item]) => isThere(item) && !item.kind).map(([id, item]) => ({ id, item, fields: shown(item), partner: pairs.get(id) ?? id }))
  // Another device can have seen an item there before it heard from FKN that it is one of ours. Then two of ours stand for it, and the one with a pair stays
  const claims = Map.groupBy(own, ({ partner }) => partner)
  const rank = ({ id, fields }: typeof own[number]) => `${+!!fields.deleted}${+!pairs.has(id)}${id}`
  const first = new Set([...claims.values()].map((all) => all.reduce((one, other) => (rank(one) < rank(other) ? one : other))))
  const loose = new Set(there.filter(({ id, fields }) => fields && !fields.deleted && !claims.has(id)))
  const alike = Map.groupBy(loose, ({ fields }) => textOf(fields!))

  const remove = (id: string, { deleted }: Item) => void (plan.writes[id] = { deleted: [[Math.max(Date.now(), (deleted?.[0]?.[0] ?? 0) + 1), by, true]] })

  for (const one of own) {
    const { id, item, fields } = one
    const seen = before[id]
    const partner = partners.get(one.partner)
    if (partner && !partner.fields) continue
    if (partner && !first.has(one)) {
      const { now, send: { deleted: _, ...send } } = meet(item, partner, by, seen)
      if (Object.keys(send).length) plan.change.push({ id, there: partner.id, send })
      else if (!fields.deleted) remove(id, item)
      plan.seen[id] = { ours: now, theirs: partner.fields! }
    } else if (partner) {
      const { fresh, now, send } = meet(item, partner, by, seen)
      if (Object.keys(fresh).length) plan.writes[id] = fresh
      // an item there stays what it is, a login or a note
      if ('type' in send) {
        plan.make.push(id)
        plan.drop.push({ id, there: partner.id })
      } else if (Object.keys(send).length) plan.change.push({ id, there: partner.id, send })
      plan.seen[id] = { ours: now, theirs: partner.fields!, ...(seen?.stuck && isLike(now, seen.ours) && isLike(partner.fields!, seen.theirs!) && { stuck: seen.stuck }) }
    } else if (seen?.theirs && isLike(asThere(fields), seen.ours)) {
      // somebody deleted it there for good, and here it can still be brought back
      if (!fields.deleted) remove(id, item)
    } else if (!fields.deleted) {
      const ours = asThere(fields)
      const same = alike.get(textOf(ours))?.shift()
      if (same) {
        plan.pairs[id] = same.id
        plan.seen[id] = { ours, theirs: same.fields! }
        loose.delete(same)
      } else if (seen && isLike(ours, seen.ours)) plan.seen[id] = seen
      else plan.make.push(id)
    }
  }

  const names = new Map([...pairs].map(([id, there]) => [there, id]))
  for (const { id: partner, at, fields } of loose) {
    const id = names.get(partner) ?? partner
    const fresh = set(items, { [id]: fields! }, by, at)[id]!
    if (before[id]?.theirs && items[id]?.erased) plan.drop.push({ id, there: partner })
    // one without a name, or anything else, shows nowhere. And where ours has another one by now, this one came back from the trash there
    else if (isThere(fresh) && !isThere(items[id])) {
      plan.writes[id] = fresh
      plan.seen[id] = { ours: asThere(fields!), theirs: fields! }
    }
  }
  return plan
}

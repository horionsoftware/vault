import { BITWARDEN, type Device, isThere } from '../vault/device'
import { several } from '../vault/entry'
import { random, Refused } from '../vault/file'
import { equal, type Fields, type Items, lastOf, merge, set, shown } from '../vault/items'
import { missing } from '../vault/old'
import { Unreached } from '../vault/vault'
import { type Account, Declined, type Session } from './account'
import { asThere, isLike, type Plan, planFor, type Seen } from './merge'

/** How many items are new, changed and deleted on one side. */
export type Count = { made: number, changed: number, dropped: number }
/** What is to be done before it is done: in the vault (`here`) and in the account (`there`). `both` are in both already. */
export type Question = { email: string, both: number, here: Count, there: Count }
/** `stuck` has the items that are not in step, by their ids, and why. `apart` is how many others there stay out of the vault. */
export type Done = { stuck: Record<string, string>, apart: number }
/** `off`: no account is set. `asks`: a person looks at the `question` first. Whatever else comes in between is thrown. */
export type Met = { state: 'off' } | { state: 'asks', question: Question } | ({ state: 'done' } & Done)

/**
 * What a device keeps of the account: how the two sides stood when it last compared them, which moment of each that was, and the folders. It counts for one
 * connection, which the name of the `device` stands for: whoever ends it and begins anew can have another account by then.
 */
type Noted = { device: string, revision: number, end: string, items: Record<string, Seen>, apart: number, folders: string[] }

/** More than this at once, and a person looks first. So no trouble on one side empties the other. */
const MANY = 20

/** The names of the folders that stay without an item, and with those that are only there because of one. What is in the trash needs none. */
const keptIn = (items: Items) => new Set(several(shown(items.folders ?? {}), 'folder').map(([name]) => name))
const foldersIn = (items: Items) =>
  keptIn(items).union(new Set(Object.values(items).flatMap((item) => (isThere(item) && !item.kind && !shown(item).deleted && (shown(item).folder as string)) || [])))

/** Nobody misses where an item lies, nor one that was there twice. */
const isMore = (fields: object) => Object.keys(fields).some((name) => !['folder', 'favourite', 'erased'].includes(name))
const countOf = (items: Items, { writes, change, make, drop }: Plan): Pick<Question, 'here' | 'there'> => {
  const came = Object.entries(writes)
  const isDropped = ([, item]: [string, Items[string]]) => shown(item).deleted === true
  const old = came.filter(([id, item]) => isThere(items[id]) && isMore(item))
  return {
    here: { made: came.filter(([id]) => !isThere(items[id])).length, changed: old.filter((one) => !isDropped(one)).length, dropped: old.filter(isDropped).length },
    there: {
      made: make.length,
      changed: change.filter(({ send }) => isMore(send) && !send.deleted).length,
      dropped: change.filter(({ send }) => send.deleted).length + drop.length,
    },
  }
}

/** One thing that the account does not take, or that cannot be locked, stops no other. */
const reasonOf = (error: unknown) => {
  if (error instanceof Unreached || error instanceof Refused) throw error
  return error instanceof Declined ? error.message : 'Bitwarden cannot hold this item'
}

/**
 * Brings the vault and a Bitwarden account together, once. First comes in what is new there, also what ours takes the place of: so that is kept here among
 * the earlier values. `isAgreed` is the word of a person for all that is to be done now, and `isAsked` their wish to try again what was not taken. `hear` asks
 * FKN for what the person's other devices did, and answers nothing when there is no such thing.
 */
export const meetOnce = async (
  device: Pick<Device, 'whole' | 'takeIn' | 'noteBitwarden'>,
  sessionFor: (account: Account) => Session,
  { isAgreed = false, isAsked = false, hear }: { isAgreed?: boolean, isAsked?: boolean, hear?: () => Promise<unknown> } = {},
): Promise<Met> => {
  const { items, end, noted: last } = await device.whole() as { items: Items, end: string, noted?: Noted }
  const account = shown(items[BITWARDEN] ?? {}) as Partial<Account> & { since?: number }
  if (!account.client) return { state: 'off' }
  const noted = last?.device === account.device ? last : undefined
  const by = random(4).toHex()
  // what an import put elsewhere until 28 December 2026 would look as if somebody had taken it away
  const old = Object.entries(items).map(([id, item]) => [id, missing(shown(item))] as const).filter(([, fields]) => Object.keys(fields).length)
  if (old.length) {
    await device.takeIn(set(items, Object.fromEntries(old), by, Math.floor(Date.now() / 1000)))
    return meetOnce(device, sessionFor, { isAgreed, isAsked, hear })
  }
  const session = sessionFor(account as Account)
  const revision = await session.revision()
  const done = ({ items, apart }: Pick<Noted, 'items' | 'apart'>): Met =>
    ({ state: 'done', stuck: Object.fromEntries(Object.entries(items).flatMap(([id, { stuck }]) => (stuck ? [[id, stuck]] : []))), apart })
  if (account.since && !isAsked && noted?.revision === revision && noted.end === end) return done(noted)
  // first what other devices did: when that comes after this, it counts as done after all that is there
  if (hear && account.since && (await hear().catch(() => false))) return meetOnce(device, sessionFor, { isAgreed, isAsked })

  const there = await session.read(Object.keys(items))
  let plan = planFor(items, there.items, by, noted?.items, isAsked)
  // an answer can lack an item that is there all the same, and only who asks for that one hears that it is gone
  const found = plan.missing.length > MANY ? [] : (await Promise.all(plan.missing.map(session.find))).filter((one) => !!one)
  if (found.length) plan = planFor(items, [...there.items, ...found], by, noted?.items, isAsked)
  const counts = countOf(items, plan)
  const isMuch = plan.missing.length > MANY || Object.values(counts).some(({ changed, dropped }) => changed + dropped > Math.max(MANY, there.items.length / 10))
  if (!isAgreed && (!account.since || isMuch)) {
    const both = Object.values(plan.seen).filter(({ theirs }) => theirs).length - counts.here.made
    return { state: 'asks', question: { email: there.email, both, ...counts } }
  }

  // folders by their names: each side gets what the other one has made, and loses what it has taken away since the last time
  const before = new Set(noted?.folders)
  const theirs = new Set(there.folders.keys())
  const ours = foldersIn(items)
  const came = theirs.difference(keptIn(items)).difference(before.difference(ours))
  const went = ours.intersection(before).difference(theirs)
  const folders: Fields = Object.fromEntries([...[...came].map((name) => [`folder ${name}`, true]), ...[...went].map((name) => [`folder ${name}`, null])])
  const writes = merge(plan.writes, came.size + went.size ? { folders: set(items, { folders: { kind: 'folders', ...folders } }, by).folders! } : {})
  if (Object.keys(writes).length) await device.takeIn(writes)
  const now = merge(items, writes)

  const pairs = { ...plan.pairs }
  const known = new Set(theirs)
  /** A folder that was not taken is none there. */
  const inside = (folder: unknown) => (known.has(folder as string) ? folder : undefined)
  const waiting = new Set([...plan.change, ...plan.make, ...plan.drop].map(({ id }) => id))
  const seen = { ...Object.fromEntries(Object.entries(noted?.items ?? {}).filter(([id]) => waiting.has(id))), ...plan.seen }
  const note = (id: string, there: Pick<Seen, 'theirs' | 'at' | 'stuck'>) => {
    seen[id] = { ours: asThere(shown(now[id]!)), last: lastOf(now[id]!), ...there }
    waiting.delete(id)
  }
  const attempt = async (id: string, work: () => Promise<Pick<Seen, 'theirs' | 'at'> | undefined>) => {
    try {
      const one = await work()
      if (one) note(id, one)
    } catch (error) {
      note(id, { theirs: plan.seen[id]?.theirs, at: plan.seen[id]?.at, stuck: reasonOf(error) })
    }
  }
  let isDone = false
  /** Both moments are those from before the work. So the next time compares once more, and sees whether all of it got there. */
  const keep = () =>
    device.noteBitwarden({
      device: account.device!, revision, end: isDone ? end : '', items: seen, apart: plan.apart, folders: [...known.intersection(foldersIn(now).union(before))],
    } satisfies Noted)
  try {
    // the browser can stop this at any moment
    if (waiting.size) await keep()
    for (const name of foldersIn(now).difference(theirs)) await session.addFolder(name).then(() => known.add(name), reasonOf)
    const isMove = ({ send }: Plan['change'][number]) => equal(Object.keys(send), ['folder'])
    for (const [folder, all] of Map.groupBy(plan.change.filter(isMove), ({ send }) => (send.folder ?? undefined) as string | undefined)) {
      const isMoved = await session.move(all.map(({ there }) => there), folder).then(() => true, (error) => void reasonOf(error))
      for (const { id } of isMoved ? all : []) note(id, { at: plan.seen[id]!.at, theirs: { ...plan.seen[id]!.theirs, folder: inside(folder) } })
    }
    for (const { id, there, send: { deleted, ...send } } of plan.change.filter((one) => !isMove(one))) {
      await attempt(id, async () => {
        // First the trash, or the way out of it. An item there has one date for everything, and a change that got there alone would count as the later word on where
        // the item lies
        if (deleted !== undefined) {
          await (deleted ? session.remove([there]) : session.restore([there]))
          // its date is another one now. And when more of it is, the next time sees how. Nothing was said of its folder in the trash
          const theirs = { ...plan.seen[id]!.theirs, deleted: deleted ? true : undefined }
          const moved = await session.find(there)
          if (!isLike(moved?.fields, { ...theirs, folder: moved?.fields?.folder })) return undefined
          if (!Object.keys(send).length) return { theirs, at: moved!.at }
        }
        const one = await session.change(there, send, asThere(shown(now[id]!)).type as string)
        return one && { theirs: one.fields, at: one.at }
      })
    }
    for (const { id, over } of plan.make) {
      await attempt(id, async () => {
        const ours = shown(now[id]!)
        const one = await session.make(id, ours)
        // what it was before stays the one that ours stands for until it is in the trash
        if (over) await session.remove(ours.deleted ? [over, one.id] : [over])
        pairs[id] = one.id
        const made = ours.deleted ? await session.find(one.id) : one
        return made && { theirs: made.fields, at: made.at }
      })
    }
    if (plan.twice.length + plan.drop.length) {
      await session.remove([...plan.twice, ...plan.drop.map(({ there }) => there)])
      for (const { id } of plan.drop) {
        delete seen[id]
        waiting.delete(id)
      }
    }
    if (!waiting.size) {
      // what still waits would lie nowhere there
      for (const name of theirs.intersection(before).difference(foldersIn(now))) await session.dropFolder(name).then(() => known.delete(name), reasonOf)
      isDone = true
    }
  } finally {
    if (Object.keys(pairs).length) {
      const named = Object.fromEntries(Object.entries(pairs).map(([id, there]) => [`pair ${id}`, there]))
      await device.takeIn({ [BITWARDEN]: set(items, { [BITWARDEN]: named }, by)[BITWARDEN]! })
    }
    await keep()
  }
  return done({ items: seen, apart: plan.apart })
}

import { type Device, isThere } from '../vault/device'
import { several } from '../vault/entry'
import { random } from '../vault/file'
import { equal, type Fields, type Items, merge, set, shown } from '../vault/items'
import { type Account, Declined, type Session } from './account'
import { ACCOUNT, asThere, type Plan, planFor, type Seen } from './merge'

/** How many items are new, changed and deleted on one side. */
export type Count = { made: number, changed: number, dropped: number }
/** What is to be done before it is done: in the vault (`here`) and in the account (`there`). `both` are in both already. */
export type Question = { email: string, both: number, here: Count, there: Count }
/**
 * `off`: no account is set. `asks`: a person looks at the `question` first. `done` comes with the ids of the items that the account did not take. Whatever
 * else comes in between is thrown.
 */
export type Met = { state: 'off' } | { state: 'asks', question: Question } | { state: 'done', stuck: string[] }

/**
 * What a device keeps of the account: how the two sides stood when it last compared them, which moment of each that was, and the folders. It counts for one
 * connection, which the name of the `device` stands for: whoever ends it and begins anew can have another account by then.
 */
type Noted = { device: string, revision: number, end: string, items: Record<string, Seen>, folders: string[] }

/** More than this at once, and a person looks first. So no trouble on one side empties the other. */
const MANY = 20

/** The names of the folders that stay without an item, and with those that are only there because of one. */
const keptIn = (items: Items) => new Set(several(shown(items.folders ?? {}), 'folder').map(([name]) => name))
const foldersIn = (items: Items) =>
  keptIn(items).union(new Set(Object.values(items).flatMap((item) => (isThere(item) && !item.kind && (shown(item).folder as string)) || [])))

/** Where an item lies is no change that anybody could miss. */
const isMore = (fields: object) => Object.keys(fields).some((name) => !['folder', 'favourite'].includes(name))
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

/**
 * Brings the vault and a Bitwarden account together, once. First comes in what is new there, also what ours takes the place of: so that is kept here among
 * the earlier values. `isAgreed` is the word of a person for all that is to be done now. `hear` asks FKN for what the person's other devices did, and
 * answers nothing when there is no such thing.
 */
export const meetOnce = async (
  device: Pick<Device, 'whole' | 'takeIn' | 'noteBitwarden'>,
  sessionFor: (account: Account) => Session,
  { isAgreed = false, hear }: { isAgreed?: boolean, hear?: () => Promise<unknown> } = {},
): Promise<Met> => {
  const { items, end, noted: last } = await device.whole() as { items: Items, end: string, noted?: Noted }
  const account = shown(items[ACCOUNT] ?? {}) as Partial<Account> & { since?: number }
  if (!account.client) return { state: 'off' }
  const noted = last?.device === account.device ? last : undefined
  const session = sessionFor(account as Account)
  const revision = await session.revision()
  const done = (all: Record<string, Seen>): Met => ({ state: 'done', stuck: Object.keys(all).filter((id) => all[id]!.stuck) })
  if (account.since && noted?.revision === revision && noted.end === end) return done(noted.items)

  const there = await session.read()
  const by = random(4).toHex()
  const plan = planFor(items, there.items, by, noted?.items)
  const counts = countOf(items, plan)
  // an item that is only on one side can be one that another device has just taken to the other
  if (hear && account.since && counts.here.made + counts.there.made && (await hear().catch(() => false))) return meetOnce(device, sessionFor, { isAgreed })
  const isMuch = Object.values(counts).some(({ changed, dropped }) => changed + dropped > Math.max(MANY, there.items.length / 10))
  if (!isAgreed && (!account.since || isMuch)) {
    return { state: 'asks', question: { email: there.email, both: Object.keys(plan.seen).length - counts.here.made, ...counts } }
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

  const seen = { ...plan.seen }
  const pairs = { ...plan.pairs }
  /** One item that is not taken stops no other. It is not sent again before it changes. */
  const attempt = async (id: string, work: () => Promise<unknown>) => {
    try {
      await work()
    } catch (error) {
      if (!(error instanceof Declined)) {
        delete seen[id]
        throw error
      }
      seen[id] = { ours: asThere(shown(now[id]!)), theirs: plan.seen[id]?.theirs, stuck: error.message }
    }
  }
  const waiting = new Set([...plan.change.map(({ id }) => id), ...plan.make, ...plan.drop.map(({ id }) => id)])
  for (const id of waiting) delete seen[id]
  const known = new Set(theirs)
  let isDone = false
  try {
    for (const name of foldersIn(now).difference(theirs)) {
      await session.addFolder(name)
      known.add(name)
    }
    const moves = Map.groupBy(plan.change.filter(({ send }) => equal(Object.keys(send), ['folder'])), ({ send }) => send.folder as string | null)
    for (const [folder, all] of moves) {
      await session.move(all.map(({ there }) => there), folder ?? undefined)
      for (const { id } of all) seen[id] = { ours: plan.seen[id]!.ours, theirs: { ...plan.seen[id]!.theirs, folder: folder ?? undefined } }
    }
    for (const { id, there, send: { deleted, ...send } } of plan.change.filter(({ send }) => !equal(Object.keys(send), ['folder']))) {
      await attempt(id, async () => {
        const last = plan.seen[id]!
        const one = Object.keys(send).length ? await session.change(there, send, last.ours.type as string) : { fields: last.theirs }
        // another one by now: the next time sees how
        if (!one) return
        if (deleted !== undefined) await (deleted ? session.remove([there]) : session.restore([there]))
        seen[id] = { ours: last.ours, theirs: { ...one.fields, deleted: deleted === undefined ? one.fields?.deleted : deleted || undefined } }
      })
    }
    for (const id of plan.make) {
      await attempt(id, async () => {
        const one = await session.make(shown(now[id]!))
        pairs[id] = one.id
        seen[id] = { ours: asThere(shown(now[id]!)), theirs: one.fields }
      })
    }
    if (plan.drop.length) await session.remove(plan.drop.map(({ there }) => there))
    for (const { id } of plan.drop) waiting.delete(id)
    for (const name of theirs.intersection(before).difference(foldersIn(now))) {
      await session.dropFolder(name)
      known.delete(name)
    }
    isDone = [...waiting].every((id) => seen[id])
  } finally {
    if (Object.keys(pairs).length) {
      const named = Object.fromEntries(Object.entries(pairs).map(([id, there]) => [`pair ${id}`, there]))
      await device.takeIn({ [ACCOUNT]: set(items, { [ACCOUNT]: named }, by)[ACCOUNT]! })
    }
    // what is still to do keeps how it stood before
    const left = Object.fromEntries(Object.entries(noted?.items ?? {}).filter(([id]) => waiting.has(id) && !seen[id]))
    // both moments are those from before the work. So the next time compares once more, and sees whether all of it got there
    const folders = [...known.intersection(foldersIn(now).union(before))]
    await device.noteBitwarden({ device: account.device!, revision, end: isDone ? end : '', items: { ...left, ...seen }, folders } satisfies Noted)
  }
  return done(seen)
}

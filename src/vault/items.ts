/** Which of two changes is the later one: a number, and the writer when the numbers are the same. */
export type Stamp = [at: number, by: string]
/** `null` says that the field was taken away. One without a value says that the value with its stamp was erased. */
export type Write = [at: number, by: string, value?: unknown]
/** Each field with its last values, the newest first, and in `erased` the stamps of what was erased. */
export type Item = Record<string, Write[]>
export type Items = Record<string, Item>
export type Fields = Record<string, unknown>

const KEEP = 10

export const compare = (a: Stamp | Write, b: Stamp | Write) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)
export const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Both records under the names of either, always in the same order, so that equal vaults are equal text. */
const both = <T>(a: Record<string, T> = {}, b: Record<string, T> = {}, work: (a?: T, b?: T) => T): Record<string, T> =>
  Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].sort().map((name) => [name, work(a[name], b[name])]))

/** What has a value, the newest first. */
export const left = (writes: Write[] = []) => writes.filter(({ length }) => length > 2)

/** The newest first. Of two with the same stamp the erased one stays. */
const inOrder = (writes: Write[]) =>
  writes.toSorted((one, other) => compare(other, one) || one.length - other.length).filter((write, at, all) => !at || compare(write, all[at - 1]!))

/**
 * Only the stamps stay of what was erased, for the whole item: a field can have the address of a website as its name. By them it goes from every other copy,
 * and so does what has ten newer ones, which whoever erased the item did not have any more.
 */
const mergeItem = (ours: Item = {}, theirs: Item = {}): Item => {
  const erased = inOrder([ours, theirs].flatMap((item) => Object.values(item).flat()).filter(({ length }) => length < 3))
  const item = both({ erased, ...ours }, theirs, (one = [], other = []) => left(inOrder([...one, ...other, ...erased]).slice(0, KEEP)))
  return Object.fromEntries(Object.entries({ ...item, erased }).filter(([, writes]) => writes.length))
}

export const merge = (a: Items, b: Items): Items => both(a, b, mergeItem)

/** The newest of its stamps, also of those that were erased. */
export const lastOf = (item: Item) => Math.max(0, ...Object.values(item).flatMap((writes) => writes.map(([at]) => at)))

/** What an item shows. */
export const shown = (item: Item): Fields =>
  Object.fromEntries(Object.entries(item).flatMap(([name, writes]) => left(writes).slice(0, 1).flatMap(([, , value]) => (value === null ? [] : [[name, value]]))))

/**
 * Writes what differs. `null` takes a field away, and `undefined` says nothing about it. A number is always above those that the field has here, and above what was
 * erased. `clock` is in milliseconds for what a person types, and in seconds for what comes from a file. So no file covers what was typed on another device.
 */
export const set = (items: Items, many: Record<string, Fields>, by: string, clock = Date.now()): Items => {
  const written = Object.entries(many).map(([id, fields]): [string, Item] => {
    const item = items[id] ?? {}
    const now = shown(item)
    const changed = Object.entries(fields).filter(([name, value]) => value !== undefined && !equal(now[name] ?? null, value))
    const after = (writes?: Write[]) => (writes?.[0]?.[0] ?? 0) + 1
    return [id, Object.fromEntries(changed.map(([name, value]): [string, Write[]] => [name, [[Math.max(clock, after(item[name]), after(item.erased)), by, value]]]))]
  })
  return merge(items, Object.fromEntries(written))
}

/** What was typed counts in milliseconds, and a file in seconds. */
export const isFromFile = (at: number) => at < 1e11

/** For good, on every device that takes this in. What was typed elsewhere meanwhile has a stamp of its own, and stays. */
export const erase = (items: Items, id: string): Items =>
  merge(items, { [id]: { erased: Object.values(items[id] ?? {}).flat().map(([at, by]): Write => [at, by]) } })

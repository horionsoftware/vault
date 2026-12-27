import { ChevronDown, Copy, EllipsisVertical, ExternalLink, FolderClosed, List as Lines, Plus, Search, SlidersHorizontal, X } from 'lucide-preact'
import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'

import { newId, toEntry } from '../vault/entry'
import type { Fields } from '../vault/items'
import { type Item, plain, suggested } from '../vault/shown'
import { isBlocked } from '../vault/site'
import { hostOf } from '../vault/tidy'
import { useConfirm, useCopyOf, useDelete, useFill } from './fill'
import { FolderName } from './folders'
import { useHere } from './here'
import { copiesOf, Face, TYPES, typeOf, websiteOf } from './kinds'
import { Choice, Corner, Menu, Press, Title, useAct } from './parts'
import { Line } from './sync'

/** More than any screen shows. The next ones come when somebody scrolls that far. All 3,000 at once would hold up a letter in the search for 0.2 s. */
const ROWS = 100

/** Opens the form of a new item, or goes on with one that was left unfinished here. */
export const useAdd = () => {
  const { host: { page }, items, filter: { folder }, draft, keep, go } = useHere()
  return async (type: string, from?: Fields) => {
    const origin = page && new URL(page.href).origin
    const left = draft.findLast((one) => !from && one.after.type === type && one.origin === origin && !items.some(({ id }) => id === one.id))
    const id = left?.id ?? newId()
    if (!left) {
      const entry = toEntry({ type, ...(from ?? (folder ? { folder } : {})) })
      const start = from || type !== 'login' ? entry : { ...entry, name: page && hostOf(page.href), sites: [{ address: origin ?? '' }] }
      await keep(id, { id, before: start, after: start, origin })
    }
    go(`edit/${id}`)
  }
}

/** `isAlone`: nothing is open, neither over it nor beside it. */
export const List = ({ isAlone, isAway }: { isAlone: boolean, isAway: boolean }) => {
  const { host: { page, left, leave }, items, folders, filter, setFilter, isWide, settings, choose, ask, go } = useHere()
  const { canFill } = useFill()
  const confirm = useConfirm()
  const add = useAdd()
  const [query, setQuery] = useState(left?.query ?? '')
  const [rows, setRows] = useState(ROWS)
  const search = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const { folder, type } = filter
  const isFavourite = isWide && filter.isFavourite

  useLayoutEffect(() => {
    // on a phone that would put a keyboard over half of the list
    if (!isAlone || !matchMedia('(hover: hover)').matches) return
    search.current!.focus()
    search.current!.select()
  }, [isAlone])
  useLayoutEffect(() => {
    body.current!.scrollTop = 0
    setRows(ROWS)
    leave?.({ query, folder, type })
  }, [query, filter])

  const { cards, identities, rule, closed, chips: hasChips, blocked } = settings
  const all = useMemo(() => items.filter(({ deleted }) => !deleted), [items])
  const words = plain(query).trim().split(/\s+/)
  const isFiltered = folder !== undefined || type !== undefined || isFavourite
  const found = all.filter(({ entry, text }) =>
    (folder === undefined || (entry.folder ?? '') === folder) && (type === undefined || entry.type === type) && (!isFavourite || entry.favourite) &&
    words.every((word) => text.includes(word)))

  const fitting = useMemo(() => {
    const isWanted = ({ entry }: Item) => canFill(entry) && (entry.type === 'card' ? cards : entry.type === 'identity' ? identities : true)
    return page ? suggested(all, page, rule).filter(isWanted) : []
  }, [all, page, settings])
  const suggestions = fitting.filter((item) => found.includes(item))
  const favourites = isFavourite ? [] : found.filter((item) => item.entry.favourite && !suggestions.includes(item))
  /** What Enter in the search opens. */
  const chosen = query ? found[0] : undefined
  const open = async ({ id, entry }: Item) => (await confirm(entry)) && go(`item/${id}`)

  /** The arrows move through the rows, and what somebody types always goes to the search. */
  const walk = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (event.isComposing || (event.target as Element).closest('[popover], select')) return
    if (step) {
      event.preventDefault()
      const lines = [...body.current!.querySelectorAll<HTMLElement>('li > .row')].filter((line) => line.checkVisibility())
      const at = lines.findIndex((line) => line.parentElement!.contains(document.activeElement))
      const next = at < 0 && chosen && step > 0 ? 1 : at + step
      ;(next < 0 ? search.current : lines[next])?.focus()
    } else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) search.current!.focus()
  }

  // what somebody looks for shows in any case
  const section = (key: string, name: string, inside: Item[]) => inside.length > 0 && (
    <details
      class="group"
      open={!!query || !closed.includes(key)}
      onToggle={({ currentTarget: { open } }) => {
        if (!query && open === closed.includes(key)) void choose({ closed: open ? closed.filter((other) => other !== key) : [...closed, key] })
      }}
    >
      <summary><h2>{name}</h2><span>{inside.length}</span><ChevronDown aria-hidden /></summary>
      <Rows items={inside.slice(0, rows)} chosen={chosen} open={open} />
    </details>
  )

  return (
    <section class="screen" inert={isAway} onKeyDown={walk}>
      <header>
        <Title text="Vault" />
        <Menu label="Add" kind="main" face={<><Plus aria-hidden />Add</>}>
          {Object.entries(TYPES).map(([type, { name, icon }]) => <Choice key={type} icon={icon} act={() => void add(type)}>{name}</Choice>)}
          <hr />
          <Choice icon={FolderClosed} act={() => void ask((close) => <FolderName close={close} />)}>Folder</Choice>
        </Menu>
        <Corner />
      </header>
      <div class="find">
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            if (chosen) void open(chosen)
          }}
        >
          <div class="box">
            <Search aria-hidden />
            <input
              type="search"
              ref={search}
              aria-label="Search"
              aria-describedby="chosen"
              placeholder="Search"
              autocomplete="off"
              value={query}
              onInput={({ currentTarget }) => setQuery(currentTarget.value)}
            />
            {query && (
              <Press
                icon={X}
                label="Clear"
                onClick={() => {
                  setQuery('')
                  search.current!.focus()
                }}
              />
            )}
          </div>
          {/* the row that is lit, for those who only hear it */}
          <span id="chosen" class="unseen" aria-live="polite">{chosen ? `${chosen.name} ${chosen.detail}` : query && 'Nothing found'}</span>
        </form>
        {!isWide && <Press icon={SlidersHorizontal} label="Filters" aria-expanded={hasChips} class={!hasChips && isFiltered ? 'icon dot' : 'icon'} onClick={() => void choose({ chips: !hasChips })} />}
        {!isWide && hasChips && (
          <div class="chips">
            <Chip name="Folder" icon={<FolderClosed aria-hidden />} value={folder === '' ? 'No folder' : folder} clear={() => setFilter({ type })}>
              {folders.map((name) => (
                <Choice key={name} icon={FolderClosed} act={() => setFilter({ type, folder: name })}>
                  <span style={{ paddingLeft: `${name.split('/').length - 1}em` }}>{name.split('/').at(-1)}</span>
                </Choice>
              ))}
              <Choice icon={FolderClosed} act={() => setFilter({ type, folder: '' })}>No folder</Choice>
            </Chip>
            <Chip name="Type" icon={<Lines aria-hidden />} value={type && typeOf(type).name} clear={() => setFilter({ folder })}>
              {[...new Set([...Object.keys(TYPES), ...all.map(({ entry }) => entry.type)])].map((type) => (
                <Choice key={type} icon={typeOf(type).icon} act={() => setFilter({ folder, type })}>{typeOf(type).name}</Choice>
              ))}
            </Chip>
          </div>
        )}
      </div>
      <div
        class="body list"
        ref={body}
        onScroll={({ currentTarget: { scrollTop, scrollHeight, clientHeight } }) => {
          if (rows < found.length && scrollHeight - scrollTop < 3 * clientHeight) setRows(rows + ROWS)
        }}
      >
        <Line />
        {query ? section('all', 'Search results', found) : (
          <>
            {page && !isBlocked(blocked, page.href) && all.length > 0 && (
              <div class="group">
                <div class="heading"><h2>Autofill suggestions</h2><span>{suggestions.length}</span></div>
                {[['login', ''], ['card', 'Cards'], ['identity', 'Identities']].map(([type, name]) => {
                  const inside = suggestions.filter(({ entry }) => entry.type === type)
                  return inside.length > 0 && (
                    <>
                      {name && inside.length < suggestions.length && <h3>{name}</h3>}
                      <Rows items={inside} fills open={open} />
                    </>
                  )
                })}
              </div>
            )}
            {section('favourites', 'Favorites', favourites)}
            {section('all', isFiltered ? 'Items' : 'All items', found)}
          </>
        )}
        {!all.length && (
          <div class="stack none">
            <p>Your vault is empty</p>
            <button type="button" onClick={() => void add('login')}>New login</button>
            <button type="button" class="quiet" onClick={() => go('import')}>Import</button>
          </div>
        )}
        {all.length > 0 && !found.length && <p class="none">Nothing found</p>}
      </div>
    </section>
  )
}

/** Shows what is chosen, and then a press takes it back. */
const Chip = ({ name, icon, value, clear, children }: { name: string, icon: ComponentChildren, value?: string, clear: () => void, children: ComponentChildren }) => (
  <div>
    {value === undefined ?
      <Menu label={name} kind="chip" face={<>{icon}<span>{name}</span><ChevronDown aria-hidden /></>}>{children}</Menu> :
      <Menu label={`${name}: ${value}`} kind="chip" face={<>{icon}<span>{value}</span><X aria-hidden /></>} clear={clear}>{children}</Menu>}
  </div>
)

/** Where `fills` a press fills in, and elsewhere it opens. */
const Rows = ({ items, chosen, fills = false, open }: { items: Item[], chosen?: Item, fills?: boolean, open: (item: Item) => void }) => {
  const { host: { vault } } = useHere()
  const { fill } = useFill()
  return (
    <ul class="rows">
      {items.map((item) => {
        const website = websiteOf(item.entry)
        return (
          <li key={item.id} class={item === chosen ? 'chosen' : undefined}>
            <button type="button" class="row" title={fills ? 'Autofill' : undefined} onClick={() => void (fills ? fill(item) : open(item))}>
              <Face item={item} />
              <span><b>{item.name}</b>{item.detail && <small>{item.detail}</small>}</span>
            </button>
            {fills && <button type="button" class="quiet fills" tabIndex={-1} aria-hidden onClick={() => void fill(item)}>Fill</button>}
            {!fills && website && (
              <a class="icon" href={website} target="_blank" rel="noreferrer" title="Open website" aria-label={`Open website, ${item.name}`} onClick={() => void vault.use(item.id)}>
                <ExternalLink aria-hidden />
              </a>
            )}
            <Copies item={item} />
            <More item={item} fills={fills} open={open} />
          </li>
        )
      })}
    </ul>
  )
}

const Copies = ({ item: { entry, name } }: { item: Item }) => {
  const copy = useCopyOf()
  const [first, ...others] = copiesOf(entry)
  if (!first) return null
  if (!others.length) return <Press icon={Copy} label={`Copy ${first.what.toLowerCase()}`} of={name} onClick={() => void copy(entry, first)} />
  return (
    <Menu label={`Copy, ${name}`} face={<Copy aria-hidden />}>
      {[first, ...others].map((value) => <Choice key={value.what} act={() => void copy(entry, value)}>Copy {value.what.toLowerCase()}</Choice>)}
    </Menu>
  )
}

const More = ({ item, fills, open }: { item: Item, fills: boolean, open: (item: Item) => void }) => {
  const { host: { vault }, refresh, go } = useHere()
  const { canFill, fill } = useFill()
  const act = useAct()
  const confirm = useConfirm()
  const remove = useDelete()
  const add = useAdd()
  const { id, name, entry } = item
  const favour = () => act(async () => {
    await vault.set(id, { favourite: entry.favourite ? null : true })
    await refresh()
  })
  const clone = async () => {
    if (!(await confirm(entry))) return
    const fields = (await vault.list()).find((one) => one.id === id)!.fields
    // a passkey belongs to one login alone
    const kept = Object.entries(fields).filter(([field]) => !/^(passkey |favourite$)/.test(field))
    await add(entry.type, { ...Object.fromEntries(kept), name: `${name} - Clone` })
  }
  return (
    <Menu label={`More, ${name}`} face={<EllipsisVertical aria-hidden />}>
      {fills ? <Choice act={() => open(item)}>View</Choice> : canFill(entry) && <Choice act={() => void fill(item)}>Autofill</Choice>}
      <Choice act={() => void favour()}>{entry.favourite ? 'Unfavorite' : 'Favorite'}</Choice>
      <Choice act={async () => (await confirm(entry)) && go(`edit/${id}`)}>Edit</Choice>
      <Choice act={() => void clone()}>Clone</Choice>
      <Choice act={async () => (await confirm(entry)) && remove(item)} danger>Delete</Choice>
    </Menu>
  )
}

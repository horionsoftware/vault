import './style.css'

import { FolderClosed, type LucideIcon, RefreshCw, Settings as Wheel, Star, Trash2, Vault as Safe } from 'lucide-preact'
import { type ComponentChild, Fragment, type FunctionComponent } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'

import { equal } from '../vault/items'
import { type Item, nested, suggested } from '../vault/shown'
import { Bitwarden } from './bitwarden'
import { Edit } from './edit'
import { useConfirm, useFill } from './fill'
import { Folders } from './folders'
import { GeneratorTab, Made } from './generator'
import { Context, FILE_WORDS, type Filter, look, type Seen, useHere } from './here'
import { type Draft, type Host, SETTINGS } from './host'
import { Past, View } from './item'
import { TYPES } from './kinds'
import { List } from './list'
import { Front, Logo } from './parts'
import { back, move, usePlace } from './place'
import { About, Appearance, Autofill, Export, Import, Kept, MainPassword, Notifications, Ready, Security, Settings, Trash } from './settings'
import { Agree, Create, Damaged, Open, Start, Unlock } from './start'
import { Account, Other, Sync, useSync } from './sync'

/** The first screen of each tab. */
const TABS = [['', 'Vault', Safe], ['generator', 'Generator', RefreshCw], ['settings', 'Settings', Wheel]] as const
const PLACES: Record<string, FunctionComponent> = {
  generator: GeneratorTab,
  made: Made,
  settings: Settings,
  'settings/security': Security,
  'settings/autofill': Autofill,
  'settings/notifications': Notifications,
  'settings/vault': Kept,
  'settings/appearance': Appearance,
  'settings/about': About,
  password: MainPassword,
  folders: Folders,
  trash: Trash,
  account: Account,
  sync: Sync,
  other: Other,
  import: Import,
  export: Export,
  bitwarden: Bitwarden,
  ready: Ready,
}
/** A popup closes when the browser asks for a file, or shows a window of its own. */
const IN_TAB = ['create', 'open', 'passkey', 'sync', 'other', 'import', 'export', 'bitwarden', 'ready']

/** Goes on with what somebody chose in the web page, after the main password where the item wants it. The popup is closed once something is filled. */
const Begin = ({ item, fills }: { item?: Item, fills: boolean }) => {
  const { go } = useHere()
  const { fill } = useFill()
  const confirm = useConfirm()
  const begin = async () => {
    if (item && fills && (await fill(item))) return
    if (item && !fills && (await confirm(item.entry))) go(`item/${item.id}`, true)
    else back()
  }
  useEffect(() => void begin(), [])
  return null
}

/** Under the first tab of a wide window: what the list there shows. */
const Filters = ({ isInList, isInTrash }: { isInList: boolean, isInTrash: boolean }) => {
  const { folders, filter, setFilter, go } = useHere()
  const line = (label: string, Icon: LucideIcon, to: Filter, depth = 0) => (
    <li key={Object.entries(to).join()}>
      <button
        type="button"
        style={{ paddingLeft: `${depth + .75}rem` }}
        aria-current={isInList && Object.entries(to).every(([of, value]) => filter[of as keyof Filter] === value) ? 'true' : undefined}
        onClick={() => {
          setFilter(to)
          go('')
        }}
      >
        <Icon aria-hidden /><span>{label}</span>
      </button>
    </li>
  )
  return (
    <ul>
      {line('Favorites', Star, { isFavourite: true })}
      {Object.entries(TYPES).map(([type, { name, icon }]) => line(name, icon, { type }))}
      {nested(folders).map(({ name, label, depth }) => line(label, FolderClosed, { folder: name }, depth))}
      {folders.length > 0 && line('No folder', FolderClosed, { folder: '' })}
      <li><button type="button" aria-current={isInTrash ? 'page' : undefined} onClick={() => go('trash')}><Trash2 aria-hidden />Trash</button></li>
    </ul>
  )
}

/** All screens, the same in the popup, the extension's tab and the website. `host` has what differs. */
export const App = ({ host }: { host: Host }) => {
  const place = usePlace()
  const [seen, setSeen] = useState<Seen>()
  const [settings, setSettings] = useState(SETTINGS)
  const [isStuck, setStuck] = useState(false)
  const [agreed, setAgreed] = useState(!host.steps)
  const [draft, setDraft] = useState<Draft>([])
  const [said, setSaid] = useState<{ text: string }>()
  const [dialog, setDialog] = useState<{ show: (close: () => void) => ComponentChild, close: () => void }>()
  const looks = useRef({ begun: 0, shown: 0, wasOpen: false })
  const [isWide, setWide] = useState(false)
  const [filter, setFilter] = useState<Filter>({ folder: host.left?.folder, type: host.left?.type })

  const refresh = async () => {
    const mine = (looks.current.begun += 1)
    const [next, chosen] = await Promise.all([look(host.vault, () => setStuck(true)), host.settings.read()])
    // the edits that are not finished are locked with the vault
    const begun = (next.status.open && !looks.current.wasOpen && (await host.draft.read())) || []
    // a slow answer never takes the place of a newer one
    if (mine < looks.current.shown) return
    looks.current.shown = mine
    if (next.status.open && !looks.current.wasOpen) {
      looks.current.wasOpen = true
      setDraft(begun)
    }
    // or the next vault on this device would show them
    if (!next.status.vault) {
      setDraft([])
      void host.draft.write()
      setFilter({})
      host.leave?.({ query: undefined, folder: undefined, type: undefined })
    }
    // what is the same as before stays the same object, and nothing is drawn for it
    setSettings((before) => (equal(before, chosen) ? before : chosen))
    setSeen((before) => (equal(before, next) ? before : next))
  }
  const go = (to: string, replace = false) => {
    if (host.openTab && IN_TAB.includes(to.split('/')[0]!)) void host.openTab(`#${to}`)
    else move(to, replace)
  }
  const keep = async (id: string, edit?: Draft[number]) => {
    // another window may have left one there meanwhile
    const others = ((await host.draft.read()) ?? []).filter((one) => one.id !== id)
    const next = edit ? [...others, edit] : others
    setDraft(next)
    await host.draft.write(next)
  }
  const choose = async (change: Partial<typeof settings>) => {
    setSettings((settings) => ({ ...settings, ...change }))
    await host.settings.write(change)
  }
  const ask = (show: (close: () => void) => ComponentChild) =>
    new Promise<void>((done) => {
      const close = () => {
        // the browser tells late that a dialog is closed, and there can be another one by then
        setDialog((now) => (now === own ? undefined : now))
        done()
      }
      const own = { show, close }
      setDialog(own)
    })

  useEffect(() => {
    void refresh()
    return host.listen(() => void refresh())
  }, [])
  useEffect(() => {
    const wide = matchMedia('(min-width: 60rem)')
    const turn = () => setWide(wide.matches && !host.openTab)
    turn()
    wide.addEventListener('change', turn)
    return () => wide.removeEventListener('change', turn)
  }, [])
  useEffect(() => void (document.documentElement.dataset.theme = settings.theme ?? ''), [settings.theme])
  // what somebody began in a web page is not begun again, and an item that wants the main password wants it again
  useEffect(() => host.leave?.({ place: /^(fill|back)/.test(place) ? '' : place.replace(/^item/, 'view') }), [place])
  // each goes after its own time, and takes no newer one along
  useEffect(() => void (said && setTimeout(() => setSaid((now) => (now === said ? undefined : now)), 5000)), [said])
  const { status, items = [], folders = [], why } = seen ?? {}
  const isOpen = !!status?.open
  // the folder that the list was filtered by has another name now, or is gone
  useEffect(() => {
    if (isOpen && filter.folder && !folders.includes(filter.folder)) setFilter({ ...filter, folder: undefined })
  }, [folders])
  // somebody only wanted to unlock it, and goes on in the web page
  useEffect(() => void (isOpen && place === 'back' && close()), [isOpen, place])
  // a question from before has no place over the locked screen
  useEffect(() => void (status?.vault && !isOpen && dialog?.close()), [isOpen])
  const say = (text: string) => setSaid({ text })
  const syncs = useSync(host.vault, isOpen, !!(status?.shared || status?.last), refresh, say)
  const shape = host.popOut ? 'app popup' : host.openTab ? 'app popup window' : 'app'
  if (!status) return isStuck ? <div class={shape}><Front><p>Vault cannot use this browser's storage</p></Front></div> : null

  const name = place.split('/')[0]!
  const id = place.slice(name.length + 1)
  const { page } = host
  const item = items.find((item) => item.id === id) ??
    // the keyboard asks for a type of item, and gets what was used last
    (name === 'fill' && page ? suggested(items, page, settings.rule).find(({ entry }) => entry.type === id) : undefined)
  const Place = PLACES[place]
  const front =
    why === 'newer' ? <Front><p>{FILE_WORDS.newer}</p></Front>
    : why === 'damaged' ? <Damaged />
    : !status.vault ? (!agreed ? <Agree agree={() => setAgreed(true)} /> : name === 'create' ? <main><Create /></main> : name === 'open' ? <main><Open /></main> : <Start />)
    : !isOpen && <Unlock />
  const inner =
    name === 'fill' || name === 'view' ? <Begin key={place} item={item} fills={name === 'fill'} />
    : name === 'item' && item ? <View key={id} item={item} />
    : name === 'past' && item ? <Past key={id} item={item} />
    : name === 'edit' && ((item && !item.deleted) || draft.some((one) => one.id === id)) ? <Edit key={id} id={id} item={item} />
    : Place && <Place />
  const tab = place.startsWith('settings') || ['password', 'folders', 'trash', 'import', 'export', 'bitwarden', 'sync', 'other'].includes(name) ? 'settings' : ['generator', 'made'].includes(name) ? 'generator' : ''
  const isBeside = isWide && tab === '' && name !== 'account' && name !== 'ready'
  const isFiltered = Object.values(filter).some((value) => value !== undefined)
  return (
    <Context.Provider value={{ host, status, items, folders, filter, setFilter, isWide, settings, choose, syncs, refresh, go, draft, keep, say, ask }}>
      {/* some browsers send what stands in a field to a website that checks the spelling */}
      <div class={shape} spellcheck={false} data-inner={!front && !TABS.some(([to]) => to === (inner ? place : '')) || undefined}>
        {front || (
          <>
            <main class={isBeside ? 'both' : undefined}>
              <List isAlone={!inner} isAway={!!inner && !isBeside} />
              {inner}
            </main>
            <nav aria-label="Vault">
              <p><Logo />Vault</p>
              {TABS.map(([to, label, Icon]) => (
                <Fragment key={to}>
                  <button
                    type="button"
                    aria-current={tab === to && !(isWide && (to ? place === 'trash' : isFiltered)) ? 'page' : undefined}
                    onClick={() => {
                      if (isWide && !to) setFilter({})
                      go(to)
                    }}
                  >
                    <Icon aria-hidden />{label}
                  </button>
                  {isWide && !to && <Filters isInList={isBeside} isInTrash={place === 'trash'} />}
                </Fragment>
              ))}
            </nav>
          </>
        )}
        {/* the next one can come before the browser has said that this one is closed, and needs an element of its own */}
        <Fragment key={dialog}>{dialog?.show(dialog.close)}</Fragment>
        <p class="toast" role="status">{said?.text}</p>
      </div>
    </Context.Provider>
  )
}

import './style.css'

import { RefreshCw, Settings as Wheel, Vault as Safe } from 'lucide-preact'
import type { ComponentChild, FunctionComponent } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'

import { type Item, suggested } from '../vault/shown'
import { Edit } from './edit'
import { useConfirm, useFill } from './fill'
import { Folders } from './folders'
import { GeneratorTab, Made } from './generator'
import { Context, FILE_WORDS, look, type Seen, useHere } from './here'
import { type Draft, type Host, SETTINGS } from './host'
import { Past, View } from './item'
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
  ready: Ready,
}
/** A popup closes when the browser asks for a file, or shows a window of its own. */
const IN_TAB = ['create', 'open', 'passkey', 'sync', 'other', 'import', 'export', 'ready']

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
    }
    setSettings(chosen)
    setSeen(next)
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
        setDialog(undefined)
        done()
      }
      setDialog({ show, close })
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
  useEffect(() => {
    const timer = said && setTimeout(setSaid, 5000)
    return () => clearTimeout(timer)
  }, [said])
  const { status, items = [], folders = [], why } = seen ?? {}
  const isOpen = !!status?.open
  // somebody only wanted to unlock it, and goes on in the web page
  useEffect(() => void (isOpen && place === 'back' && close()), [isOpen, place])
  const syncs = useSync(host.vault, isOpen && status.shared, refresh)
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
    : !status.vault ? (!agreed ? <Agree agree={() => setAgreed(true)} /> : name === 'create' ? <Create /> : name === 'open' ? <Open /> : <Start />)
    : !isOpen && <Unlock />
  const inner =
    name === 'fill' || name === 'view' ? <Begin key={place} item={item} fills={name === 'fill'} />
    : name === 'item' && item ? <View key={id} item={item} />
    : name === 'past' && item ? <Past key={id} item={item} />
    : name === 'edit' && ((item && !item.deleted) || draft.some((one) => one.id === id)) ? <Edit key={id} id={id} item={item} />
    : Place && <Place />
  const tab = place.startsWith('settings') || ['password', 'folders', 'trash', 'import', 'export', 'sync', 'other'].includes(name) ? 'settings' : ['generator', 'made'].includes(name) ? 'generator' : ''
  const isBeside = isWide && tab === '' && name !== 'account' && name !== 'ready'
  return (
    <Context.Provider value={{ host, status, items, folders, settings, choose, syncs, refresh, go, draft, keep, say: (text) => setSaid({ text }), ask }}>
      {/* some browsers send what stands in a field to a website that checks the spelling */}
      <div class={shape} spellcheck={false} data-inner={!front && !TABS.some(([to]) => to === (inner ? place : '')) || undefined}>
        {front || (
          <>
            <main class={isBeside ? 'both' : undefined}>
              <List isAway={!!inner && !isBeside} />
              {inner}
            </main>
            <nav aria-label="Vault">
              <p><Logo />Vault</p>
              {TABS.map(([to, label, Icon]) => (
                <button key={to} type="button" aria-current={tab === to ? 'page' : undefined} onClick={() => go(to)}><Icon aria-hidden />{label}</button>
              ))}
            </nav>
          </>
        )}
        {dialog?.show(dialog.close)}
        <p class="toast" role="status">{said?.text}</p>
      </div>
    </Context.Provider>
  )
}

import '../screens/style.css'
import './inside.css'

import { ExternalLink, KeyRound, LockKeyholeOpen, type LucideIcon, Pencil, Plus, RefreshCw, X } from 'lucide-preact'
import { type ComponentChildren, render } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { typeOf, TYPES } from '../screens/kinds'
import { Clock, Coloured, Logo, Pick, Press } from '../screens/parts'
import type { Inside } from './background'
import { far } from './bridge'
import { iconOf } from './icons'
import type { Menu, Row } from './menu'
import type { Card } from './offer'

// A page of the extension that web pages show in a frame: the menu under a field, or the card that offers to save. The background knows the token of each
// frame that it wanted there. Any other one gets nothing, such as when a page frames this by itself
const token = location.hash.slice(1)
const ask = far<Inside>({ token })
type Shown = { theme?: string, icons: boolean, menu?: Menu, card?: Card }

/** Whether the browser is sure that a person sees this. Under something of the page, or see-through, a press could be meant for something else. */
let isSeen = import.meta.env.MODE === 'firefox'
/** It says so only after a moment, and somebody can be quicker with the keyboard. */
const isClear = async () => {
  for (let looks = 0; !isSeen && looks < 10; looks += 1) await new Promise((done) => setTimeout(done, 30))
  return isSeen
}

const Face = ({ row: { type, website }, icons }: { row: Pick<Row, 'type' | 'website'>, icons: boolean }) => {
  const { icon: Icon } = typeOf(type)
  return icons && iconOf && website ? <img src={iconOf(website)} alt="" /> : <Icon aria-hidden />
}
const Words = ({ name, detail }: { name: string, detail?: ComponentChildren }) => <span><b>{name}</b>{detail && <small>{detail}</small>}</span>

/** What a row says and does, and what stands at its end. */
type Choice = { key: string, face: ComponentChildren, name: string, detail?: ComponentChildren, act: () => unknown, end?: { icon: LucideIcon, label: string, of?: string, act: () => unknown } }

const List = ({ menu: { isShut, rows, made, makes }, icons, again }: { menu: Menu, icons: boolean, again: () => void }) => {
  const [past, setPast] = useState(0)
  useEffect(() => {
    setPast(0)
    if (!rows.some(({ code }) => code)) return
    const timer = setInterval(() => setPast((past) => past + 1), 1000)
    return () => clearInterval(timer)
  }, [rows])
  useEffect(() => {
    if (rows.some(({ code }) => code && code.left <= past)) again()
  }, [past])

  const all: Choice[] = [
    ...(isShut ? [{ key: 'unlock', face: <LockKeyholeOpen aria-hidden />, name: 'Unlock Vault', act: ask.unlock }] : []),
    ...(made ? [{
      key: 'made',
      face: <KeyRound aria-hidden />,
      name: 'Fill generated password',
      detail: <span class="code"><Coloured text={made} /></span>,
      act: () => ask.take(made),
      end: { icon: RefreshCw, label: 'Another one', act: again },
    }] : []),
    ...rows.map(({ id, code, ...row }) => ({
      key: id,
      face: code ? <Clock left={Math.max(0, code.left - past)} /> : <Face row={row} icons={icons} />,
      name: row.name,
      detail: code ? <span class="code">{code.code.replace(/^(\d{3})(\d{3})$/, '$1 $2')}</span> : row.detail,
      // else it is filled by a press in the popup
      act: async () => ((await isClear()) ? ask.pick(id) : ask.view(id)),
      end: { icon: ExternalLink, label: 'View', of: row.name, act: () => ask.view(id) },
    })),
    ...(makes ? [{ key: 'new', face: <Plus aria-hidden />, name: `New ${TYPES[makes]!.name.toLowerCase()}`, act: ask.add }] : []),
  ]

  /** Where the arrows are: at a row, or at what stands at its end. */
  const [at, setAt] = useState({ row: -1, isEnd: false })
  const lit = all[at.row]
  useLayoutEffect(() => {
    // from our script in the page, where the field keeps the keyboard. No page knows the token
    const hear = ({ data }: MessageEvent) => {
      if (data?.token !== token) return
      if (data.key === 'Enter') return void (at.isEnd ? lit?.end : lit)?.act()
      const by = { ArrowDown: 1, ArrowUp: -1 }[data.key as string]
      setAt(by ? { row: (at.row + by + all.length) % all.length, isEnd: false } : { row: at.row, isEnd: data.key === 'ArrowRight' && !!lit?.end })
    }
    addEventListener('message', hear)
    return () => removeEventListener('message', hear)
  })
  useEffect(() => document.querySelector('[data-at]')?.scrollIntoView({ block: 'nearest' }), [at])

  return (
    // the field keeps the keyboard
    <div onMouseDown={(event) => event.preventDefault()}>
      {!isShut && !made && !rows.length && <p class="nothing">No items to show</p>}
      <ul class="rows">
        {all.map(({ key, face, name, detail, act, end }, row) => (
          <li key={key} data-at={row === at.row ? (at.isEnd ? 'end' : 'row') : undefined}>
            <button type="button" class="row" onClick={() => void act()}><span class="kind">{face}</span><Words name={name} detail={detail} /></button>
            {end && <Press icon={end.icon} label={end.label} of={end.of} onClick={() => void end.act()} />}
          </li>
        ))}
      </ul>
      <p class="unseen" role="status">{at.isEnd ? lit?.end?.label : lit?.name}</p>
    </div>
  )
}

const Offer = ({ card, icons }: { card: Card, icons: boolean }) => {
  const [folder, setFolder] = useState('')
  const [saved, setSaved] = useState<{ id: string, title: string, name: string }>()
  const [said, say] = useState<string>()
  const save = async ({ id, name }: Row, isNew: boolean) => {
    const at = await ask.save({ id: isNew ? undefined : id, folder }).catch(() => undefined)
    if (!at) return say('Not saved')
    setSaved({ id: at, title: isNew ? 'Login saved' : 'Login updated', name })
    setTimeout(() => void ask.end('away'), 5000)
  }
  const title = saved?.title ?? (card.isShut || !card.updates.length ? 'Save login' : 'Update login')
  return (
    <section class="offer" aria-label={title}>
      <header><Logo /><h1>{title}</h1><Press icon={X} label="Close" onClick={() => void (saved ? ask.end('away') : ask.decline())} /></header>
      {saved ? <div class="done"><b>{saved.name}</b><button type="button" class="quiet" onClick={() => void ask.view(saved.id)}>View</button></div>
      : card.isShut ? <div class="done"><button type="button" class="main" onClick={() => void ask.unlock()}>Unlock to save it</button></div>
      : (
        <>
          <ul class="rows">
            {card.login && <li><div class="row"><span class="kind"><Face row={card.login} icons={icons} /></span><Words {...card.login} /></div><Press icon={Pencil} label="Edit" onClick={() => void ask.edit()} /></li>}
            {card.updates.map((row) => (
              <li key={row.id}><div class="row"><span class="kind"><Face row={row} icons={icons} /></span><Words {...row} /></div><button type="button" onClick={() => void save(row, false)}>Update</button></li>
            ))}
          </ul>
          {card.login && (
            <footer>
              <button type="button" class="main" onClick={() => void save(card.login!, true)}>Save</button>
              {card.folders.length > 0 && <Pick label="Folder" value={folder} set={setFolder} from={[['', 'No folder'], ...card.folders.map((name) => [name, name] as const)]} />}
            </footer>
          )}
        </>
      )}
      {said && <p class="refusal" role="alert">{said}</p>}
    </section>
  )
}

/** Tells the page how high this is, each time that changes. */
const Sized = ({ children }: { children: ComponentChildren }) => {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const tell = () => void ask.size(Math.ceil(box.current!.getBoundingClientRect().height))
    // Chrome draws nothing in a frame that is hidden, so the observer would wait for ever
    tell()
    new ResizeObserver(tell).observe(box.current!)
  }, [])
  return <div ref={box} class="inside">{children}</div>
}

const Frame = ({ first }: { first: Shown }) => {
  const [shown, setShown] = useState(first)
  const { menu, card, icons } = shown
  const again = () => void ask.look().then((next) => next && setShown(next))
  // such as when the popup has opened the vault
  useEffect(() => chrome.runtime.onMessage.addListener((message: object) => void ('again' in message && again())), [])
  return <Sized>{menu ? <List menu={menu} icons={icons} again={again} /> : card && <Offer card={card} icons={icons} />}</Sized>
}

const first = await ask.look()
if (first) {
  document.documentElement.dataset.theme = first.theme ?? ''
  render(<Frame first={first} />, document.body)
  // Firefox (159) has nothing like it, and gets a rule of its own from the background
  if (!isSeen) {
    new IntersectionObserver((all) => {
      const isVisible = (all.at(-1) as IntersectionObserverEntry & { isVisible: boolean }).isVisible
      if (isSeen && !isVisible) void ask.end('away')
      isSeen = isVisible
    }, { trackVisibility: true, delay: 100 } as IntersectionObserverInit).observe(document.documentElement)
  }
}

import '../screens/style.css'
import './inside.css'

import { ExternalLink, KeyRound, LockKeyholeOpen, Pencil, Plus, RefreshCw, X } from 'lucide-preact'
import { type ComponentChildren, render } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { typeOf, TYPES } from '../screens/kinds'
import { Coloured, Logo, Pick, Press } from '../screens/parts'
import type { Inside } from './background'
import { far } from './bridge'
import { iconOf } from './icons'
import type { Menu, Row } from './menu'
import type { Card } from './offer'

// A page of the extension that web pages show in a frame: the menu under a field, or the card that offers to save. The background knows the token of each
// frame that it wanted there. Any other one gets nothing, such as when a page frames this by itself
const ask = far<Inside>({ token: location.hash.slice(1) })
type Shown = { theme?: string, icons: boolean, menu?: Menu, card?: Card }

/** Whether the page lets this be seen. Under something of the page, or see-through, a press could be meant for something else. */
let isSeen = import.meta.env.MODE === 'firefox'
/** A press counts only from a person, and once they could see for a moment what is there. */
const sure = (act: () => unknown) => (event: Event) => {
  if (event.isTrusted && isSeen) void act()
}
const end = (to: 'field' | 'away' = 'field') => ask.end(to)

const Face = ({ row: { type, website }, icons }: { row: Row, icons: boolean }) => {
  const { icon: Icon } = typeOf(type)
  return <span class="kind">{icons && iconOf && website ? <img src={iconOf(website)} alt="" /> : <Icon aria-hidden />}</span>
}
const Words = ({ row: { name, detail } }: { row: Row }) => <span><b>{name}</b>{detail && <small>{detail}</small>}</span>

/** How long a code still holds, as a ring that empties. */
const Clock = ({ left }: { left: number }) => (
  <svg viewBox="0 0 24 24" class="clock" role="img" aria-label={`${left} seconds`}>
    <circle cx="12" cy="12" r="10.5" pathLength={30} stroke-dasharray={`${left} 30`} />
    <text x="12" y="12">{left}</text>
  </svg>
)

/** The arrows go through the rows, to the right to what a row has at its end, and Escape goes back to the field. */
const walk = (event: KeyboardEvent) => {
  const rows = [...document.querySelectorAll<HTMLElement>('.row')]
  const row = rows.findIndex((one) => one.parentElement!.contains(document.activeElement))
  const to = {
    ArrowDown: rows[(row + 1) % rows.length],
    ArrowUp: rows.at(row - 1),
    ArrowRight: rows[row]?.nextElementSibling as HTMLElement | null,
    ArrowLeft: rows[row],
  }[event.key]
  if (event.key === 'Escape' || event.key === 'Tab') void end()
  else if (to) to.focus()
  else return
  event.preventDefault()
}

const List = ({ menu, icons, again }: { menu: Menu, icons: boolean, again: () => void }) => {
  const { isShut, rows, made, makes } = menu
  const [past, setPast] = useState(0)
  useEffect(() => {
    if (!rows.some(({ code }) => code)) return
    const timer = setInterval(() => setPast((past) => past + 1), 1000)
    return () => clearInterval(timer)
  }, [menu])
  useEffect(() => {
    if (rows.some(({ code }) => code && code.left <= past)) again()
  }, [past])
  useEffect(() => {
    const take = () => document.querySelector<HTMLElement>('.row')?.focus()
    if (document.hasFocus()) take()
    addEventListener('focus', take)
    return () => removeEventListener('focus', take)
  }, [])
  return (
    <ul class="rows" onKeyDown={walk}>
      {isShut && <li><button type="button" class="row" onClick={sure(() => ask.unlock())}><span class="kind"><LockKeyholeOpen aria-hidden /></span><b>Unlock Vault</b></button></li>}
      {made && (
        <li>
          <button type="button" class="row" onClick={sure(() => ask.take(made))}>
            <span class="kind"><KeyRound aria-hidden /></span>
            <span><b>Fill generated password</b><small class="code"><Coloured text={made} /></small></span>
          </button>
          <Press icon={RefreshCw} label="Another one" onClick={again} />
        </li>
      )}
      {rows.map((row) => (
        <li key={row.id}>
          <button type="button" class="row" onClick={sure(() => ask.pick(row.id))}>
            {row.code ? <Clock left={Math.max(0, row.code.left - past)} /> : <Face row={row} icons={icons} />}
            {row.code ? <span><b>{row.name}</b><small class="code">{row.code.code.replace(/^(\d{3})(\d{3})$/, '$1 $2')}</small></span> : <Words row={row} />}
          </button>
          <Press icon={ExternalLink} label="View" of={row.name} onClick={sure(() => ask.view(row.id))} />
        </li>
      ))}
      {!isShut && !made && !rows.length && <li class="nothing">No items to show</li>}
      {makes && <li><button type="button" class="row" onClick={sure(() => ask.add())}><span class="kind"><Plus aria-hidden /></span><b>New {TYPES[makes]!.name.toLowerCase()}</b></button></li>}
    </ul>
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
    setTimeout(() => void end('away'), 5000)
  }
  const title = saved?.title ?? (card.isShut || !card.updates.length ? 'Save login' : 'Update login')
  return (
    <section class="offer" aria-label={title}>
      <header><Logo /><h1>{title}</h1><Press icon={X} label="Close" onClick={sure(() => (saved ? end('away') : ask.decline()))} /></header>
      {saved ? <div class="done"><b>{saved.name}</b><button type="button" class="quiet" onClick={sure(() => ask.view(saved.id))}>View</button></div>
      : card.isShut ? <div class="done"><button type="button" class="main" onClick={sure(() => ask.unlock())}>Unlock to save it</button></div>
      : (
        <>
          <ul class="rows">
            {card.login && <li><div class="row"><Face row={card.login} icons={icons} /><Words row={card.login} /></div><Press icon={Pencil} label="Edit" onClick={sure(() => ask.edit())} /></li>}
            {card.updates.map((row) => (
              <li key={row.id}><div class="row"><Face row={row} icons={icons} /><Words row={row} /></div><button type="button" onClick={sure(() => save(row, false))}>Update</button></li>
            ))}
          </ul>
          {card.login && (
            <footer>
              <button type="button" class="main" onClick={sure(() => save(card.login!, true))}>Save</button>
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
    const watch = new ResizeObserver(() => void ask.size(Math.ceil(box.current!.getBoundingClientRect().height)))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  return <div ref={box} class="inside">{children}</div>
}

const Frame = ({ first }: { first: Shown }) => {
  const [shown, setShown] = useState(first)
  const { menu, card, icons } = shown
  const again = () => void ask.look().then((next) => next && setShown(next))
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
      if (isSeen && !isVisible) void end('away')
      isSeen = isVisible
    }, { trackVisibility: true, delay: 100 } as IntersectionObserverInit).observe(document.documentElement)
  }
}

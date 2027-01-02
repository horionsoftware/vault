import { ChevronDown, ChevronLeft, CircleUserRound, Eye, EyeOff, type LucideIcon, PictureInPicture2 } from 'lucide-preact'
import type { ComponentChildren, ComponentProps } from 'preact'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'

import type { Bytes } from '../vault/file'
import { useHere, WORDS, wordsFor } from './here'
import { lineOf } from './line'
import { MARK } from './mark'

/** A button that is only a picture. `label` is for those who hear it, and shows under the mouse. */
export const Press = ({ icon: Icon, label, of, ...others }: { icon: LucideIcon, label: string, of?: string } & ComponentProps<'button'>) => (
  <button type="button" class="icon" title={label} aria-label={of ? `${label}, ${of}` : label} {...others}><Icon aria-hidden /></button>
)

/** The title gets the keyboard when no field took it, so that a screen reader says where the person is and Tab goes on from there. */
export const Title = ({ text }: { text: string }) => {
  const title = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    if (document.activeElement === document.body) title.current!.focus()
  }, [])
  return <h1 ref={title} tabIndex={-1}>{text}</h1>
}

/** Every screen has its bar at one height, with `beside` at its end, and a `foot` that stays while the rest scrolls. */
export const Screen = ({ title, back, beside, foot, children }: {
  title: string
  back?: () => void
  beside?: ComponentChildren
  foot?: ComponentChildren
  children: ComponentChildren
}) => (
  <section class="screen">
    <header>
      {back && <Press icon={ChevronLeft} label="Back" onClick={() => back()} />}
      <Title text={title} />
      {beside}
    </header>
    <div class="body">{children}</div>
    {foot && <footer>{foot}</footer>}
  </section>
)

/** The end of the bar on the first screen of each tab. */
export const Corner = () => {
  const { host: { popOut, erases }, status, go } = useHere()
  const { text, button } = lineOf(status, false, erases)
  return (
    <>
      {popOut && <Press icon={PictureInPicture2} label="Open in a window" onClick={() => void popOut()} />}
      <Press icon={CircleUserRound} label="Account" of={text} class={button ? 'icon dot' : 'icon'} onClick={() => go('account')} />
    </>
  )
}

export const Logo = () => (
  <svg viewBox="0 0 512 512" aria-hidden="true" class="logo">{MARK.map(([d, fill]) => <path key={d} d={d} fill={fill} fill-rule="evenodd" />)}</svg>
)

/** The screens before the vault is open. */
export const Front = ({ title = 'Vault', children }: { title?: string, children: ComponentChildren }) => (
  <main class="front">
    <Logo />
    <Title text={title} />
    {children}
  </main>
)

/**
 * A list of things to do, under the button that opens it. What is in it is made only then, since every row of the list has two. Once something is chosen
 * from a filter, a press on its button is `clear`.
 */
export const Menu = ({ label, face, kind = 'icon', clear, children }: { label: string, face: ComponentChildren, kind?: string, clear?: () => void, children: ComponentChildren }) => {
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const [isOpen, setOpen] = useState(false)
  const all = () => [...list.current!.querySelectorAll('button')]
  // the button opens the menu again by then, and this very press would do so
  const take = (event: Event) => {
    event.preventDefault()
    clear!()
  }
  const walk = (event: KeyboardEvent) => {
    const to = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[event.key]
    // the keyboard goes on from the button, and no menu stays open behind it
    if (event.key === 'Tab') list.current!.hidePopover()
    if (!to) return
    event.preventDefault()
    event.stopPropagation()
    const at = all().indexOf(document.activeElement as HTMLButtonElement) + to
    all().at(at === Infinity ? -1 : at === -Infinity ? 0 : at % all().length)!.focus()
  }
  return (
    <>
      <button
        type="button"
        class={kind}
        title={kind === 'icon' ? label : undefined}
        aria-label={label}
        {...(clear ? { 'aria-pressed': true, onClick: take } : { 'aria-haspopup': 'menu', 'aria-expanded': isOpen, popovertarget: id })}
      >
        {face}
      </button>
      <div
        id={id}
        ref={list}
        role="menu"
        aria-label={label}
        popover="auto"
        onKeyDown={walk}
        onBeforeToggle={({ newState }) => newState === 'open' && setOpen(true)}
        // not before: what does not show yet takes no keyboard, and only from what is still there the browser gives it back to the button
        onToggle={({ newState }) => (newState === 'open' ? all()[0]?.focus() : setOpen(false))}
        // before the entry acts, so that a dialog gives it back to the button, too
        onClickCapture={() => list.current!.hidePopover()}
      >
        {isOpen && children}
      </div>
    </>
  )
}
export const Choice = ({ icon: Icon, act, danger = false, children }: { icon?: LucideIcon, act: () => void, danger?: boolean, children: ComponentChildren }) => (
  <button type="button" role="menuitem" class={danger ? 'danger' : undefined} onClick={act}>{Icon && <Icon aria-hidden />}{children}</button>
)

/** The keyboard goes there as soon as it shows. Not later, in a plain effect, when somebody may already type into another field. */
export const useKeyboard = <T extends HTMLElement>(wanted = true) => {
  const field = useRef<T>(null)
  useLayoutEffect(() => {
    if (wanted) field.current?.focus()
  }, [])
  return field
}

/**
 * One piece of work at a time. It answers what went wrong, or throws, and `said` has the words for it. `run` answers them, too, and begins at once:
 * a browser grants a permission only right after a press.
 */
export const useWork = (words = WORDS) => {
  const [busy, setBusy] = useState(false)
  const [said, say] = useState<string>()
  const run = async (work: () => Promise<string | void>) => {
    if (busy) return
    setBusy(true)
    say(undefined)
    const wrong = await work().catch((error) => wordsFor(error, words) ?? 'Not saved')
    say(wrong || undefined)
    setBusy(false)
    return wrong
  }
  return { busy, said, say, run }
}

/** The same, and what went wrong shows for a moment over the screen. */
export const useAct = () => {
  const { say } = useHere()
  const { run } = useWork()
  return async (work: () => Promise<string | void>) => {
    const wrong = await run(work)
    if (wrong) say(wrong)
  }
}

/** Copies, and says so. */
export const useCopy = () => {
  const { host: { copied }, say } = useHere()
  return (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(() => {
      copied?.(text)
      say(`${what} copied`)
    }, () => say('Not copied'))
}

/** Keeps its place while it is empty, so that nothing moves when it speaks. */
export const Refusal = ({ children }: { children?: string }) => <p class="refusal" role="alert">{children}</p>

export const Form = ({ button, atOnce = false, words, work, send, children }: {
  button: string
  /** Begins inside of the press: only there a browser asks the person whether it may. */
  atOnce?: boolean
  words?: typeof WORDS
  /** Its own, unless something beside the form speaks in the same place. */
  work?: ReturnType<typeof useWork>
  send: () => Promise<string | void>
  children: ComponentChildren
}) => {
  const own = useWork(words)
  const { busy, said, say, run } = work ?? own
  const forget = () => say(undefined)
  return (
    <form
      autocomplete="off"
      onInput={forget}
      onClick={forget}
      onSubmit={async (event) => {
        event.preventDefault()
        const form = event.currentTarget
        const wrong = await run(async () => {
          // on the website the password step holds up the page, and the button has to look pressed before that
          if (!atOnce) await new Promise((done) => setTimeout(done, 20))
          return send()
        })
        // what was wrong is typed over. Not after a later word, when somebody already types
        if (wrong) form.querySelector<HTMLInputElement>('input, textarea')?.select()
      }}
    >
      {children}
      <button class="main" aria-disabled={busy}>{button}</button>
      <Refusal>{said}</Refusal>
    </form>
  )
}

type Labelled = { label: string, beside?: ComponentChildren, wrong?: string, value: string, set: (value: string) => void, keyboard?: boolean }

/** Its name, and a box around the field and the buttons that belong to it. */
const Box = ({ id, label, beside, wrong, children }: Pick<Labelled, 'label' | 'beside' | 'wrong'> & { id: string, children: ComponentChildren }) => (
  <div>
    <label for={id}>{label}</label>
    <div class="box">{children}{beside}</div>
    {wrong && <p id={`${id}-wrong`} class="refusal" role="alert">{wrong}</p>}
  </div>
)

/** Only a main password has the type of one, so that no other password manager wants to keep what stands in the others. */
export const Field = ({ label, beside, wrong, value, set, keyboard = false, type = 'text', ...others }: Labelled & {
  type?: 'text' | 'password' | 'number'
  autocomplete?: 'current-password' | 'new-password'
  inputmode?: 'url' | 'numeric' | 'email' | 'tel'
  autocapitalize?: 'off'
  class?: string
  required?: boolean
  min?: number
  max?: number
  maxLength?: number
}) => {
  const id = useId()
  const field = useKeyboard<HTMLInputElement>(keyboard)
  return (
    <Box id={id} label={label} beside={beside} wrong={wrong}>
      <input
        autocomplete="off"
        {...others}
        type={type as 'text'}
        id={id}
        ref={field}
        // a dialog opens later, and then goes by this
        autofocus={keyboard}
        value={value}
        aria-invalid={!!wrong}
        aria-describedby={wrong && `${id}-wrong`}
        onInput={({ currentTarget }) => set(currentTarget.value)}
      />
    </Box>
  )
}

const Watch = ({ isOpen, turn, of }: { isOpen: boolean, turn: () => void, of: string }) => (
  <Press icon={isOpen ? EyeOff : Eye} label={isOpen ? 'Hide' : 'Show'} of={of} onClick={turn} />
)

/** Hidden until somebody wants to see it. */
export const Secret = ({ beside, type = 'text', ...others }: Parameters<typeof Field>[0]) => {
  const [isOpen, setOpen] = useState(false)
  const watch = <Watch isOpen={isOpen} turn={() => setOpen(!isOpen)} of={others.label} />
  return (
    <Field
      autocapitalize="off"
      {...others}
      type={isOpen ? 'text' : type}
      class={isOpen ? 'code' : type === 'password' ? undefined : 'code masked'}
      beside={<>{watch}{beside}</>}
    />
  )
}

/** For what is longer than a line, as high as its text. */
export const Area = ({ label, beside, wrong, value, set, secret = false }: Labelled & { secret?: boolean }) => {
  const id = useId()
  const [isOpen, setOpen] = useState(!secret)
  return (
    <Box id={id} label={label} wrong={wrong} beside={<>{secret && <Watch isOpen={isOpen} turn={() => setOpen(!isOpen)} of={label} />}{beside}</>}>
      <textarea
        id={id}
        // Firefox 159 goes by this and not by the form when it writes what stands in a field to the disk, to go on with it after a restart
        autocomplete="off"
        class={isOpen ? undefined : 'masked'}
        value={value}
        onInput={({ currentTarget }) => set(currentTarget.value)}
      />
    </Box>
  )
}

export const Pick = ({ label, value, set, from, beside, keyboard = false }: Omit<Labelled, 'wrong'> & { from: (readonly [value: string, name: string])[] }) => {
  const id = useId()
  const field = useKeyboard<HTMLSelectElement>(keyboard)
  return (
    <Box id={id} label={label} beside={beside}>
      {/* a number stands for each: Firefox (159) writes the value of a list to the disk, to go on with it after a restart, such as the name of a folder */}
      <select id={id} ref={field} value={from.findIndex(([one]) => one === value)} onChange={({ currentTarget }) => set(from[Number(currentTarget.value)]![0])}>
        {from.map(([value, name], at) => <option key={value} value={at}>{name}</option>)}
      </select>
      <ChevronDown aria-hidden />
    </Box>
  )
}

export const Check = ({ name, isOn, turn, keyboard = false }: { name: string, isOn: boolean, turn: () => void, keyboard?: boolean }) => (
  <label class="check"><input type="checkbox" ref={useKeyboard<HTMLInputElement>(keyboard)} checked={isOn} onChange={turn} />{name}</label>
)

/** Digits and signs apart from letters, so that nobody takes a 0 for an O. */
export const Coloured = ({ text }: { text: string }) => (
  <>{text.split(/(\d+|[^\p{L}\p{M}\d\s]+)/u).map((part, at) => (at % 2 ? <i class={/\d/.test(part) ? 'digit' : 'sign'}>{part}</i> : part))}</>
)

/** How long a code still holds, as a ring that empties. */
export const Clock = ({ left }: { left: number }) => (
  <svg viewBox="0 0 28 28" class={left < 8 ? 'clock danger' : 'clock'} role="img" aria-label={`${left} seconds`}>
    <circle cx="14" cy="14" r="12" pathLength={30} stroke-dasharray={`${left} 30`} />
    <text x="14" y="14">{left}</text>
  </svg>
)

/** What somebody reads or decides before they go on. It ends with `close`. */
export const Dialog = ({ title, close, children }: { title: string, close: () => void, children: ComponentChildren }) => {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const own = dialog.current!
    own.showModal()
    return () => {
      own.close()
      // what opened it can be gone, and then nothing else has the keyboard
      const find = (what: string) => document.querySelector<HTMLElement>(what)
      if (own.contains(document.activeElement)) (find('.front [autofocus]') ?? find('h1:not([inert] *)'))?.focus()
    }
  }, [])
  return (
    <dialog ref={dialog} aria-labelledby={id} closedby="any" onClose={close}>
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>
  )
}

/**
 * One question before what cannot be taken back. It stays when `act` answers what went wrong, or throws, and one that was closed meanwhile still says it.
 * The keyboard is on the way out.
 */
export const Ask = ({ title, text, button, isReady = true, act, close }: {
  title: string
  text?: string
  button: string
  isReady?: boolean
  act: () => Promise<string | void>
  close: () => void
}) => {
  const { say } = useHere()
  const { busy, said, run } = useWork()
  const isHere = useRef(true)
  useEffect(() => () => void (isHere.current = false), [])
  const go = async () => {
    const wrong = await run(act)
    if (!wrong) close()
    else if (!isHere.current) say(wrong)
  }
  return (
    <Dialog title={title} close={close}>
      {(said ?? text) && <p class={said && 'refusal'} aria-live="polite">{said ?? text}</p>}
      <div class="two">
        <button type="button" class="main" aria-disabled={busy || !isReady} onClick={() => isReady && !busy && void go()}>{button}</button>
        <button type="button" autofocus onClick={close}>{busy ? 'Close' : 'Cancel'}</button>
      </div>
    </Dialog>
  )
}

/** A button that opens a file. */
export const Choose = ({ button, take }: { button: string, take: (file: Bytes) => void }) => (
  <label class="button">
    {button}
    <input
      type="file"
      class="unseen"
      onChange={async ({ currentTarget }) => {
        const file = currentTarget.files?.[0]
        // one that cannot be read is refused as an empty one is
        if (file) take(await file.bytes().catch(() => new Uint8Array()))
        currentTarget.value = '' // the same file can be chosen again
      }}
    />
  </label>
)

export const download = (name: string, content: BlobPart) => {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content]))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

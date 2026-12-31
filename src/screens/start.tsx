import { useEffect, useState } from 'preact/hooks'

import { type Bytes, read } from '../vault/file'
import { sixWords, weakness } from '../vault/maker'
import { FILE_WORDS, type Status, useHere, whyOf, WORDS, wordsFor } from './here'
import { Area, Ask, Choose, Field, Form, Front, Refusal, Screen, Secret, useWork } from './parts'
import { forgetPasskey, unlockWithPasskey } from './passkey'
import { back, placeNow } from './place'

const Privacy = () => <a class="quiet" href="https://vault.fkn.app/privacy/" target="_blank" rel="noreferrer">Privacy</a>

/** Chrome's store wants this said in the extension itself, with a yes to it, before it handles anything. */
export const Agree = ({ agree }: { agree: () => void }) => (
  <Front>
    <p>Vault looks for fields for logins, cards and addresses on the pages you visit, to fill them in and to offer to save the logins that you type. It also offers to save and use passkeys there.</p>
    <p>What you save stays in a locked file on this device, and in your FKN account when you sync.</p>
    <button type="button" class="main" onClick={agree}>Agree</button>
    <Privacy />
  </Front>
)

export const Start = () => {
  const { host: { shortcut }, go } = useHere()
  return (
    <Front>
      <button type="button" class="main" onClick={() => go('create')}>Create a vault</button>
      <button type="button" onClick={() => go('open')}>Open my vault</button>
      {/* nobody presses Agree on the website */}
      {!shortcut && <Privacy />}
    </Front>
  )
}

/** Asks for a new main password. */
export const NewPassword = ({ button, save }: { button: string, save: (password: string) => Promise<unknown> }) => {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [made, setMade] = useState(false)
  const suggest = async () => {
    setPassword(await sixWords())
    setMade(true)
  }
  const field = {
    label: 'Main password',
    beside: <button type="button" class="quiet" onClick={suggest}>Suggest</button>,
    value: password,
    set: setPassword,
  }
  return (
    <Form
      button={button}
      send={async () => {
        const weak = await weakness(password)
        if (weak) return weak === 'short' ? 'At least 12 characters' : 'Too common'
        if (again !== password) return 'Not the same'
        await save(password)
      }}
    >
      {/* the six words have to be read, to be written down */}
      {made ? <Area {...field} set={(words) => setPassword(words.replace(/[\r\n]/g, ''))} /> : <Secret {...field} type="password" autocomplete="new-password" keyboard />}
      <Secret label="Again" type="password" autocomplete="new-password" value={again} set={setAgain} />
      <p>Nobody can reset it.</p>
    </Form>
  )
}

export const Create = () => {
  const { host, refresh, go } = useHere()
  return (
    <Screen title="Create a vault" back={back}>
      <NewPassword
        button="Create"
        save={async (password) => {
          await host.vault.create(password)
          await refresh()
          go(host.steps ? 'ready' : 'sync', true)
        }}
      />
    </Screen>
  )
}

export const Open = () => {
  const { host, refresh, go } = useHere()
  const { vault } = host
  const [from, setFrom] = useState<'FKN' | Bytes>()
  const [password, setPassword] = useState('')
  const { busy, said, run } = useWork(FILE_WORDS)

  const signIn = async () => {
    if (!(await host.signIn())) return
    // a device without a vault takes nothing in by itself, and says `locked` when there is one
    const { state } = await vault.sync()
    if (state !== 'locked') return WORDS[state]
    setFrom('FKN')
  }

  if (!from) return (
    <Screen title="Open my vault" back={back}>
      <div class="stack">
        <button type="button" class="main" aria-disabled={busy} onClick={() => run(signIn)}>Sign in to FKN</button>
        <Choose
          button="Open a backup"
          take={(file) =>
            run(async () => {
              read(file)
              setFrom(file)
            })}
        />
        <Refusal>{said}</Refusal>
      </div>
    </Screen>
  )
  return (
    <Screen title="Open my vault" back={() => setFrom(undefined)}>
      <Form
        button="Open"
        words={from === 'FKN' ? WORDS : FILE_WORDS}
        send={async () => {
          await (from === 'FKN' ? vault.unlockFrom(password) : vault.startFrom(from, password))
          await refresh()
          go(host.steps ? 'ready' : '', true)
        }}
      >
        <Field label="Main password" type="password" autocomplete="current-password" value={password} set={setPassword} keyboard />
      </Form>
    </Screen>
  )
}

const lossOf = ({ shared, unsent, last }: Status) => {
  const state = last?.state ?? 'silent'
  if (!shared || ['empty', 'other', 'damaged'].includes(state)) return 'The vault is only on this device. It will be gone.'
  // the copy at FKN may be gone by now, with the account or for another vault
  if (['signed out', 'shut', 'silent'].includes(state)) return `${WORDS[state]}. This may be the only copy.`
  return unsent ? 'The last changes are only on this device. They will be gone.' : 'The vault stays at FKN.'
}

/** Sends what waits here first, so that it says what is really lost. */
export const Remove = ({ text, close }: { text?: string, close: () => void }) => {
  const { host: { vault }, status, refresh, go, say } = useHere()
  const [isKnown, setKnown] = useState(!status.shared)
  /** What it says once it was pressed. The status is that of a device without a vault by then. */
  const [now, setNow] = useState<string>()
  useEffect(() => {
    if (!isKnown) vault.sync().then(refresh).catch(() => {}).finally(() => setKnown(true))
  }, [])
  const words = now ?? text ?? (isKnown ? lossOf(status) : 'Not synced yet')
  const forget = async () => {
    const from = placeNow()
    setNow(words)
    const isSignedIn = await vault.forget()
    if (status.passkey) forgetPasskey(status.passkey.id)
    if (isSignedIn) {
      setNow('Signing out of FKN')
      // or whoever comes next could put a vault of theirs in the place of the copy at FKN
      await vault.signOut().catch(() => say('Still signed in to FKN'))
    }
    await refresh()
    // that can take a while, and whoever went on meanwhile stays there
    if (placeNow() === from) go('', true)
  }
  return <Ask title="Remove the vault from this device?" text={words} button="Remove" isReady={isKnown} act={forget} close={close} />
}

/** Opens with its last letter. */
const Pin = ({ length, open }: { length: number, open: (pin: string) => Promise<string | void> }) => {
  const [pin, setPin] = useState('')
  const work = useWork()
  const send = async (pin: string) => {
    const wrong = await open(pin)
    if (wrong) setPin('')
    return wrong
  }
  return (
    <Form button="Unlock" work={work} send={() => send(pin)}>
      <Secret
        label="PIN"
        type="password"
        value={pin}
        set={(pin) => {
          setPin(pin)
          if (pin.length === length) void work.run(() => send(pin))
        }}
        keyboard
      />
    </Form>
  )
}

export const Unlock = () => {
  const { host: { vault, openTab, signIn, pin, shortcut }, status, refresh, go, ask, say } = useHere()
  const work = useWork()
  const [password, setPassword] = useState('')
  const [wantsPassword, setWants] = useState(false)
  /** FKN may know a newer main password, and answers only after a sign-in. */
  const [isAway, setAway] = useState(false)

  /** It may be a new one that this device has not heard of. */
  const askFkn = async () => {
    try {
      await vault.unlockFrom(password)
      await refresh()
    } catch (error) {
      const why = whyOf(error)
      setAway(why === 'signed out' || why === 'shut')
      const known = wordsFor(error)
      return why === 'password' ? known : [WORDS.password, known].filter(Boolean).join('. ')
    }
  }
  const unlock = async () => {
    try {
      await vault.unlock(password)
    } catch (error) {
      if (whyOf(error) !== 'password' || !status.shared) return wordsFor(error, FILE_WORDS) ?? 'Try again'
      // it can answer at once, and still speaks after the word below
      setTimeout(async () => work.say(await askFkn()))
      return WORDS.password
    }
    await refresh()
  }
  const connect = async () => {
    if (await signIn()) return askFkn()
  }
  const askPasskey = async () => {
    if (await unlockWithPasskey(vault)) await refresh()
  }
  const askPin = async (text: string) => {
    if (await pin!.open(text)) return refresh()
    if ((await vault.status()).pin) return 'Wrong PIN'
    say('Too many wrong PINs')
    await refresh()
  }

  const byPin = !!status.pin && !wantsPassword
  return (
    <Front title="Your vault is locked">
      {byPin ? <Pin length={status.pin!} open={askPin} /> : (
        <Form button="Unlock" work={work} send={unlock}>
          <Secret label="Main password" type="password" autocomplete="current-password" value={password} set={setPassword} keyboard />
        </Form>
      )}
      {isAway && <button type="button" aria-disabled={work.busy} onClick={() => work.run(connect)}>Sign in to FKN</button>}
      {(status.pin || status.passkey) && <p class="or">or</p>}
      {status.pin && <button type="button" onClick={() => setWants(byPin)}>{byPin ? 'Use the main password' : 'Use the PIN'}</button>}
      {status.passkey && <button type="button" onClick={() => (openTab ? go('passkey') : askPasskey())}>Use a passkey</button>}
      <button type="button" class="quiet" onClick={() => void ask((close) => <Remove close={close} />)}>Remove from this device</button>
      {!shortcut && <Privacy />}
    </Front>
  )
}

/** The disk gave back something else than was written. */
export const Damaged = () => {
  const { ask } = useHere()
  const remove = () => ask((close) => <Remove text="This cannot be undone." close={close} />)
  return (
    <Front>
      <p>This device's copy is damaged</p>
      <button type="button" class="main" onClick={() => void remove()}>Remove from this device</button>
    </Front>
  )
}

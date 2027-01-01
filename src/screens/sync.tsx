import { LockKeyhole, ShieldCheck, Trash2 } from 'lucide-preact'
import { useEffect, useState } from 'preact/hooks'

import { type Item, toItem } from '../vault/shown'
import { number, useHere, whyOf, WORDS } from './here'
import { lineOf } from './line'
import { Ask, Field, Form, Screen, useAct, useWork } from './parts'
import { back, placeNow } from './place'
import { Go } from './settings'
import { Remove } from './start'

/**
 * Syncs when the vault opens and each time the person comes back to this window. Nobody presses for it, and it can take half a minute. A vault that never
 * got to FKN waits for the first press (`isBegun`). From then on it looks there again, since they can have gone to another account meanwhile, and goes by
 * itself only into one that has this very vault.
 */
export const useSync = (vault: { sync: () => Promise<unknown> }, isOpen: boolean, isBegun: boolean, refresh: () => Promise<void>, say: (text: string) => void) => {
  const [syncs, setSyncs] = useState(false)
  const isOn = isOpen && isBegun
  const sync = async () => {
    if (!isOn || document.visibilityState !== 'visible') return
    setSyncs(true)
    // what came from FKN can find no room here
    await vault.sync().catch(() => say('Not saved'))
    await refresh()
    setSyncs(false)
  }
  // not once more right after the first press
  useEffect(() => void sync(), [isOpen])
  useEffect(() => {
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [isOn])
  return syncs
}

const useLine = () => {
  const { host: { vault, signIn, erases }, status, syncs, refresh, go } = useHere()
  const { shared, last } = status
  const { busy, said, run } = useWork()
  const act = (work: () => Promise<unknown>) => () => run(async () => void (await work().finally(refresh)))
  const connect = act(async () => (await signIn()) && vault.sync())
  const press = {
    sync: act(vault.sync),
    'sign in': connect,
    replace: act(() => vault.replace(last!.version, last!.account)),
    first: () => go('sync'),
    other: () => go('other'),
  }
  // a sign-in that did not reach FKN has nothing more to say once a sync did
  const isReached = shared && last && !['signed out', 'shut', 'silent'].includes(last.state)
  const wrong = isReached && said === WORDS.silent ? undefined : said
  // after something went wrong there is always a button to press once more
  const { text, button = wrong && 'Try again', does = 'sync' } = lineOf(status, busy || syncs, erases)
  return { text: wrong ?? text, button, press: press[does], connect, busy }
}

/** Over the list, only while the person has to do something about it. */
export const Line = () => {
  const { host: { erases }, status: { shared } } = useHere()
  const { text, button, press, busy } = useLine()
  if (!button || !(shared || erases)) return null
  return (
    <div class="line">
      <span role="status">{text}</span>
      <button type="button" class="quiet" aria-disabled={busy} onClick={() => void press()}>{button}</button>
    </div>
  )
}

export const Account = () => {
  const { host: { vault }, status: { shared }, refresh, ask, say } = useHere()
  const { text, button, press, busy } = useLine()
  const act = useAct()
  const lock = () => act(async () => {
    await vault.lock()
    await refresh()
  })
  const sync = () => act(async () => {
    const { state } = await vault.sync()
    await refresh()
    if (state === 'done') say('Synced')
  })
  return (
    <Screen title="Account" back={() => back()}>
      <div class="stack">
        <div class="card">
          <div><span class="label">FKN</span><div role="status">{text}</div></div>
          {button ? <button type="button" class="main" aria-disabled={busy} onClick={() => void press()}>{button}</button>
            : shared && <button type="button" aria-disabled={busy} onClick={() => void sync()}>Sync now</button>}
        </div>
        <ul class="lines">
          <Go icon={ShieldCheck} to="settings/security">Account security</Go>
          <li><button type="button" onClick={() => void lock()}><LockKeyhole aria-hidden /><b>Lock now</b></button></li>
          <li><button type="button" class="danger" onClick={() => void ask((close) => <Remove close={close} />)}><Trash2 aria-hidden /><b>Remove from this device</b></button></li>
        </ul>
      </div>
    </Screen>
  )
}

/** FKN's own page for it. */
const RECOVERY = 'https://fkn.app/account/security/encryption'

export const Sync = () => {
  const { shared } = useHere().status
  const { text, button, press, connect, busy } = useLine()
  const [name, act] = button === 'Sync' ? ['Sign in to FKN', connect] : [button, press]
  return (
    <Screen title="Sync" back={() => back()}>
      <div class="stack">
        <p role="status">{text || WORDS.empty}</p>
        {name && <button type="button" class="main" aria-disabled={busy} onClick={() => void act()}>{name}</button>}
        {shared && <a class="button" href={RECOVERY} target="_blank" rel="noreferrer">Save a recovery code for FKN</a>}
        <button type="button" class={name ? undefined : 'main'} onClick={() => back()}>{shared ? 'Done' : 'Not now'}</button>
      </div>
    </Screen>
  )
}

/** The version of another vault that the person knows of: the first one that a sync met, or the one that they saw the items of. A yes counts for no other. */
let known: string | null = null

/** Another vault is in the account. Whoever made it can read all that comes into it, so the person sees what is there before they add theirs. */
export const Other = () => {
  const { host: { vault }, status, refresh, go, ask, say } = useHere()
  const [password, setPassword] = useState('')
  const [found, setFound] = useState<{ version: string, items: Item[] }>()
  if (found) known = found.version
  else if (status.last?.state === 'other') known ??= status.last.version
  const version = known
  /** What the last sync met is not there any more, and one page back goes by that. */
  const missed = async (error: unknown) => {
    if (!['password', 'silent'].includes(whyOf(error))) await vault.sync().then(refresh)
    throw error
  }
  const look = async () => {
    const { version, list } = await vault.other(password).catch(missed)
    setFound({ version, items: list.filter(({ deleted }) => !deleted).map(toItem) })
  }
  const changed = () => {
    known = null
    setFound(undefined)
    say('It was just changed')
  }
  const done = async () => {
    await refresh()
    known = null
    if (placeNow() === 'other') go('', true)
  }
  const replace = () => ask((close) => (
    <Ask
      title="Replace the other vault?"
      text="It will be gone."
      button="Replace it"
      act={async () => {
        const { state } = await vault.replace(version)
        if (state === 'done') return done()
        await refresh()
        if (state !== 'other') return WORDS[state] ?? 'Not saved'
        changed()
      }}
      close={close}
    />
  ))
  return (
    <Screen title="Another vault" back={() => back('sync')}>
      <div class="stack">
        {!found && (
          <Form button="Open" send={look}>
            <Field label="Its main password" type="password" autocomplete="current-password" value={password} set={setPassword} keyboard />
          </Form>
        )}
        {found && (
          <Form
            button="Put both together"
            send={async () => {
              try {
                await vault.join(password, found.version).catch(missed)
              } catch (error) {
                // its main password can be another one, too. Without a day it was ours that is locked by now
                if (whyOf(error) !== 'other' && !(error as { since?: number }).since) throw error
                return changed()
              }
              await vault.sync()
              await done()
            }}
          >
            <p>{number(found.items.length, 'item')}</p>
            <ul class="names">{found.items.map(({ id, name }) => <li key={id}>{name}</li>)}</ul>
            <p>Then its main password opens both.</p>
          </Form>
        )}
        {version && <button type="button" onClick={() => void replace()}>Replace it</button>}
      </div>
    </Screen>
  )
}

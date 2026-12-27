import { useState } from 'preact/hooks'

import { code } from '../vault/code'
import type { Entry } from '../vault/entry'
import { groupOf } from '../vault/site'
import { type Item, useHere } from './here'
import { websiteOf } from './kinds'
import { Ask, Dialog, Field, Form, useAct, useCopy } from './parts'

const Again = ({ sure, close }: { sure: () => void, close: () => void }) => {
  const { host: { vault } } = useHere()
  const [password, setPassword] = useState('')
  const check = async () => {
    await vault.check(password)
    sure()
    close()
  }
  return (
    <Dialog title="Main password" close={close}>
      <Form button="OK" send={check}>
        <Field label="Main password" type="password" autocomplete="current-password" value={password} set={setPassword} keyboard />
      </Form>
    </Dialog>
  )
}

/** Asks for the main password where an item wants that. Answers whether to go on. */
export const useConfirm = () => {
  const { ask } = useHere()
  return async ({ reprompt }: Entry) => {
    let isSure = !reprompt
    if (reprompt) await ask((close) => <Again sure={() => (isSure = true)} close={close} />)
    return isSure
  }
}

/** Copies a value of an item, for a verification code the one of this moment. */
export const useCopyOf = () => {
  const copy = useCopy()
  const confirm = useConfirm()
  return async (entry: Entry, { what, text, secret = false }: { what: string, text: string, secret?: boolean }) => {
    if (secret && !(await confirm(entry))) return
    await copy(what === 'Verification code' ? await code(text).then((now) => now.code, () => text) : text, what)
  }
}

/** Filling is for a login, a card and an identity. */
const FILLS = ['login', 'card', 'identity']

/** What can be done with an item on the web page beside the popup. */
export const useFill = () => {
  const { host: { page, vault }, settings: { rule, blocked }, ask, say } = useHere()
  const confirm = useConfirm()
  const act = useAct()
  const isOpen = !!page && !blocked.includes(new URL(page.href).hostname)
  /** What is no login has no address, and belongs anywhere. */
  const group = ({ type, sites }: Entry) => (!isOpen ? 'other' : type === 'login' ? groupOf(sites, page, rule) : 'here')

  /** Somewhere else than where the login belongs, the person decides. */
  const doubt = async (entry: Entry) => {
    let answer: 'once' | 'always' | undefined
    await ask((close) => {
      const say = (word: typeof answer) => () => {
        answer = word
        close()
      }
      const hostOf = (address?: string) => address && URL.parse(address)?.origin.replace('https://', '')
      return (
        <Dialog title="Another website" close={close}>
          <dl class="stack">
            <div><dt class="label">Saved</dt><dd class="code">{hostOf(websiteOf(entry)) ?? 'None'}</dd></div>
            <div><dt class="label">This page</dt><dd class="code">{hostOf(page!.href)}</dd></div>
          </dl>
          <div class="stack">
            <button type="button" class="main" onClick={say('always')}>Autofill and save this website</button>
            <button type="button" onClick={say('once')}>Autofill only</button>
            <button type="button" class="quiet" autofocus onClick={close}>Cancel</button>
          </div>
        </Dialog>
      )
    })
    return answer
  }

  return {
    group,
    canFill: ({ type }: Entry) => isOpen && FILLS.includes(type),
    /** `before` is the password from before an edit. Answers whether it was filled, and then the popup is closed. */
    fill: async ({ id, entry }: Pick<Item, 'id' | 'entry'>, before?: string) => {
      if (!(await confirm(entry))) return false
      const answer = group(entry) === 'other' ? await doubt(entry) : 'here'
      if (!answer) return false
      if (answer === 'always') await act(() => vault.set(id, { [`site ${new URL(page!.href).origin}`]: true }))
      const isFilled = await page!.fill(id, entry, { sure: answer !== 'here', before }).catch(() => false)
      if (!isFilled) say('No field for it on this page')
      return isFilled
    },
  }
}

export const useDelete = () => {
  const { host: { vault }, ask, refresh, say } = useHere()
  /** `forever` is for what is in the trash already. */
  return async ({ id, deleted }: Pick<Item, 'id' | 'deleted'>, then = () => {}) =>
    ask((close) => (
      <Ask
        title={deleted ? 'Delete it forever?' : 'Move it to the trash?'}
        button="Delete"
        act={async () => {
          await (deleted ? vault.erase(id) : vault.remove(id))
          then()
          await refresh()
          say(deleted ? 'Deleted' : 'Moved to the trash')
        }}
        close={close}
      />
    ))
}

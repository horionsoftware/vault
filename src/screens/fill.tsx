import { useState } from 'preact/hooks'

import { code } from '../vault/code'
import type { Entry } from '../vault/entry'
import { detailOf } from '../vault/kinds'
import type { Item } from '../vault/shown'
import { groupOf, isBlocked } from '../vault/site'
import { useHere } from './here'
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

/** Copies a value of an item, for a verification code the one of this moment. What the list shows of it anyway needs no main password. */
export const useCopyOf = () => {
  const copy = useCopy()
  const confirm = useConfirm()
  return async (entry: Entry, { what, text }: { what: string, text: string }) => {
    if (text !== detailOf(entry) && !(await confirm(entry))) return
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
  const isOpen = !!page && !isBlocked(blocked, page.href)
  /** What is no login has no address, and belongs anywhere. */
  const group = ({ type, sites }: Entry) => (!isOpen ? 'other' : type === 'login' ? groupOf(sites, page, rule) : 'here')

  /** Somewhere else than where the item belongs, the person decides. `sites` are those that they compare. */
  const doubt = async (sites: [string, string | undefined][], buttons: string[]) => {
    let answer: string | undefined
    await ask((close) => (
      <Dialog title="Another website" close={close}>
        <dl class="stack">
          {sites.map(([name, address]) => (
            <div key={name}><dt class="label">{name}</dt><dd class="code">{(address && URL.parse(address)?.origin.replace('https://', '')) ?? 'None'}</dd></div>
          ))}
        </dl>
        <div class="stack">
          {buttons.map((name, at) => (
            <button
              key={name}
              type="button"
              class={at ? undefined : 'main'}
              onClick={() => {
                answer = name
                close()
              }}
            >
              {name}
            </button>
          ))}
          <button type="button" class="quiet" autofocus onClick={close}>Cancel</button>
        </div>
      </Dialog>
    ))
    return answer
  }

  return {
    group,
    canFill: ({ type }: Entry) => isOpen && FILLS.includes(type),
    /** `before` is the password from before an edit. Answers whether it was filled, and then the popup is closed. */
    fill: async ({ id, entry }: Pick<Item, 'id' | 'entry'>, before?: string) => {
      if (!(await confirm(entry))) return false
      const [once, always] = ['Autofill', 'Autofill and save this website']
      const isOther = group(entry) === 'other'
      const answer = isOther && (await doubt([['Saved', websiteOf(entry)], ['This page', page!.href]], [always, once]))
      if (isOther && !answer) return false
      if (answer === always) await act(() => vault.set(id, { [`site ${new URL(page!.href).origin}`]: true }))
      const given = { sure: isOther, before }
      const first = await page!.fill(id, given).catch(() => false)
      // the form for a card can be a frame of another site, and any frame can ask for one
      const isFilled = typeof first !== 'string' ? first : !!(await doubt([['This page', page!.href], ['Its form', first]], [once])) && (await page!.fill(id, { ...given, frame: first }).catch(() => false))
      if (!isFilled && typeof first !== 'string') say('No field for it on this page')
      return isFilled === true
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

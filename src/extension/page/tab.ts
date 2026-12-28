import { code as codeOf } from '../../vault/code'
import type { Entry } from '../../vault/entry'
import type { Values } from './fill'
import type { Asked } from './parts'

export type Where = { tabId: number, documentId: string, origin: string }
/** A document of a tab, and what it asks for. `isUsed`: somebody pressed or typed something in it. */
export type Seen = Where & { href: string, isUsed: boolean, kinds: Asked[] }

/** Of a private window nothing is written to the disk, unless somebody saves it. A tab that is gone does not say whether it was in one. */
export const isPrivate = (tabId: number) => chrome.tabs.get(tabId).then(({ incognito }) => incognito, () => true)

export const isSignIn = (kind: Asked) => kind !== 'card' && kind !== 'identity'

/** Puts the script there first, since a tab can be older than the extension. */
const run = async <Args extends unknown[], Result>(target: chrome.scripting.InjectionTarget, func: (...args: Args) => Result, args: Args) => {
  await chrome.scripting.executeScript({ target, files: ['fill.js'], injectImmediately: true })
  return chrome.scripting.executeScript({ target, func, args, injectImmediately: true })
}

/** The documents of a tab that ask for something: the page itself, or its frames when it does not. */
export const look = async (tabId: number, isWanted: (kind: Asked) => boolean = isSignIn): Promise<Seen[]> => {
  const lookAt = async (frames: { frameIds: number[] } | { allFrames: true }) => {
    const answers = await run({ tabId, ...frames }, () => vault.look(), []).catch(() => [])
    return answers.flatMap(({ documentId, result }) => (result?.kinds.some(isWanted) ? { tabId, documentId, ...result } : []))
  }
  // both at once, and one frame that is busy, such as an advert, does not hold up the page
  const [page, all] = [lookAt({ frameIds: [0] }), lookAt({ allFrames: true })]
  return (await page).length ? page : all
}

/** What a sign-in gets of a login. `before` is the password from before an edit. */
export const valuesOf = async ({ username, password, code, lines }: Entry, before?: string): Promise<Values> => ({
  username,
  password,
  before,
  code: code && (await codeOf(code).catch(() => undefined))?.code,
  custom: lines.map(({ name, value, type }) => ({
    name,
    value: type !== 'linked' ? value : (value === 'password' ? password : username) ?? '',
  })),
})

/** Fills one document, and only while it still has this origin. Answers what was filled. */
export const type = async ({ tabId, documentId, origin }: Where, values: Values): Promise<string[]> => {
  const [answer] = await run({ tabId, documentIds: [documentId] }, (...given: [string, Values]) => vault.fill(...given), [origin, values])
  return answer?.result ?? []
}
export const typeItem = async (where: Where, entry: Entry, before?: string): Promise<string[]> => {
  const { type: of, parts } = entry
  if (of !== 'card' && of !== 'identity') return type(where, await valuesOf(entry, before))
  const target = { tabId: where.tabId, documentIds: [where.documentId] }
  const [answer] = await run(target, (...given: Parameters<typeof vault.fillOther>) => vault.fillOther(...given), [where.origin, of, parts])
  return answer?.result ?? []
}

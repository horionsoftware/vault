import { settings } from './settings'

/** A field gives back plain line breaks, whatever was put into it. */
const nameOf = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text.replace(/\r\n?/g, '\n')))).toHex()

/** For a part of the extension that has a document. The newer way (`navigator.clipboard`) wants a window with the keyboard. */
export const use = (work: 'copy' | 'paste', text = '') => {
  const field = document.createElement('textarea')
  field.value = text
  document.body.append(field)
  field.focus() // or Firefox (159) can say that it copied, and did not
  field.select()
  const isDone = document.execCommand(work)
  field.remove()
  return isDone ? field.value : undefined
}

/** Chrome's background has no document, and gets one that nobody sees for as long as this takes. */
const far = async (work: 'copy' | 'paste', text?: string) => {
  if (import.meta.env.MODE === 'firefox') return use(work, text)
  return navigator.locks.request('clipboard', async () => {
    // one is there already when the browser stopped this script in the middle
    await chrome.offscreen.createDocument({ url: 'clipboard.html', reasons: ['CLIPBOARD'], justification: 'Copies a code or a password' }).catch(() => {})
    try {
      return await chrome.runtime.sendMessage<object, string | undefined>({ clipboard: work, text })
    } finally {
      await chrome.offscreen.closeDocument()
    }
  })
}
const clearIf = async (copied: string) => {
  const now = await far('paste')
  if (now !== undefined && (await nameOf(now)) === copied) await far('copy', ' ')
  await chrome.storage.session.remove('copied')
}

/** Takes what was copied last out of the clipboard, unless something else is in it by now. */
export const clear = async () => {
  const { copied } = await chrome.storage.session.get<{ copied?: string }>('copied')
  if (copied) await clearIf(copied)
}
let timer: ReturnType<typeof setTimeout> | undefined
/** Somebody copied this. It stays for as long as they chose. */
export const copied = async (text: string) => {
  const { clear: seconds } = await settings.read()
  if (!seconds) return
  await chrome.storage.session.set({ copied: await nameOf(text) })
  // or the end of what was copied before takes this along
  clearTimeout(timer)
  // Chrome has no alarm in less than half a minute, and does not stop the background before that
  if (seconds < 30) timer = setTimeout(() => void clear(), seconds * 1000)
  else await chrome.alarms.create('copied', { delayInMinutes: seconds / 60 })
}
export const copy = async (text: string) => {
  await far('copy', text)
  await copied(text)
}

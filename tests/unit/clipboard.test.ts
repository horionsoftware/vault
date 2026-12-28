import { beforeEach, expect, test, vi } from 'vitest'

import { clear, copy } from '../../src/extension/clipboard'

/** Chrome, where now and then what a document copied is lost with it. Here that happens each time, unless the document read the clipboard after it. */
const startChrome = () => {
  const now = { there: '' }
  let field = { value: '' }
  let onTheWay: string | undefined
  let hear: (message: object, sender: undefined, answer: (value: unknown) => void) => void
  const session: Record<string, unknown> = {}
  vi.stubGlobal('document', {
    createElement: () => (field = Object.assign({ value: '' }, { focus() {}, select() {}, remove() {} })),
    body: { append() {} },
    execCommand: (work: string) => {
      if (work === 'copy') onTheWay = field.value
      else {
        now.there = onTheWay ?? now.there
        onTheWay = undefined
        field.value = now.there.replace(/\r\n?/g, '\n') // as a text area does it
      }
      return true
    },
  })
  vi.stubGlobal('chrome', {
    offscreen: {
      createDocument: async () => {
        vi.resetModules()
        await import('../../src/extension/offscreen')
      },
      closeDocument: async () => (onTheWay = undefined),
    },
    runtime: { onMessage: { addListener: (listener: typeof hear) => (hear = listener) }, sendMessage: (message: object) => new Promise((done) => hear(message, undefined, done)) },
    storage: {
      local: { get: async () => ({}) },
      session: { get: async () => session, set: async (values: object) => void Object.assign(session, values), remove: async (name: string) => delete session[name] },
    },
    alarms: { create: async () => {} },
  })
  return now
}

let clipboard: ReturnType<typeof startChrome>
beforeEach(() => void (clipboard = startChrome()))

test('what is copied is in the clipboard before the document for it is closed, and so is its end', async () => {
  await copy('123456')
  expect(clipboard.there).toBe('123456')
  await clear()
  expect(clipboard.there).toBe(' ')
})

test('so is the end of a text from Windows, with other line breaks', async () => {
  await copy('one\r\ntwo')
  expect(clipboard.there).toBe('one\r\ntwo')
  await clear()
  expect(clipboard.there).toBe(' ')
})

test('what somebody else copied since then stays', async () => {
  await copy('123456')
  clipboard.there = 'mine'
  await clear()
  expect(clipboard.there).toBe('mine')
})

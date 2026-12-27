import { afterEach, expect, test, vi } from 'vitest'

import { beside } from '../../src/extension/beside'

const background = vi.hoisted(() => ({ beside: (): Promise<unknown> => new Promise(() => {}) }))
vi.mock('../../src/extension/host', () => ({ background }))
afterEach(() => vi.useRealTimers())

test('the popup waits for a page no longer than a second, and an answer that got lost is none', async () => {
  vi.useFakeTimers()
  const [url, seen] = ['https://shop.example/login', { href: 'https://shop.example/account', kinds: ['password'] }]
  const page = beside({ id: 7, url })
  await vi.advanceTimersByTimeAsync(1000)
  expect(await Promise.race([page, 'waits'])).toMatchObject({ href: url, kinds: [] })
  background.beside = () => Promise.reject(new Error('The message port closed before a response was received.'))
  expect(await beside({ id: 7, url })).toMatchObject({ href: url, kinds: [] })
  background.beside = async () => seen
  expect(await beside({ id: 7, url })).toMatchObject(seen)
  expect(await beside({ id: 7, url: 'chrome://settings' }), 'a page of the browser').toBeUndefined()
})

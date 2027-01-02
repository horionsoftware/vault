import { afterEach, expect, test, vi } from 'vitest'

import { beside } from '../../src/extension/beside'

const background = vi.hoisted(() => ({ kinds: (): Promise<string[]> => new Promise(() => {}) }))
vi.mock('../../src/extension/host', () => ({ background }))
afterEach(() => vi.useRealTimers())

test('the popup waits for no page, and nobody for one longer than a second', async () => {
  vi.useFakeTimers()
  const url = 'https://shop.example/login'
  const page = beside({ id: 7, url })!
  expect(page.href).toBe(url)
  const asked = page.kinds()
  await vi.advanceTimersByTimeAsync(1000)
  expect(await Promise.race([asked, 'waits'])).toEqual([])
  background.kinds = () => Promise.reject(new Error('The message port closed before a response was received.'))
  expect(await page.kinds()).toEqual([])
  background.kinds = async () => ['password']
  expect(await page.kinds()).toEqual(['password'])
  expect(beside({ id: 7, url: 'chrome://settings' }), 'a page of the browser').toBeUndefined()
})

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'

import { chromium, type Page } from '@playwright/test'

/**
 * A press closes our menu, and Chromium (159) may never say that it came to a frame that is gone since then. So this waits only a moment, and the tests look
 * at what came of it.
 */
export const pressAt = (page: Page, x: number, y: number) => Promise.race([page.mouse.click(x, y), setTimeout(2000)])

/** The built extension in a fresh Chromium profile. */
export const openChromium = async ({ build = 'build/chrome', args = [] as string[] } = {}) => {
  const profile = await mkdtemp(join(tmpdir(), 'vault-'))
  const extension = resolve(build)
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    hasTouch: true,
    // a page can come back as it was, as it does in the browser of a person
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
    args: ['--mute-audio', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, ...args],
  })
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  return {
    context,
    page: async (name: string) => {
      const page = await context.newPage()
      await page.goto(new URL(name, worker.url()).href)
      return page
    },
    /** Every document that is open, in tabs, windows and frames, or those of one tab. `press` is a real press on the button with that name. */
    documents: async (tab?: Page) =>
      (tab ? [tab] : context.pages()).flatMap((page) => page.frames()).map((frame) => ({
        url: frame.url(),
        evaluate: (expression: string): Promise<any> => frame.evaluate(expression),
        press: (name: string) => frame.getByRole('button', { name, exact: true }).click(),
      })),
    close: async () => {
      await context.close()
      await rm(profile, { recursive: true, force: true, maxRetries: 5 })
    },
  }
}

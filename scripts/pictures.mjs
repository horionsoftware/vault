// Makes the pictures that the stores ask for: store/answers.md. The real extension in a fresh Chromium, on websites and logins that are made up.
//
//   npm run build && node scripts/pictures.mjs     writes build/pictures

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium, expect } from '@playwright/test'

import { LOGINS } from '../tests/browser/logins.ts'

const path = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url))
const icon = readFileSync(path('src/site/public/icon.svg'), 'utf8')

/** 1280 x 800 in the end, and larger than on most screens, since Chrome shows the pictures at half their size. */
const SCALE = 1.25
const clip = { x: 0, y: 0, width: 1280 / SCALE, height: 800 / SCALE }
const field = (label, type, more = '') => `<label>${label}<input type="${type}" ${more}></label>`
const PAGES = {
  '/': `<h1>Sign in</h1>${field('Username', 'text', 'name="username"')}${field('Password', 'password')}<button>Sign in</button>`,
  '/new': `<h1>Create an account</h1>${field('Email', 'email')}${field('Password', 'password', 'autocomplete="new-password"')}${field('Again', 'password', 'autocomplete="new-password"')}<button>Create</button>`,
  '/in': '<h1>Welcome back</h1><p>Your order is on its way.</p>',
}
const COLOURS = ['#2a5cab', '#a3432a', '#2f7d4f', '#7a4fa0', '#96690f', '#1f7a85']
/** A website that shows the first letter of its name in the tab, and in the list of Vault. */
const answer = (route) => {
  const { hostname, pathname } = new URL(route.request().url())
  const colour = COLOURS[hostname.charCodeAt(1) % COLOURS.length]
  const letter = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${colour}"/><text x="16" y="23" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="700" fill="#fff">${hostname[0].toUpperCase()}</text></svg>`
  return route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><title>${hostname}</title><link rel="icon" href="data:image/svg+xml,${encodeURIComponent(letter)}">
      <style>
        body { margin: 0; background: #f3f4f6; font: 16px/1.5 system-ui, sans-serif; color: #15181c }
        header { padding: 14px 40px; background: ${colour}; color: #fff; font-weight: 700 }
        form { width: 300px; margin: 40px; display: grid; gap: 14px }
        h1 { margin: 0; font-size: 26px }
        input, button { box-sizing: border-box; display: block; width: 100%; height: 42px; padding: 0 12px; border: 1px solid #868b96; border-radius: 6px; background: #fff; font: inherit }
        button { background: ${colour}; border: 0; color: #fff; font-weight: 600 }
      </style>
      <header>${hostname.split('.')[0]}</header><form action="/in" method="post">${PAGES[pathname] ?? ''}</form>`,
  })
}

mkdirSync(path('build/pictures'), { recursive: true })
const profile = mkdtempSync(join(tmpdir(), 'vault-'))
const extension = path('build/chrome')
const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium',
  colorScheme: 'light',
  // a size that Playwright makes up does not reach a frame of the extension
  viewport: null,
  args: ['--mute-audio', `--window-size=${clip.width},900`, `--force-device-scale-factor=${SCALE}`, `--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
})
const save = (page, name) => page.screenshot({ path: path(`build/pictures/${name}.png`), clip })
try {
  await context.route('https://*.example/**', answer)
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  const home = new URL('/', worker.url()).href
  const own = await context.newPage()
  await own.goto(`${home}tab.html`)
  const ask = (call, ...given) => own.evaluate((message) => chrome.runtime.sendMessage(message), { call, given })
  await ask('create', 'seven small lamps in the attic')
  await ask('add', LOGINS)

  const page = await context.newPage()
  for (const host of new Set(Object.values(LOGINS).flatMap((login) => Object.keys(login).flatMap((name) => name.match(/^site (.*)/)?.[1] ?? [])))) await page.goto(host)

  // each frame of ours comes into the page a moment after the press
  const shown = async (name, words) => {
    await expect.poll(() => page.frames().find((frame) => frame.url().includes('/inside.html'))?.evaluate(() => document.body.innerText).catch(() => '')).toContain(words)
    await page.waitForTimeout(700)
    await save(page, name)
  }
  await page.goto('https://shop.example/')
  await page.getByLabel('Username').click()
  await shown('menu', 'ada')
  await page.goto('https://shop.example/new')
  await page.getByLabel('Password').click()
  await shown('made', 'Fill generated password')
  await page.goto('https://shop.example/')
  await page.getByLabel('Username').pressSequentially('ada.byron')
  await page.getByLabel('Password').pressSequentially('q8Xw-new-3Lm!')
  await page.getByRole('button').click()
  await shown('save', 'Save login')

  // the popup is no page that a script can take a picture of, so it opens as one of its own and is laid over the other
  await page.goto('https://shop.example/')
  const behind = await page.screenshot({ clip })
  const tab = await own.evaluate(async () => (await chrome.tabs.query({ url: 'https://shop.example/*' }))[0].id)
  const popup = await context.newPage()
  const [width, height] = [480, 600]
  const devtools = await context.newCDPSession(popup)
  const over = async (name) => {
    // every picture ends it
    await devtools.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: SCALE, mobile: false })
    const [page, front] = [await context.newPage(), await popup.screenshot()]
    const image = (picture, style) => `<img src="data:image/png;base64,${picture.toString('base64')}" style="position: absolute; ${style}">`
    await page.setContent(image(behind, `inset: 0; width: ${clip.width}px`) + image(front, `left: ${clip.width - width - 24}px; top: 20px; width: ${width}px; border-radius: 10px; box-shadow: 0 6px 28px #0005`))
    await save(page, name)
    await page.close()
  }
  await popup.goto(`${home}popup.html?${tab}&stays`)
  await expect(popup.getByRole('heading', { name: 'Autofill suggestions' })).toBeVisible()
  await over('list')
  await popup.locator('.row', { hasText: 'Bank' }).last().click()
  await expect(popup.getByText('Verification code')).toBeVisible()
  await over('item')

  // Chrome asks for an empty margin around the drawing
  for (const [name, width, margin] of [['icon', 128, 16], ['logo', 300, 0]]) {
    await page.setViewportSize({ width, height: width })
    await page.setContent(`<style>body { margin: ${margin}px } svg { display: block }</style>${icon}`)
    await page.screenshot({ path: path(`build/pictures/${name}.png`), omitBackground: true, scale: 'css' })
  }
} finally {
  await context.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
}

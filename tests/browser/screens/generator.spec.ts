import { expect, type Page } from '@playwright/test'

import { choose, field, fill, open, press, stand, test, title } from '../hands'
import { calls, pick, toast } from './rows'

test.use({ baseURL: 'http://localhost:4570', viewport: { width: 390, height: 844 } })

const made = (page: Page) => page.locator('output')
const kind = (page: Page, name: string) => page.getByRole('radio', { name, exact: true })
/** A choice counts at once, and is on the disk a moment later. */
const isKept = (page: Page, choices: Record<string, unknown>) => expect.poll(() => page.evaluate(async () => (await standIn.vault.memory()).choices)).toMatchObject(choices)
/** A press beside the field: a number that is half typed counts then. */
const leave = (page: Page, label: string) => field(page, label).blur()

test('each option of a password counts at once, and is still there the next time', async ({ page }) => {
  await stand(page, '/?tab', {})
  await open(page, 'Generator')
  await expect(made(page)).toHaveText(/^[^lIO01]{20}$/)
  const first = await made(page).textContent()
  await press(page, 'Generate')
  await expect(made(page)).not.toHaveText(first!)
  await expect(made(page)).toHaveText(/^.{20}$/)

  await fill(page, 'Length', '128')
  await expect(made(page)).toHaveText(/^.{128}$/)
  for (const [typed, length] of [['3', 5], ['', 5], ['500', 128]] as const) {
    await fill(page, 'Length', typed)
    await expect(field(page, 'Length'), 'somebody still types').toHaveValue(typed)
    await leave(page, 'Length')
    await expect(field(page, 'Length')).toHaveValue(String(length))
    await expect(made(page)).toHaveText(new RegExp(`^.{${length}}$`))
  }
  for (const [name, left] of [['A-Z', /^[a-z2-9!@#$%^&*]{128}$/], ['!@#$%^&*', /^[a-z2-9]{128}$/], ['a-z', /^[2-9]{128}$/]] as const) {
    await field(page, name).uncheck()
    await expect(made(page), name).toHaveText(left)
  }
  await field(page, 'Avoid ambiguous characters').uncheck()
  await expect(made(page)).toHaveText(/^(?=.*[01])\d{128}$/)

  await fill(page, 'Minimum special', '9')
  await expect(field(page, '!@#$%^&*'), 'whoever wants some of them gets them').toBeChecked()
  await fill(page, 'Minimum numbers', '4')
  await fill(page, 'Length', '5')
  await expect(made(page), 'as long as it has to be').toHaveText(/^(?=(.*[!@#$%^&*]){9})(?=(.*\d){4}).{13}$/)

  await isKept(page, { password: { length: 5, leastDigits: 4 } })
  await page.reload()
  await expect(made(page)).toHaveText(/^(?=(.*[!@#$%^&*]){9})(?=(.*\d){4}).{13}$/)
  await expect(field(page, 'Length')).toHaveValue('5')
  await expect(field(page, 'Minimum special')).toHaveValue('9')
  for (const [name, isOn] of [['A-Z', false], ['a-z', false], ['0-9', true], ['!@#$%^&*', true], ['Avoid ambiguous characters', false]] as const) {
    await expect(field(page, name), name).toBeChecked({ checked: isOn })
  }
})

test('a passphrase has as many words as asked, with what the person wants between them', async ({ page }) => {
  await stand(page, '/?tab', {})
  await open(page, 'Generator')
  await kind(page, 'Passphrase').check()
  await fill(page, 'Word separator', '.')
  await expect(made(page)).toHaveText(/^[a-z-]+(\.[a-z-]+){5}$/)
  await fill(page, 'Number of words', '3')
  await expect(made(page)).toHaveText(/^[a-z-]+(\.[a-z-]+){2}$/)
  await fill(page, 'Number of words', '99')
  await leave(page, 'Number of words')
  await expect(made(page)).toHaveText(/^[a-z-]+(\.[a-z-]+){19}$/)
  await fill(page, 'Number of words', '4')
  await field(page, 'Capitalize').check()
  await expect(made(page)).toHaveText(/^[A-Z][a-z-]+(\.[A-Z][a-z-]+){3}$/)
  await field(page, 'Include number').check()
  await expect(made(page)).toHaveText(/^(?=\D*\d\D*$)[A-Z][a-z-]+\d?(\.[A-Z][a-z-]+\d?){3}$/)
  await isKept(page, { words: { digit: true } })
  await page.reload()
  await expect(kind(page, 'Passphrase')).toBeChecked()
  await expect(made(page)).toHaveText(/^(?=\D*\d\D*$)[A-Z][a-z-]+\d?(\.[A-Z][a-z-]+\d?){3}$/)
})

test('a username is a word, or an address that gets to the person', async ({ page }) => {
  await stand(page, '/?tab', {})
  await open(page, 'Generator')
  await kind(page, 'Username').check()
  await expect(made(page)).toHaveText(/^[a-z-]+$/)
  await field(page, 'Capitalize').check()
  await field(page, 'Include number').check()
  await expect(made(page)).toHaveText(/^[A-Z][a-z-]+\d{4}$/)
  const copy = page.getByRole('button', { name: 'Copy', exact: true })
  for (const [type, label, typed, result] of [
    ['Plus addressed email', 'Your email', 'ada@mail.example', /^ada\+[a-z0-9]{8}@mail\.example$/],
    ['Catch-all email', 'Your domain', 'mail.example', /^[a-z0-9]{8}@mail\.example$/],
  ] as const) {
    await pick(page, 'Type').selectOption(type)
    await expect(made(page)).toBeEmpty()
    await expect(copy, 'there is nothing yet').toBeDisabled()
    await fill(page, label, typed)
    await expect(made(page)).toHaveText(result)
    await expect(copy).toBeEnabled()
  }
  await isKept(page, { username: { domain: 'mail.example' } })
  await page.reload()
  await expect(field(page, 'Your domain')).toHaveValue('mail.example')
})

test('what was typed last stays, however slow the disk is', async ({ page }) => {
  await stand(page, '/?tab', {})
  await open(page, 'Generator')
  await kind(page, 'Username').check()
  await pick(page, 'Type').selectOption('Plus addressed email')
  await page.evaluate(() => {
    const { remember } = standIn.vault
    standIn.vault.remember = async (change) => {
      await new Promise((done) => setTimeout(done, 100))
      return remember(change)
    }
  })
  await field(page, 'Your email').pressSequentially('ada@mail.example')
  await isKept(page, { username: { email: 'ada@mail.example' } })
})

test('words that load late never take the place of what was made after them', async ({ page }) => {
  await stand(page, '/?tab', {})
  await open(page, 'Generator')
  let words = ''
  let answer = () => {}
  const isAnswered = new Promise<void>((done) => (answer = done))
  await page.route(/\/words[^/]*\.js$/, async (route) => {
    words = route.request().url()
    await isAnswered
    await route.continue()
  })
  const first = await made(page).textContent()
  await kind(page, 'Passphrase').check()
  await expect.poll(() => words).toBeTruthy()
  await kind(page, 'Password').check()
  await expect(made(page)).not.toHaveText(first!)
  const password = await made(page).textContent()
  answer()
  await page.evaluate((words) => import(words), words)
  expect(await made(page).textContent()).toBe(password)
})

test('what was copied is in the history, the last one on top, until somebody clears it', async ({ page }) => {
  await stand(page, '/?tab', {})
  await open(page, 'Generator')
  await press(page, 'Generator history')
  await expect(page.getByText('Nothing yet')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Clear history' })).toHaveCount(0)
  await press(page, 'Back')
  const taken: string[] = []
  for (const name of ['Password', 'Passphrase']) {
    // for five seconds what the screen says about the one before lies over it, and is in nobody's way
    await kind(page, name).check({ timeout: 3000 })
    await expect(made(page)).not.toHaveText(taken[0] ?? '')
    taken.unshift((await made(page).textContent())!)
    await press(page, 'Copy')
    await expect(toast(page)).toHaveText(`${name} copied`)
    await expect.poll(async () => (await calls(page)).at(-1)).toEqual(['copied', taken[0]])
  }
  await page.reload()
  await press(page, 'Generator history')
  const history = page.getByRole('main').getByRole('listitem')
  await expect(history.locator('.code')).toHaveText(taken)
  await history.last().getByRole('button', { name: 'Copy' }).click()
  await expect(toast(page)).toHaveText('Value copied')
  await expect.poll(async () => (await calls(page)).at(-1)).toEqual(['copied', taken[1]])
  await press(page, 'Clear history')
  await expect(toast(page)).toHaveText('Cleared')
  await expect(page.getByText('Nothing yet')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Nothing yet')).toBeVisible()
})

test('a form takes what the generator makes for its field, or stays as it was', async ({ page }) => {
  await stand(page, '/?tab', {})
  await choose(page, 'Add', 'Login')
  await fill(page, 'Password', 'my own')
  await press(page, 'Generate, Password')
  await expect(title(page)).toHaveText('Password generator')
  await expect(page.getByRole('radio'), 'no username for a password').toHaveCount(2)
  await press(page, 'Back')
  await expect(field(page, 'Password')).toHaveValue('my own')

  await press(page, 'Generate, Password')
  await kind(page, 'Passphrase').check()
  await expect(made(page)).toHaveText(/-/)
  const phrase = (await made(page).textContent())!
  await press(page, 'Use this passphrase')
  await expect(title(page)).toHaveText('New login')
  await expect(field(page, 'Password')).toHaveValue(phrase)

  await press(page, 'Generate, Username')
  await expect(title(page)).toHaveText('Username generator')
  await expect(page.getByRole('radio')).toHaveCount(0)
  await expect(made(page)).toHaveText(/^[a-z-]+$/)
  const username = (await made(page).textContent())!
  await press(page, 'Use this username')
  await expect(field(page, 'Username')).toHaveValue(username)
  await press(page, 'Cancel')

  await open(page, 'Generator')
  await press(page, 'Generator history')
  await expect(page.locator('li .code'), 'also of a form that nobody saved').toHaveText([username, phrase])
})

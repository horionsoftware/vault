import { expect } from '@playwright/test'

import { create, exchange, open, PASSWORD, press, stand, test, title } from '../hands'
import { dialog } from '../screens/rows'

// the website with the stand-in of FKN
test.use({ baseURL: 'http://localhost:4570' })

test('what waits goes out by itself, also while the vault is locked', async ({ page }) => {
  const isLocked = () => expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible()
  const leaveOne = async (username: string) => {
    await page.evaluate(async ({ username, password }) => {
      standIn.why = 'silent'
      await standIn.vault.unlock(password)
      await standIn.vault.set('shop', { username })
      await standIn.vault.sync()
      standIn.vault.lock()
      new BroadcastChannel('vault').postMessage(null)
    }, { username, password: PASSWORD })
    await isLocked()
  }
  await page.clock.install()
  await stand(page, '/')
  await page.getByRole('button', { name: /^Account, / }).click()
  await press(page, 'Sync')
  await press(page, 'Sign in to FKN')
  await press(page, 'Sync with Ben')
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Synced')

  await leaveOne('ada@work.example')
  await page.evaluate(() => void (standIn.why = undefined))
  await page.clock.fastForward('15:00')
  await expect.poll(() => page.evaluate(() => standIn.mine.writes)).toBe(2)

  await leaveOne('fern')
  await page.reload()
  await isLocked()
  const asked = () => page.evaluate(async () => (await standIn.vault.status()).last?.state)
  await expect.poll(asked, 'also when it opens').toBe('signed out')
})

test('whoever signs in to FKN is signed out with their vault, though the page closed before they were through and the disk damaged the copy', async ({ page }) => {
  await stand(page, '/')
  await page.evaluate(() => void (standIn.wait = new Promise(() => {})))
  await open(page, 'Settings', 'Vault', 'Sync')
  await press(page, 'Sign in to FKN')
  await expect.poll(() => page.evaluate(() => standIn.calls)).toEqual([['signIn']])
  await page.reload()
  await expect(page.getByRole('button', { name: 'Sign in to FKN' })).toBeVisible()
  await exchange(page, 'damaged')
  await page.evaluate(() => void (standIn.why = undefined))
  await press(page, 'Remove from this device')
  await press(page, 'Remove')
  await expect(page.getByRole('button', { name: 'Open my vault' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => standIn.calls)).toEqual([['signOut']])
})

test('whoever goes on while it still signs out ends at the list of their next vault', async ({ page }) => {
  await stand(page, '/')
  await page.evaluate(() => {
    standIn.wait = new Promise(() => {})
    return standIn.vault.signIn(async () => {})
  })
  await open(page, 'Settings', 'Account security')
  await press(page, 'Remove from this device')
  await press(page, 'Remove')
  await expect(dialog(page)).toContainText('Signing out of FKN')
  await page.keyboard.press('Escape')
  await create(page)
  await expect(title(page)).toHaveText('Vault')
})

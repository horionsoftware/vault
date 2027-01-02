import { expect, type Page } from '@playwright/test'

import { choose, field, fill, names, open, PASSWORD, press, search, stand, test, title, unlock } from '../hands'
import { LOGINS } from '../logins'
import { calls, dialog, toast } from './rows'

test.use({ baseURL: 'http://localhost:4570' })

const OTHER = 'another main password'
/** A month has three letters, but September four. */
const WRONG = /^Wrong password\. It was set on \d+ \w{3,4}$/
/** How the vault stands with FKN: over the list only when somebody has to do something about it, and on the pages of the account and of the sync. */
const line = (page: Page) => page.locator('[role=status]:not(.toast)')
/** The button at the top of the list says it in any case. */
const saysOfFkn = (page: Page, words: string) => expect(page.getByRole('button', { name: `Account, ${words}`, exact: true })).toBeVisible()
const writes = (page: Page) => page.evaluate(() => standIn.mine.writes)
/** The person comes back to this window, when no sync runs that began before. */
const comeBack = (page: Page) =>
  page.evaluate(async () => {
    await standIn.vault.sync()
    document.dispatchEvent(new Event('visibilitychange'))
  })
const fknIs = (page: Page, why?: typeof standIn.why) => page.evaluate((why) => void (standIn.why = why), why)

/** FKN says nothing until `answer`. */
const hold = (page: Page) =>
  page.evaluate(() => void (standIn.wait = new Promise((done) => addEventListener('answer', () => done(), { once: true }))))
const answer = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('answer')))

/** The vault of `stand`, once it is at FKN. */
const share = async (page: Page) => {
  await stand(page, '/?tab')
  await open(page, 'Settings', 'Vault', 'Sync')
  await press(page, 'Sign in to FKN')
  await press(page, 'Sync with Ben')
  await expect(line(page)).toHaveText('Synced')
  await press(page, 'Done')
  await open(page, 'Vault')
}
/** Another vault is in the account, with these logins in it. */
const putOther = (page: Page, ...names: string[]) =>
  page.evaluate(async ({ password, names }) => {
    const other = standIn.computer()
    await other.create(password)
    for (const name of names) await other.set(name, { name, password: 'made up' })
    standIn.mine.put((await other.backup())!)
  }, { password: OTHER, names })

test('setup goes step by step', async ({ page }) => {
  await page.goto('/?tab#create')
  await expect(field(page, 'Main password'), 'not before the yes').toHaveCount(0)
  await press(page, 'Agree')
  await fill(page, 'Main password', PASSWORD)
  await fill(page, 'Again', PASSWORD)
  await press(page, 'Create')
  const steps = page.locator('.lines li')
  await expect(steps).toHaveText(["Turn off Chrome's password saving", 'Pin Vault', 'Import from Bitwarden or a browser', 'Sync'])
  await press(page, "Turn off Chrome's password saving")
  await expect(steps).toHaveText(['Pin Vault', 'Import from Bitwarden or a browser', 'Sync'])
  await press(page, 'Import from Bitwarden or a browser')
  await page.locator('input[type=file]').setInputFiles({ name: 'chrome.csv', mimeType: 'text/csv', buffer: Buffer.from('name,url,username,password\nShop,https://shop.example,me,pw') })
  await press(page, 'Import')
  await press(page, 'Done')
  await expect(steps, 'what is left of them').toHaveText(['Pin Vault', 'Import from Bitwarden or a browser', 'Sync'])
  await press(page, 'Done')
  await expect(names(page)).toHaveText(['Shop'])
})

test('an empty account gets nothing before the person said whose it is', async ({ page }) => {
  await stand(page, '/?tab')
  await saysOfFkn(page, 'Only on this device')
  await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))
  await open(page, 'Settings', 'Vault', 'Sync')
  await expect(line(page)).toHaveText('Only on this device')
  expect(await page.evaluate(async () => (await standIn.vault.status()).last), 'FKN is asked only after a press').toBeUndefined()
  await page.evaluate(() => {
    const { look } = standIn.mine.fkn
    standIn.mine.fkn.look = () => {
      standIn.calls.push(['look'])
      return look()
    }
  })
  await press(page, 'Sign in to FKN')
  await expect(page.getByRole('button', { name: 'Sync with Ben' })).toBeVisible()
  await page.evaluate(() => new Promise((done) => setTimeout(done, 100)))
  expect(await calls(page), 'and once for each').toEqual([['signIn'], ['look']])
  await expect(line(page)).toHaveText('No vault in this account')
  expect(await writes(page)).toBe(0)
  await press(page, 'Sync with Ben')
  await expect(line(page)).toHaveText('Synced')
  await expect(page.getByRole('link', { name: 'Save a recovery code for FKN' })).toHaveAttribute('href', /^https:\/\/fkn\.app\//)
  await press(page, 'Done')
  await open(page, 'Vault')
  await choose(page, 'More, Shop', 'Favorite')
  await expect.poll(() => page.evaluate(async () => [standIn.mine.writes, (await standIn.vault.status()).unsent]), 'from then on a change goes out by itself').toEqual([2, false])
  await page.evaluate(() => standIn.tell())
  await saysOfFkn(page, 'Synced')
  await expect(line(page), 'nobody has to do anything').toHaveCount(0)
})

test('it says why FKN was not asked, and what to do', async ({ page }) => {
  await share(page)
  for (const [why, text, button] of [
    ['signed out', 'Signed out of FKN', 'Sign in'],
    ['shut', 'FKN is locked', 'Unlock'],
    ['silent', 'Not synced yet', 'Try again'],
    ['full', 'The FKN account is full', 'Try again'],
  ] as const) {
    await fknIs(page, why)
    await comeBack(page)
    await expect(line(page)).toHaveText(text)
    await page.evaluate((id) => standIn.vault.remove(id), Object.keys(LOGINS)[(await writes(page)) - 1]!)
    if (button === 'Try again') await fknIs(page)
    await press(page, button)
    await saysOfFkn(page, 'Synced')
    await expect(line(page)).toHaveCount(0)
  }
  expect(await writes(page), 'each change that waited').toBe(5)

  // what came from FKN does not fit on the disk
  await page.evaluate(() => {
    const { sync } = standIn.vault
    standIn.vault.sync = async () => {
      standIn.vault.sync = sync
      throw new Error('no room')
    }
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(toast(page)).toHaveText('Not saved')
})

test('a sign-in begins once, and says when FKN was not reached', async ({ page }) => {
  await stand(page, '/?tab')
  await open(page, 'Settings', 'Vault', 'Sync')
  await page.evaluate(() => void (standIn.whyThen = 'silent'))
  await hold(page)
  const button = page.getByRole('button', { name: 'Sign in to FKN' })
  await button.click()
  await expect(button).toBeDisabled()
  await button.click({ force: true })
  await expect.poll(() => calls(page)).toEqual([['signIn']])
  await answer(page)
  await expect(toast(page)).toHaveText('FKN was not reached')
  await expect(line(page), 'that says what the last sync met').toHaveText('Only on this device')
  await page.evaluate(() => void (standIn.whyThen = undefined))
  await button.click()
  await expect(line(page)).toHaveText('No vault in this account')
  expect(await toast(page).innerText(), 'what the press before came to').toBe('')
  expect(await calls(page), 'in the extension each one opens a tab').toEqual([['signIn'], ['signIn']])

  await press(page, 'Sync with Ben')
  await press(page, 'Done')
  await open(page, 'Vault')
  await page.getByRole('button', { name: 'Account, Synced' }).click()
  await hold(page)
  const now = page.getByRole('button', { name: 'Sync now' })
  await now.click()
  await expect(now, 'it can take half a minute').toBeDisabled()
  await answer(page)
  await expect(toast(page)).toHaveText('Synced')
  await expect(now).toBeEnabled()
  await press(page, 'Back')
  await fknIs(page, 'signed out')
  await comeBack(page)
  await expect(line(page)).toHaveText('Signed out of FKN')
  await hold(page)
  await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))
  await press(page, 'Sign in')
  await expect.poll(() => calls(page), 'also while a sync runs by itself, which can take long').toHaveLength(3)
})

test('another vault is looked at before both are put together', async ({ page }) => {
  await meetOther(page)
  await fill(page, 'Its main password', PASSWORD)
  await press(page, 'Open')
  await expect(page.getByRole('alert')).toHaveText(WRONG)
  await fill(page, 'Its main password', OTHER)
  await press(page, 'Open')
  await expect(page.locator('main')).toContainText('1 itemBakeryThen its main password opens both.')
  expect(await writes(page), 'nothing of ours is there before the person said so').toBe(0)
  await press(page, 'Put both together')
  await saysOfFkn(page, 'Synced')
  await search(page).fill('ba')
  await expect(names(page)).toHaveText(['Bakery', 'Bank'])
  await page.reload()
  await expect(search(page)).toBeVisible()
  await page.evaluate(() => {
    standIn.vault.lock()
    standIn.tell()
  })
  await unlock(page, OTHER)
  await expect(search(page), 'it is the other vault now, with its main password').toBeVisible()
})

test('another vault that was changed meanwhile is looked at once more', async ({ page }) => {
  await meetOther(page)
  await fill(page, 'Its main password', OTHER)
  await press(page, 'Open')
  await expect(page.locator('main')).toContainText('1 itemBakery')
  await putOther(page, 'Swimming pool', 'Tax office')
  await press(page, 'Put both together')
  await expect(toast(page)).toHaveText('It was just changed')
  await press(page, 'Open')
  await expect(page.locator('main')).toContainText('2 itemsSwimming poolTax office')
  expect(await writes(page)).toBe(0)
})

test('another vault with a new main password is looked at once more', async ({ page }) => {
  await meetOther(page)
  await fill(page, 'Its main password', OTHER)
  await press(page, 'Open')
  await expect(page.locator('main')).toContainText('1 itemBakery')
  await page.evaluate(async ({ before, next }) => {
    const other = standIn.computer()
    await other.unlockFrom(standIn.mine.fkn, before)
    await other.changePassword(next)
    await other.sync(standIn.mine.fkn)
  }, { before: OTHER, next: 'a third main password' })
  await press(page, 'Put both together')
  await press(page, 'Open')
  await expect(page.getByRole('alert'), 'there is a field for the new one').toHaveText(WRONG)
  await fill(page, 'Its main password', 'a third main password')
  await press(page, 'Open')
  await expect(page.locator('main')).toContainText('1 itemBakery')
  expect(await writes(page), 'nothing of ours').toBe(1)
})

test('what takes a while leaves somebody where they are by then', async ({ page }) => {
  await stand(page, '/?tab')
  await putOther(page, 'Bakery')
  await page.evaluate(() => {
    for (const slow of ['changePassword', 'check', 'join'] as const) {
      const now = standIn.vault[slow] as (...given: unknown[]) => Promise<unknown>
      Object.assign(standIn.vault, {
        [slow]: async (...given: unknown[]) => {
          while (location.hash !== '#generator') await new Promise((done) => setTimeout(done, 10))
          return now(...given)
        },
      })
    }
    history.back = () => void standIn.calls.push(['back'])
  })
  const leave = () => open(page, 'Generator')

  await open(page, 'Settings', 'Account security', 'Main password')
  for (const label of ['Main password', 'Again']) await fill(page, label, 'a third main password')
  await press(page, 'Save')
  await leave()
  await expect(toast(page)).toHaveText('Main password changed')
  await open(page, 'Settings', 'Vault', 'Export')
  await fill(page, 'Main password', 'a third main password')
  await press(page, 'Export')
  await Promise.all([page.waitForEvent('download'), leave()])
  expect(await calls(page), 'not back to the form').toEqual([])

  await open(page, 'Settings', 'Vault', 'Sync')
  await press(page, 'Sign in to FKN')
  await press(page, 'Open it')
  await fill(page, 'Its main password', OTHER)
  await press(page, 'Open')
  await press(page, 'Put both together')
  await leave()
  await saysOfFkn(page, 'Synced')
  await expect(title(page)).toHaveText('Generator')
})

test('another vault is replaced only after a second yes', async ({ page }) => {
  await stand(page, '/?tab')
  await putOther(page, 'Bakery')
  await open(page, 'Settings', 'Vault', 'Sync')
  await press(page, 'Sign in to FKN')
  await press(page, 'Open it')
  await press(page, 'Replace it')
  await expect(dialog(page)).toContainText('Replace the other vault?It will be gone.')
  const yes = dialog(page).getByRole('button', { name: 'Replace it' })
  for (const [why, words] of [['silent', 'FKN was not reached'], ['full', 'The FKN account is full']] as const) {
    await fknIs(page, why)
    await yes.click()
    await expect(dialog(page), 'it was not replaced').toContainText(words)
    expect(await toast(page).innerText(), 'once is enough').toBe('')
  }
  expect(await writes(page)).toBe(0)
  await fknIs(page)
  await hold(page)
  await yes.click()
  await yes.click({ force: true })
  await expect(dialog(page).getByRole('button', { name: 'Cancel' }), 'it cannot be called back by now').toHaveCount(0)
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await answer(page)
  await saysOfFkn(page, 'Synced')
  const there = await page.evaluate(async (password) => (await standIn.computer().other(standIn.mine.fkn, password)).list.length, PASSWORD)
  expect(there).toBe(Object.keys(LOGINS).length)
})

/** At the page of another vault in the account, as somebody who has not synced here yet. */
const meetOther = async (page: Page) => {
  await stand(page, '/?tab')
  await putOther(page, 'Bakery')
  await open(page, 'Settings', 'Vault', 'Sync')
  await press(page, 'Sign in to FKN')
  await press(page, 'Open it')
}
/** A sync that nobody pressed for, after which the page looks again by itself, as in the extension. */
const syncAlone = (page: Page) =>
  page.evaluate(async () => {
    await standIn.vault.sync()
    const { folders } = standIn.vault
    // the last thing that it reads, and then it shows all of it
    const shown = new Promise((done) => {
      standIn.vault.folders = () => (standIn.vault.folders = folders)().finally(() => requestAnimationFrame(() => requestAnimationFrame(done)))
    })
    standIn.tell()
    await shown
  })
/** Answers the question whether the other vault should go. */
const sayYes = (page: Page) => dialog(page).getByRole('button', { name: 'Replace it' }).click()

test('a yes counts for the vault that somebody looked at, and for no other', async ({ page }) => {
  await meetOther(page)
  await fill(page, 'Its main password', OTHER)
  await press(page, 'Open')
  await expect(page.locator('main')).toContainText('1 itemBakery')
  await putOther(page, 'Swimming pool')
  await syncAlone(page)
  await press(page, 'Replace it')
  await sayYes(page)
  await expect(toast(page)).toHaveText('It was just changed')
  await expect(page.locator('main'), 'what they saw is no longer there').not.toContainText('Bakery')
  expect(await writes(page)).toBe(0)
})

test('a yes counts for the vault that was there when it was asked', async ({ page }) => {
  await meetOther(page)
  await press(page, 'Replace it')
  await putOther(page, 'Swimming pool')
  await sayYes(page)
  await expect(toast(page)).toHaveText('It was just changed')
  await expect(dialog(page)).toHaveCount(0)
  expect(await writes(page)).toBe(0)

  // they know of that one now, also when FKN was not reached since
  await fknIs(page, 'silent')
  await syncAlone(page)
  await fknIs(page)
  await press(page, 'Replace it')
  await sayYes(page)
  await saysOfFkn(page, 'Synced')
})

for (const where of ['there', 'one page back']) {
  test(`a yes counts for no vault that came while nobody looked: ${where}`, async ({ page }) => {
    await meetOther(page)
    await expect(title(page)).toHaveText('Another vault')
    if (where === 'one page back') await press(page, 'Back')
    await putOther(page, 'Swimming pool')
    await syncAlone(page)
    if (where === 'one page back') await press(page, 'Open it')
    await press(page, 'Replace it')
    await sayYes(page)
    await expect(toast(page), 'nobody had told them').toHaveText('It was just changed')
    expect(await writes(page)).toBe(0)
    await press(page, 'Replace it')
    await sayYes(page)
    await saysOfFkn(page, 'Synced')
  })
}

for (const way of ['one page back', 'at the question']) {
  test(`a yes counts for no vault that a slow look found once they were further on: ${way}`, async ({ page }) => {
    await meetOther(page)
    await page.evaluate(() => {
      const { other } = standIn.vault
      standIn.vault.other = (password) => other(password).finally(() => setTimeout(() => dispatchEvent(new Event('looked')), 50))
    })
    await hold(page)
    await fill(page, 'Its main password', OTHER)
    await press(page, 'Open')
    await press(page, way === 'one page back' ? 'Back' : 'Replace it')
    await putOther(page, 'Swimming pool')
    await page.evaluate(() => new Promise((done) => {
      addEventListener('looked', done, { once: true })
      dispatchEvent(new Event('answer'))
    }))
    if (way === 'one page back') {
      await press(page, 'Open it')
      await press(page, 'Replace it')
    }
    await sayYes(page)
    await expect(toast(page)).toHaveText('It was just changed')
    expect(await writes(page)).toBe(0)
  })
}

test('no yes takes away the file of a newer app', async ({ page }) => {
  await meetOther(page)
  await fknIs(page, 'silent')
  await syncAlone(page)
  await page.evaluate(() => {
    standIn.mine.put(new TextEncoder().encode('{"format":2}\n'))
  })
  await fknIs(page)
  for (const time of ['first', 'second']) {
    await press(page, 'Replace it')
    await sayYes(page)
    await expect(dialog(page), time).toContainText('Update Vault to sync')
    await press(page, 'Cancel')
  }
  expect(await writes(page)).toBe(0)
})

test('whoever could not replace another vault hears why, and finds the way on', async ({ page }) => {
  await meetOther(page)
  await page.evaluate(() => {
    const { write } = standIn.mine.fkn
    standIn.mine.fkn.write = async () => null
    addEventListener('answer', () => (standIn.mine.fkn.write = write), { once: true })
  })
  await press(page, 'Replace it')
  await sayYes(page)
  await expect(dialog(page), 'others were quicker each time').toContainText('Not saved')
  await answer(page)
  await fknIs(page, 'signed out')
  await sayYes(page)
  await expect(dialog(page)).toContainText('Signed out of FKN')
  await press(page, 'Cancel')
  await press(page, 'Back')
  await press(page, 'Sign in to FKN')
  await expect(line(page)).toHaveText('Another vault in this account')
})

test('both put together are at FKN at once, also on a device that was in sync before', async ({ page }) => {
  await share(page)
  await putOther(page, 'Bakery')
  await comeBack(page)
  await press(page, 'Open it')
  await fill(page, 'Its main password', OTHER)
  await press(page, 'Open')
  await press(page, 'Put both together')
  await saysOfFkn(page, 'Synced')
  const there = await page.evaluate(async (password) => (await standIn.computer().other(standIn.mine.fkn, password)).list.length, OTHER)
  expect(there).toBe(Object.keys(LOGINS).length + 1)
})

test('an empty account that is full takes the vault once there is room', async ({ page }) => {
  await stand(page, '/?tab')
  await open(page, 'Settings', 'Vault', 'Sync')
  await press(page, 'Sign in to FKN')
  await page.evaluate(() => void (standIn.isFull = true))
  await press(page, 'Sync with Ben')
  await expect(line(page)).toHaveText('The FKN account is full')
  await page.evaluate(() => void (standIn.isFull = false))
  await press(page, 'Try again')
  await press(page, 'Sync with Ben')
  await expect(line(page)).toHaveText('Synced')
})

test('a vault that got no room at FKN, or that nobody can look for there, may be the only copy', async ({ page }) => {
  await meetOther(page)
  await page.evaluate(() => void (standIn.isFull = true))
  await fill(page, 'Its main password', OTHER)
  await press(page, 'Open')
  await press(page, 'Put both together')
  await saysOfFkn(page, 'The FKN account is full')
  await open(page, 'Settings', 'Account security')
  await press(page, 'Remove from this device')
  await expect(dialog(page), 'all of theirs is only here').toContainText('The FKN account is full. This may be the only copy.')
  await press(page, 'Cancel')
  await page.evaluate(() => {
    standIn.isFull = false
    standIn.mine.put(new TextEncoder().encode('{"format":2}\n'))
  })
  await press(page, 'Remove from this device')
  await expect(dialog(page), 'it can be another vault').toContainText('Update Vault to sync. This may be the only copy.')
})

for (const way of ['Open', 'Put both together']) {
  test(`whoever is signed out at another vault finds the sign-in one page back: ${way}`, async ({ page }) => {
    await meetOther(page)
    await fill(page, 'Its main password', OTHER)
    if (way !== 'Open') await press(page, 'Open')
    if (way !== 'Open') await expect(page.locator('main')).toContainText('1 itemBakery')
    await fknIs(page, 'signed out')
    await press(page, way)
    await expect(page.getByRole('alert')).toHaveText('Signed out of FKN')
    await press(page, 'Back')
    await press(page, 'Sign in to FKN')
    await press(page, 'Open it')
    await expect(page.getByRole('button', { name: 'Replace it' })).toBeVisible()
    await page.reload()
    await expect(title(page)).toHaveText('Another vault')
    await expect(page.getByRole('button', { name: 'Replace it' }), 'nobody knows of one yet').toHaveCount(0)
  })
}

test('whoever goes on with another account meanwhile finds that one', async ({ page }) => {
  await meetOther(page)
  const now = (name: string) =>
    page.evaluate((name) => {
      standIn.mine.file = undefined
      standIn.name = name
    }, name)
  await now('Ada')
  await fill(page, 'Its main password', OTHER)
  await press(page, 'Open')
  await expect(page.getByRole('alert')).toHaveText('No vault in this account')
  await press(page, 'Back')
  await expect(page.getByRole('button', { name: 'Sync with Ada' }), 'it has looked again').toBeVisible()
  await now('Eve')
  await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByRole('button', { name: 'Sync with Eve' }), 'so it does when they come back to this window').toBeVisible()
  expect(await writes(page), 'nobody said yes').toBe(0)
})

test('a vault that never got to FKN looks there again once it is unlocked', async ({ page }) => {
  await meetOther(page)
  // the clock locks it just when they come back, and then a sync cannot tell what is there
  await page.evaluate(async () => {
    standIn.vault.lock()
    await standIn.vault.sync()
    standIn.tell()
  })
  await unlock(page)
  await expect(page.getByRole('button', { name: 'Replace it' })).toBeVisible()
  await press(page, 'Back')
  await expect(line(page)).toHaveText('Another vault in this account')
})

test('whoever comes to another vault by its address has the sync one page back', async ({ page }) => {
  await stand(page, '/?tab#other')
  await expect(title(page)).toHaveText('Another vault')
  await press(page, 'Back')
  await expect(title(page)).toHaveText('Sync')
})

test('no question stays over the locked screen', async ({ page }) => {
  await meetOther(page)
  await press(page, 'Replace it')
  await page.evaluate(() => {
    standIn.vault.lock()
    standIn.tell()
  })
  await expect(dialog(page)).toHaveCount(0)
  await expect(field(page, 'Main password')).toBeFocused()
  await press(page, 'Remove from this device')
  await page.evaluate(() => new Promise((done) => {
    standIn.tell()
    setTimeout(done, 300)
  }))
  await expect(dialog(page), 'but one that is asked there does, also when it looks again').toContainText('The vault is only on this device. It will be gone.')
})

test('a message stays its time, also when that of the one before ends just then', async ({ page }) => {
  await page.addInitScript(() => {
    const [start, ends] = [setTimeout, [] as (() => void)[]]
    const later = (work: () => void, time?: number) => (time === 5000 ? (ends.push(work), 0) : start(work, time))
    Object.assign(globalThis, { ends, setTimeout: later })
  })
  const end = (which: number) =>
    page.evaluate((which) => {
      const { ends } = globalThis as unknown as { ends: (() => void)[] }
      ends[which]!()
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(ends.length))))
    }, which)
  await stand(page, '/?tab')
  await open(page, 'Generator')
  await press(page, 'Copy')
  await expect(toast(page)).toHaveText('Password copied')
  await page.evaluate(() => new Promise((done) => setTimeout(done, 300)))
  await press(page, 'Copy')
  await page.evaluate(() => new Promise((done) => setTimeout(done, 300)))
  expect(await end(0), 'one for each').toBe(2)
  expect(await toast(page).innerText()).toBe('Password copied')
  await end(1)
  expect(await toast(page).innerText()).toBe('')
})

test('a question that was closed while it worked still says what went wrong', async ({ page }) => {
  await meetOther(page)
  await press(page, 'Replace it')
  await hold(page)
  await sayYes(page)
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await fknIs(page, 'silent')
  await answer(page)
  await expect(toast(page)).toHaveText('FKN was not reached')
})

test('a copy at FKN that does not open is replaced only by the person', async ({ page }) => {
  await share(page)
  await page.evaluate(() => {
    standIn.mine.put(new Uint8Array(5000))
  })
  await comeBack(page)
  await expect(line(page)).toHaveText('The copy at FKN does not open')
  expect(await writes(page)).toBe(1)
  await press(page, 'Replace it')
  await saysOfFkn(page, 'Synced')
  await page.evaluate(() => {
    standIn.mine.put(new TextEncoder().encode('{"format":2}\n'))
  })
  await comeBack(page)
  await page.getByRole('button', { name: 'Account, Update Vault to sync' }).click()
  await press(page, 'Sync now')
  await expect(line(page)).toHaveText('Update Vault to sync')
  expect(await writes(page), 'an older app never writes over a newer file').toBe(2)
})

/** Another device has a new main password for the vault, and this one is locked. */
const changeElsewhere = (page: Page) =>
  page.evaluate(async ({ password, next }) => {
    const other = standIn.computer()
    await other.unlockFrom(standIn.mine.fkn, password)
    await other.changePassword(next)
    await other.sync(standIn.mine.fkn)
    standIn.vault.lock()
    standIn.tell()
  }, { password: PASSWORD, next: OTHER })

test('a main password from another device opens this one by itself', async ({ page }) => {
  await share(page)
  await changeElsewhere(page)
  await unlock(page, 'not this one')
  await expect(page.getByRole('alert')).toHaveText(WRONG)
  await page.evaluate(() => {
    const { read } = standIn.mine.fkn
    standIn.mine.fkn.read = async () => {
      standIn.mine.fkn.read = read
      standIn.calls.push(['read'])
      throw new Error('an answer that nobody thought of')
    }
  })
  await unlock(page, OTHER)
  await expect.poll(() => page.evaluate(() => standIn.calls.at(-1))).toEqual(['read'])
  await expect(page.getByRole('alert')).toHaveText('Wrong password')
  await fknIs(page, 'silent')
  await unlock(page, OTHER)
  await expect(page.getByRole('alert')).toHaveText('Wrong password. FKN was not reached')
  await fknIs(page)
  await unlock(page, OTHER)
  await saysOfFkn(page, 'Synced')
})

test('a device that is signed out of FKN gets to a new main password by signing in', async ({ page }) => {
  const signIn = page.getByRole('button', { name: 'Sign in to FKN' })
  await share(page)
  await changeElsewhere(page)
  await expect(signIn, 'nobody needs it yet').toHaveCount(0)
  for (const [why, words] of [['shut', 'FKN is locked'], ['signed out', 'Signed out of FKN']] as const) {
    await fknIs(page, why)
    await unlock(page, OTHER)
    await expect(page.getByRole('alert')).toHaveText(`Wrong password. ${words}`)
    await expect(signIn).toBeVisible()
  }
  await page.evaluate(() => void (standIn.whyThen = 'silent'))
  await signIn.click()
  await expect(page.getByRole('alert')).toHaveText('FKN was not reached')
  await page.evaluate(() => void (standIn.whyThen = 'signed out'))
  await signIn.click()
  // the words before go at once, and it has begun only then
  await expect.poll(() => calls(page)).toHaveLength(3)
  await expect(page.getByRole('alert'), 'the person closed it').toBeEmpty()

  await page.evaluate(() => void (standIn.whyThen = undefined))
  await fill(page, 'Main password', 'not this one')
  await signIn.click()
  await expect(page.getByRole('alert')).toHaveText(WRONG)
  await expect(signIn).toHaveCount(0)
  await fknIs(page, 'signed out')
  await unlock(page, OTHER)
  await signIn.click()
  await saysOfFkn(page, 'Synced')
})

test('after unlocking it brings in what changed elsewhere, also at a login', async ({ page }) => {
  await share(page)
  await page.getByRole('button', { name: 'Shop ada', exact: true }).click()
  await page.evaluate(async (password) => {
    const other = standIn.computer()
    await other.unlockFrom(standIn.mine.fkn, password)
    await other.set('shop', { username: 'ada@work.example' })
    await other.sync(standIn.mine.fkn)
    standIn.vault.lock()
    standIn.tell()
  }, PASSWORD)
  await unlock(page)
  await expect(title(page)).toHaveText('View login')
  await expect(page.locator('main')).toContainText('Usernameada@work.example')
})

test('a lock in the middle of a look at the vault is no damage', async ({ page }) => {
  await stand(page, '/?tab')
  await page.evaluate(() => {
    const { list } = standIn.vault
    standIn.vault.list = () => {
      standIn.vault.list = list
      standIn.vault.lock()
      return list()
    }
    standIn.tell()
  })
  await unlock(page)
  await expect(search(page)).toBeVisible()
})

test('a slow look at the vault never hides a newer one', async ({ page }) => {
  await stand(page, '/?tab')
  await page.evaluate(async () => {
    const { list, set } = standIn.vault
    const answer = Promise.withResolvers<void>()
    standIn.vault.list = async () => {
      standIn.vault.list = list
      const before = await list()
      await answer.promise
      return before
    }
    standIn.tell()
    await new Promise((done) => setTimeout(done, 100))
    await set('shop', { name: 'Another shop' })
    standIn.tell()
    addEventListener('answer', () => answer.resolve(), { once: true })
  })
  await expect(names(page).first()).toHaveText('Another shop')
  await page.evaluate(async () => {
    dispatchEvent(new Event('answer'))
    await new Promise((done) => setTimeout(done, 100))
  })
  await expect(names(page).first()).toHaveText('Another shop')
})

test('a new login shows at once after it was saved', async ({ page }) => {
  await stand(page, '/?tab')
  await choose(page, 'Add', 'Login')
  await page.keyboard.type('Bakery')
  await page.evaluate(() => {
    // whoever saves looks at the vault, and so does every window once the disk was written. The second look takes longer
    const { list } = standIn.vault
    standIn.vault.list = async () => {
      standIn.vault.list = () => new Promise((done) => setTimeout(() => done(list()), 300))
      standIn.tell()
      return list()
    }
    const titles = new Set<string>()
    const look = () => {
      titles.add([...document.querySelectorAll('h1')].at(-1)!.textContent!)
      document.body.dataset.titles = [...titles].join()
    }
    // also what shows for less than a frame
    new MutationObserver(look).observe(document.body, { childList: true, characterData: true, subtree: true })
  })
  await press(page, 'Save')
  await expect(title(page)).toHaveText('View login')
  await expect(page.locator('body')).toHaveAttribute('data-titles', /View login/)
  await expect(page.locator('body'), 'not the list in between').not.toHaveAttribute('data-titles', /Vault/)
})

test('an edit that was left goes on, whatever else is edited meanwhile', async ({ page }) => {
  const bank = page.getByRole('button', { name: 'Bank 40291177', exact: true })
  await stand(page, '/?tab')
  await choose(page, 'Add', 'Login')
  await page.keyboard.type('Swimming pool')
  await page.goBack()
  for (const way of ['Cancel', 'Save']) {
    await bank.click()
    await press(page, 'Edit')
    await fill(page, 'Password', 'half of a new one')
    await page.goBack()
    await press(page, 'Edit')
    await expect(field(page, 'Password')).toHaveValue('half of a new one')
    await press(page, way)
    await expect(title(page)).toHaveText('View login')
    await press(page, 'Back')
    await choose(page, 'Add', 'Login')
    await expect(field(page, 'Item name'), `after ${way}`).toHaveValue('Swimming pool')
    await page.goBack()
  }
  await bank.click()
  await press(page, 'Edit')
  await expect(field(page, 'Password')).toHaveValue('half of a new one')

  // the popup leaves another one while this tab is open
  await page.evaluate(() => {
    const login = { type: 'login', name: 'Bakery', sites: [], parts: {}, lines: [] }
    void chrome.storage.session.get<{ draft: object[] }>().then(({ draft }) => chrome.storage.session.set({ draft: [...draft, { id: 'bakery', before: login, after: login }] }))
  })
  await fill(page, 'Username', 'ada')
  const names = () => page.evaluate(async () => (await chrome.storage.session.get<{ draft: { after: { name: string } }[] }>()).draft.map(({ after }) => after.name))
  await expect.poll(names).toEqual(['Swimming pool', 'Bakery', 'Bank'])
})

test('an edit goes on when its login is deleted meanwhile, and saving brings it back', async ({ page }) => {
  await stand(page, '/?tab')
  await page.getByRole('button', { name: 'Shop ada', exact: true }).click()
  await press(page, 'Edit')
  await fill(page, 'Password', 'q8Xw-new-3Lm!')
  await page.evaluate(async () => {
    await standIn.vault.remove('shop')
    standIn.tell()
    await new Promise((done) => setTimeout(done, 200))
  })
  await press(page, 'Save')
  await expect(title(page)).toHaveText('View login')
  await press(page, 'Show, Password')
  await expect(page.locator('main')).toContainText('q8Xw-new-3Lm!')
})

test('a late answer of FKN leaves alone what somebody types meanwhile', async ({ page }) => {
  await share(page)
  await page.evaluate(() => {
    standIn.vault.lock()
    standIn.tell()
  })
  await hold(page)
  await unlock(page, 'not this one')
  await expect(page.getByRole('alert')).toHaveText('Wrong password')
  await expect(field(page, 'Main password')).toBeFocused()
  await page.keyboard.type('seven')
  await expect(field(page, 'Main password'), 'what was wrong is typed over').toHaveValue('seven')
  await answer(page)
  await expect(page.getByRole('alert')).toHaveText(/It was set on/)
  await page.keyboard.type(' small')
  await expect(field(page, 'Main password')).toHaveValue('seven small')
})

test('a new device opens the vault of the account', async ({ page }) => {
  await page.goto('/?tab')
  await press(page, 'Agree')
  await press(page, 'Open my vault')
  await page.evaluate(() => void (standIn.whyThen = 'signed out'))
  await press(page, 'Sign in to FKN')
  await expect(title(page), 'the person closed it').toHaveText('Open my vault')
  await page.evaluate(() => void (standIn.whyThen = undefined))
  await press(page, 'Sign in to FKN')
  await expect(page.getByRole('alert')).toHaveText('No vault in this account')
  await putOther(page, 'Bakery')
  await press(page, 'Sign in to FKN')
  await fill(page, 'Main password', PASSWORD)
  await press(page, 'Open')
  await expect(page.getByRole('alert')).toHaveText(WRONG)
  await fill(page, 'Main password', OTHER)
  await press(page, 'Open')
  const steps = page.locator('.lines li')
  await expect(steps).toHaveText(["Turn off Chrome's password saving", 'Pin Vault', 'Import from Bitwarden or a browser'])
  expect(await writes(page)).toBe(0)
  await press(page, 'Import from Bitwarden or a browser')
  await page.locator('input[type=file]').setInputFiles({ name: 'chrome.csv', mimeType: 'text/csv', buffer: Buffer.from('name,url,username,password\nShop,https://shop.example,me,pw') })
  await press(page, 'Import')
  await press(page, 'Done')
  await expect(steps, 'what is left of them').toHaveCount(3)
  await press(page, 'Done')
  await expect(names(page)).toHaveText(['Bakery', 'Shop'])
  await expect.poll(() => writes(page)).toBe(1)
  await page.evaluate(() => standIn.tell())
  await saysOfFkn(page, 'Synced')
})

test('a locked device cannot tell that another vault took its place at FKN, and never says that it stays there', async ({ page }) => {
  await share(page)
  await page.evaluate(() => standIn.vault.lock())
  await putOther(page, 'Bakery')
  await page.evaluate(() => standIn.tell())
  await press(page, 'Remove from this device')
  await expect(dialog(page)).toContainText('Not synced yet. This may be the only copy.')
})

// Firefox gives nobody a way to FKN once somebody took back that anything may leave, and then it looks as if they were signed out
for (const why of ['silent', 'signed out'] as const) {
  test(`whoever removes a vault leaves their account at FKN, and hears when that did not work: ${why}`, async ({ page }) => {
    await share(page)
    await fknIs(page, why)
    await open(page, 'Settings', 'Account security')
    await press(page, 'Remove from this device')
    await press(page, 'Remove')
    await expect(page.locator('.toast')).toHaveText('Still signed in to FKN')
    await expect(page.getByRole('button', { name: 'Agree' }), 'the vault is gone all the same').toBeVisible()
  })
}

test('it says that it signs out for as long as that takes, and whoever goes on meanwhile stays there', async ({ page }) => {
  await share(page)
  await open(page, 'Settings', 'Account security')
  await press(page, 'Remove from this device')
  await expect(dialog(page)).toContainText('The vault stays at FKN.')
  await hold(page)
  const said = await dialog(page).evaluateHandle((own) => {
    const said = [own.querySelector('p')!.innerText]
    const hear = () => void (said.at(-1) !== own.querySelector('p')!.innerText && said.push(own.querySelector('p')!.innerText))
    new MutationObserver(hear).observe(own, { subtree: true, childList: true, characterData: true })
    // another window has looked again before this one hears that the vault is gone, as with the background
    const { forget, signOut } = standIn.vault
    standIn.vault.forget = async () => {
      const isSignedIn = await forget()
      standIn.tell()
      await new Promise((done) => setTimeout(done, 300))
      return isSignedIn
    }
    // it looks at the vault once more after that
    standIn.vault.signOut = () => signOut().finally(() => setTimeout(async () => (await standIn.vault.status(), dispatchEvent(new Event('left')))))
    return said
  })
  await press(page, 'Remove')
  await expect(dialog(page)).toContainText('Signing out of FKN')
  await page.evaluate(() => standIn.tell())
  await page.keyboard.press('Escape')
  await press(page, 'Agree')
  expect(await said.jsonValue(), 'nothing else in between').toEqual(['The vault stays at FKN.', 'Signing out of FKN'])
  await press(page, 'Create a vault')
  await fill(page, 'Main password', PASSWORD)
  await page.evaluate(() => new Promise((done) => {
    addEventListener('left', done, { once: true })
    dispatchEvent(new Event('answer'))
  }))
  expect((await calls(page)).at(-1)).toEqual(['signOut'])
  await expect(field(page, 'Main password')).toHaveValue(PASSWORD)
})

test('they leave it as well when their vault never got there', async ({ page }) => {
  await stand(page, '/?tab')
  await open(page, 'Settings', 'Vault', 'Sync')
  await press(page, 'Sign in to FKN')
  await expect(line(page)).toHaveText('No vault in this account')
  await press(page, 'Not now')
  await open(page, 'Settings', 'Account security')
  await press(page, 'Remove from this device')
  await expect(dialog(page)).toContainText('The vault is only on this device. It will be gone.')
  await press(page, 'Remove')
  await expect(page.getByRole('button', { name: 'Agree' })).toBeVisible()
  expect(await calls(page)).toEqual([['signIn'], ['signOut']])
})

test('FKN hears nothing of a vault that never was there', async ({ page }) => {
  await stand(page, '/?tab')
  await fknIs(page)
  await open(page, 'Settings', 'Account security')
  await press(page, 'Remove from this device')
  await press(page, 'Remove')
  await expect(page.getByRole('button', { name: 'Agree' })).toBeVisible()
  expect(await calls(page)).toEqual([])
})

test('a change since the last sync counts before a vault is removed, though that one went well', async ({ page }) => {
  await share(page)
  await hold(page)
  await page.evaluate(async () => {
    await standIn.vault.set('shop', { username: 'ada@work.example' })
    standIn.vault.sync = async () => {
      throw new Error('no disk')
    }
    standIn.tell()
  })
  await open(page, 'Settings', 'Account security')
  await press(page, 'Remove from this device')
  await expect(dialog(page)).toContainText('Not synced yet. This may be the only copy.')
})

test('no outcome from before says that the vault stays at FKN', async ({ page }) => {
  await share(page)
  await putOther(page, 'Bakery')
  await page.evaluate(() => {
    standIn.mine.fkn.look = async () => {
      throw new Error('no disk')
    }
  })
  await open(page, 'Settings', 'Account security')
  await press(page, 'Remove from this device')
  await expect(dialog(page)).toContainText('This may be the only copy.')
})

test('it sends what waits before it says what is lost', async ({ page }) => {
  await share(page)
  await page.evaluate(async () => {
    standIn.why = 'silent'
    await standIn.vault.set('shop', { username: 'ada@work.example' })
    standIn.tell()
  })
  await open(page, 'Settings', 'Account security')
  for (const [why, words] of [['silent', 'FKN was not reached'], ['shut', 'FKN is locked'], ['signed out', 'Signed out of FKN']] as const) {
    await fknIs(page, why)
    await press(page, 'Remove from this device')
    await expect(dialog(page), 'nobody knows what is there').toContainText(`${words}. This may be the only copy.`)
    await press(page, 'Cancel')
  }
  await fknIs(page)
  await hold(page)
  await press(page, 'Remove from this device')
  await expect(dialog(page)).toContainText('Not synced yet')
  await page.getByRole('button', { name: 'Remove', exact: true }).click({ force: true })
  await answer(page)
  await expect(dialog(page), 'nothing was removed before').toContainText('The vault stays at FKN.')
  expect(await writes(page)).toBe(2)
  await page.evaluate(() => {
    const { forget } = standIn.vault
    standIn.vault.forget = async () => {
      standIn.vault.forget = forget
      throw new Error('no disk')
    }
  })
  await press(page, 'Remove')
  await expect(dialog(page)).toContainText('Not saved')
  expect(await calls(page)).toEqual([['signIn']])
  await press(page, 'Remove')
  await expect(page.getByRole('button', { name: 'Agree' }), 'as it was after installing').toBeVisible()
  expect(await calls(page), 'and nobody can go on with their account').toEqual([['signIn'], ['signOut']])
})

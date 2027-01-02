import { expect, test } from '@playwright/test'

import { inBoth, PASSWORD } from './rig'

inBoth((rig) => {
  // in a tab the page has the size of the tab. Only the browser's own popup takes its size from the page
  test('the popup is as wide as it asks to be', async () => {
    const { ask, popup } = rig()
    const isWhole = async (words: string) => {
      await popup.open()
      await expect.poll(popup.text).toContain(words)
      await expect.poll(() => popup.evaluate('[view.innerWidth, view.document.documentElement.scrollWidth]')).toEqual([480, 480])
      await popup.close()
      await expect.poll(popup.isOpen).toBe(false)
    }
    await isWhole('Create a vault')
    await ask('create', PASSWORD)
    await isWhole('Your vault is empty')
    await ask('lock')
    await isWhole('Unlock')
  })
})

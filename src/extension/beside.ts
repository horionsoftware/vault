import type { Page } from '../screens/host'
import { background } from './host'
import { placeOf } from './near'

/** The web page in a tab. A popup that `stays` does so after a fill, too. */
export const beside = async ({ id, url, windowId }: Partial<chrome.tabs.Tab> = {}, stays = false): Promise<Page | undefined> => {
  if (!id || !/^https?:/.test(url ?? '')) return undefined
  // a page that is busy with itself does not hold up the popup
  const late = new Promise<undefined>((done) => setTimeout(done, 1000))
  const { href = url!, kinds = [] } = (await Promise.race([background.beside(id).catch(() => undefined), late])) ?? {}
  return {
    ...placeOf(href),
    kinds,
    fill: async (item, given) => {
      const isFilled = await background.fill(id, item, given)
      if (isFilled === true && !stays) close()
      return isFilled
    },
    // only then, since the popup has to open quickly
    scan: async () => (await import('./scan')).scan(windowId!),
  }
}

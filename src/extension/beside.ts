import type { Page } from '../screens/host'
import { background } from './host'
import { placeOf } from './near'

/** The web page in a tab. A popup that `stays` does so after a fill, too. */
export const beside = ({ id, url, windowId }: Partial<chrome.tabs.Tab> = {}, stays = false): Page | undefined => {
  if (!id || !/^https?:/.test(url ?? '')) return undefined
  return {
    ...placeOf(url!),
    kinds: () => {
      // a page that is busy with itself may never answer
      const late = new Promise<string[]>((done) => setTimeout(done, 1000, []))
      return Promise.race([background.kinds(id).catch(() => []), late])
    },
    fill: async (item, given) => {
      const isFilled = await background.fill(id, item, given)
      if (isFilled === true && !stays) close()
      return isFilled
    },
    // only then, since the popup has to open quickly
    scan: async () => (await import('./scan')).scan(windowId!),
  }
}

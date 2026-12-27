import { lockKey, random, stretch, unlockKey } from '../vault/file'
import type { Vault } from '../vault/vault'

const TRIES = 5

/** The vault's key, locked with the PIN. In memory alone, so the next start of the browser asks for the main password. */
type Kept = { length: number, salt: string, locked: string, wrong: number }

export const startPin = (vault: Pick<Vault, 'key' | 'unlock'>) => {
  const read = async () => (await chrome.storage.session.get<{ pin?: Kept }>('pin')).pin
  const write = (pin?: Kept) => (pin ? chrome.storage.session.set({ pin }) : chrome.storage.session.remove('pin'))
  return {
    /** How long it is, so that its last letter opens the vault. */
    length: async () => (await read())?.length,
    set: async (pin?: string) => {
      const salt = random(16)
      await write(pin ? { length: pin.length, salt: salt.toHex(), locked: (await lockKey(vault.key()!, stretch(pin, salt))).toHex(), wrong: 0 } : undefined)
    },
    /** Answers whether it opened the vault. The fifth wrong one is the last. */
    open: (pin: string) => navigator.locks.request('pin', async () => {
      const kept = await read()
      if (!kept) return false
      // counted before it is tried, so that nobody gets more of them by closing the popup in time
      const wrong = kept.wrong + 1
      await write(wrong < TRIES ? { ...kept, wrong } : undefined)
      try {
        await vault.unlock(await unlockKey(Uint8Array.fromHex(kept.locked), stretch(pin, Uint8Array.fromHex(kept.salt))))
      } catch {
        return false
      }
      await write({ ...kept, wrong: 0 })
      return true
    }),
  }
}

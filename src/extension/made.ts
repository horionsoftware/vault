import type { Memory } from '../vault/device'
import { alone } from '../vault/disk'
import { encode, lockKey, unlockKey } from '../vault/file'
import type { Vault } from '../vault/vault'

/**
 * The generator's history, with what somebody took from it in a private window. That is not written to the disk. It waits in the memory of the browser until
 * that closes or updates the extension, locked with the vault's key as all the rest is.
 */
export const startMade = (vault: Pick<Vault, 'key' | 'memory' | 'remember' | 'keepMade'>) => {
  const read = async (): Promise<Memory['made']> => {
    const { made } = await chrome.storage.session.get<{ made?: string }>('made')
    // another vault can be in the place of the one that it was made in
    const text = made && (await unlockKey(Uint8Array.fromHex(made), vault.key()!).catch(() => undefined))
    return text ? JSON.parse(new TextDecoder().decode(text)) : []
  }
  return {
    memory: async () => {
      const memory = await vault.memory()
      return { ...memory, made: [...(await read()), ...memory.made].sort((one, other) => other.at - one.at) }
    },
    remember: async (change: Partial<Memory>) => {
      if (change.made) await chrome.storage.session.remove('made')
      await vault.remember(change)
    },
    keepMade: async (value: string, isPrivate = false) => {
      if (!isPrivate) return vault.keepMade(value)
      await alone(async () => {
        const made = encode(JSON.stringify([{ value, at: Date.now() }, ...(await read())]))
        await chrome.storage.session.set({ made: (await lockKey(made, vault.key()!)).toHex() })
      })
    },
  }
}
export type Made = ReturnType<typeof startMade>

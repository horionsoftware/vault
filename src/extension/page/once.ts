declare global {
  var isHere: true | undefined
}

/**
 * Chrome gives this script once more to the tabs that it brings back after an update of its own, and two of them in one page take each other's keys. What
 * comes after an update of Vault runs in a world of its own, and finds nothing here.
 */
if (globalThis.isHere) throw Error('Vault is in this page already')
globalThis.isHere = true

export {}

/** Vault's mark on a field of 512 by 512, each shape with its colour. The files in `src/site/public` and `src/extension/public` are the same. */
export const MARK: [d: string, fill: string][] = [
  ['M88 440h88v40a16 16 0 0 1-16 16h-56a16 16 0 0 1-16-16zm248 0h88v40a16 16 0 0 1-16 16h-56a16 16 0 0 1-16-16z', '#15181c'],
  ['M100 16h312a84 84 0 0 1 84 84v272a84 84 0 0 1-84 84H100a84 84 0 0 1-84-84V100a84 84 0 0 1 84-84z', '#15181c'],
  ['M36 134h44v68H36zm0 136h44v68H36z', '#eceef1'],
  ['M110 50h294a58 58 0 0 1 58 58v256a58 58 0 0 1-58 58H110a58 58 0 0 1-58-58V108a58 58 0 0 1 58-58zm0 28a30 30 0 0 0-30 30v256a30 30 0 0 0 30 30h294a30 30 0 0 0 30-30V108a30 30 0 0 0-30-30z', '#eceef1'],
  ['M235.9 100.1l110 190.4H212l-21 36.3 218.7-.1L279 100z', '#f9aa40'],
  ['M235.9 100L105 326.8l21.5 37.3 109-188.7 66.5 115.1h43.9z', '#4572b5'],
  ['M235.5 175.4l21.5 37.3-65.9 114.1h218.7l-21.5 37.3H126.5z', '#51bb8d'],
]
/** The same while the vault is locked, for an icon that is too small for more. */
export const SHUT: typeof MARK = [
  ['M100 16h312a84 84 0 0 1 84 84v312a84 84 0 0 1-84 84H100a84 84 0 0 1-84-84V100a84 84 0 0 1 84-84z', '#15181c'],
  ['M170 226v-46a86 86 0 0 1 172 0v46h22v170H148V226zm44 0h84v-46a42 42 0 0 0-84 0z', '#eceef1'],
]

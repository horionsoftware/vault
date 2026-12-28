import { decodeQRBatch } from 'qr/decode.js'

import { code } from '../vault/code'

/** How much of the page the reader gets at once. It takes no picture that is wider or higher than twice this. */
const PART = 2048

/**
 * The key for verification codes that a QR code in the tab in front has, if there is one, as an `otpauth://` address. Throws when the browser gives no
 * picture of the page.
 */
export const scan = async (windowId: number) => {
  const picture = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' })
  const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(picture.split(',')[1]!)]))
  // each part begins in the middle of the one before, so that none of them cuts a code in two that the other one cuts as well
  const starts = (length: number) => Array.from({ length: Math.max(1, Math.ceil(length / PART * 2) - 1) }, (_, at) => at * PART / 2)
  for (const y of starts(bitmap.height)) {
    for (const x of starts(bitmap.width)) {
      // at twice its size: at its own the reader overlooks one in four, and most of the small ones
      const [width, height] = [Math.min(PART, bitmap.width - x) * 2, Math.min(PART, bitmap.height - y) * 2]
      const pen = new OffscreenCanvas(width, height).getContext('2d')!
      pen.drawImage(bitmap, -2 * x, -2 * y, bitmap.width * 2, bitmap.height * 2)
      const [found] = await decodeQRBatch([pen.getImageData(0, 0, width, height)], { maxSize: { width, height } })
      // beside the key there can be one that leads to an app
      for (const text of found!) if (typeof text === 'string' && /^otpauth:/i.test(text) && (await code(text).catch(() => undefined))) return text
    }
  }
}

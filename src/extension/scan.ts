import decode from 'qr/decode.js'

/** What the QR code says that is to see in the tab in front, if there is one. Throws when the browser gives no picture of it. */
export const scan = async (windowId: number) => {
  const picture = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' })
  const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(picture.split(',')[1]!)]))
  // it overlooks most of the small ones at their own size
  for (const times of [1, 2]) {
    const [width, height] = [bitmap.width * times, bitmap.height * times]
    const pen = new OffscreenCanvas(width, height).getContext('2d')!
    pen.drawImage(bitmap, 0, 0, width, height)
    try {
      return decode(pen.getImageData(0, 0, width, height))
    } catch {
      // none
    }
  }
}

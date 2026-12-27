import { use } from './clipboard'

// the document that Chrome's background needs for the clipboard
chrome.runtime.onMessage.addListener((message: { clipboard?: 'copy' | 'paste', text?: string }, _, answer) => {
  if (message.clipboard) answer(use(message.clipboard, message.text))
})

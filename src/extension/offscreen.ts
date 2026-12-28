import { use } from './clipboard'

// the document that Chrome's background needs for the clipboard
chrome.runtime.onMessage.addListener(({ clipboard, text }: { clipboard?: 'copy' | 'paste', text?: string }, _, answer) => {
  if (!clipboard) return
  if (clipboard === 'copy') use('copy', text)
  // after a copy as well. This document is closed next, and in one of 1,200 cases what it copied was lost with it (Chrome 159). Reading waits until it is there
  answer(use('paste'))
})

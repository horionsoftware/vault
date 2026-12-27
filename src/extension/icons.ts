/** The icon that this browser has of a website, so nobody is asked for it. */
export const iconOf = import.meta.env.MODE === 'firefox' ? undefined : (address: string) => chrome.runtime.getURL(`/_favicon/?${new URLSearchParams({ pageUrl: address, size: '32' })}`)

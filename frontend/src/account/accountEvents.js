// A single channel per document prevents the sender from handling its own signal.
const name = 'surf.dashboard.events.v1'
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(name)

export function notifyTabs(type) {
  if (channel) {
    channel.postMessage(type)
    return
  }
  try {
    localStorage.setItem(name, type)
    localStorage.removeItem(name)
  } catch { /* Storage can be disabled. Authenticated requests still check the session. */ }
}

export function listenToTabs(listener) {
  if (channel) {
    const receive = event => listener(event.data)
    channel.addEventListener('message', receive)
    return () => channel.removeEventListener('message', receive)
  }
  const receive = event => {
    if (event.key === name && event.newValue) listener(event.newValue)
  }
  window.addEventListener('storage', receive)
  return () => window.removeEventListener('storage', receive)
}

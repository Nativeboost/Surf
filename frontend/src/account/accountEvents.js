// BroadcastChannel delivers to other channel objects. One per document keeps
// a tab from handling its own sign-in or invalidation signal.
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('surf.dashboard.events.v1')

export function notifyTabs(type) {
  channel?.postMessage(type)
}

export function listenToTabs(listener) {
  const receive = event => listener(event.data)
  channel?.addEventListener('message', receive)
  return () => channel?.removeEventListener('message', receive)
}

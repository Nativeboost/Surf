import { useSyncExternalStore } from 'react'

// Keep a tab-local fallback across route changes if storage is blocked.
const overrides = new Map()
function subscribe(refresh) {
  window.addEventListener('storage', refresh)
  window.addEventListener('surf:preferences', refresh)
  return () => {
    window.removeEventListener('storage', refresh)
    window.removeEventListener('surf:preferences', refresh)
  }
}

function useHidden(key) {
  const hidden = useSyncExternalStore(subscribe, () => {
    if (overrides.has(key)) return overrides.get(key)
    try { return localStorage.getItem(key) === '1' }
    catch { return false }
  }, () => false)

  function update(value) {
    try {
      if (value) localStorage.setItem(key, '1')
      else localStorage.removeItem(key)
      overrides.delete(key)
    } catch { overrides.set(key, value) }
    window.dispatchEvent(new Event('surf:preferences'))
  }

  return [hidden, update]
}

export function useCardOffer(userId) {
  const [hidden, setHidden] = useHidden('surf.cardOffer.hidden.' + userId)
  return [!hidden, visible => setHidden(!visible)]
}

export function useBalancePrivacy(userId) {
  return useHidden('surf.balances.hidden.' + userId)
}

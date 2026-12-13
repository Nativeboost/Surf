import { useState } from 'react'

export function useCardOffer(userId) {
  const key = 'surf.cardOffer.hidden.' + userId
  const [visible, setVisible] = useState(() => {
    try { return localStorage.getItem(key) !== '1' }
    catch { return true }
  })

  function updateVisible(value) {
    setVisible(value)
    try {
      if (value) localStorage.removeItem(key)
      else localStorage.setItem(key, '1')
    } catch { /* Keep the preference in memory when storage is unavailable. */ }
  }

  return [visible, updateVisible]
}

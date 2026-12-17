import { useEffect, useRef, useState } from 'react'

// Backgrounds cannot use native loading="lazy". Fetch before the section
// enters view and never unload it when the visitor scrolls back up.
export default function useNearbyArtwork() {
  const ref = useRef(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!window.IntersectionObserver) {
      setReady(true)
      return
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      setReady(true)
    }, { rootMargin: '900px 0px' })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return [ref, ready]
}

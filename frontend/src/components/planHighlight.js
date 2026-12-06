const pointer = '(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)'

export function highlightPlan(event) {
  if (event.pointerType === 'touch' || !window.matchMedia(pointer).matches) return
  const tile = event.currentTarget
  const rect = tile.getBoundingClientRect()
  tile.style.setProperty('--surf-light-x', (event.clientX - rect.left) + 'px')
  tile.style.setProperty('--surf-light-y', (event.clientY - rect.top) + 'px')
}

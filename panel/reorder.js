// Pointer capture keeps a drag inside the panel. The DOM never changes until a
// valid drop, so Esc, a stale list or a release outside the group cancels it.
export function enableReorder(list, selector, move) {
  let drag, marker, frame

  function rows() {
    return [...list.querySelectorAll(selector)]
  }

  list.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    const grip = event.target.closest('.grip:enabled')
    if (!grip || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    if (drag) return
    const items = rows()
    const from = items.indexOf(grip.closest(selector))
    const to = { ArrowUp: from - 1, ArrowDown: from + 1, Home: 0, End: items.length - 1 }[event.key]
    if (from >= 0 && to >= 0 && to < items.length && from !== to) move(from, to)
  })

  function clearMarker() {
    marker?.classList.remove('drop-before', 'drop-after')
    marker = null
  }

  function destination() {
    const { x, y, items, from } = drag
    const row = document.elementFromPoint(x, y)?.closest(selector)
    const index = items.indexOf(row)
    if (index < 0 || index === from) return -1
    const box = row.getBoundingClientRect()
    const below = y >= box.top + box.height / 2
    const to = index + Number(below) - Number(index > from)
    if (to === from) return -1
    marker = row
    row.classList.add(below ? 'drop-after' : 'drop-before')
    return to
  }

  function preview() {
    cancelAnimationFrame(frame)
    clearMarker()
    if (!drag.grip.isConnected) return cancel()
    destination()
    const { x, y } = drag
    const rect = list.getBoundingClientRect()
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return
    const speed = y < rect.top + 24 ? -7 : y > rect.bottom - 24 ? 7 : 0
    if (!speed) return
    const before = list.scrollTop
    list.scrollTop += speed
    if (before !== list.scrollTop) frame = requestAnimationFrame(preview)
  }

  function escape(event) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    cancel()
  }

  function cancel() {
    if (!drag) return
    const { items, from } = drag
    drag = null
    cancelAnimationFrame(frame)
    clearMarker()
    items[from].classList.remove('moving')
    document.removeEventListener('keydown', escape, true)
    window.removeEventListener('blur', cancel)
    // The browser releases capture on pointerup or pointercancel. Releasing
    // early on Esc lets the trailing click open the prompt under the pointer.
  }

  list.addEventListener('pointerdown', event => {
    const grip = event.target.closest('.grip:enabled')
    if (!grip || event.button !== 0 || !event.isPrimary) return
    const items = rows()
    const from = items.indexOf(grip.closest(selector))
    if (from < 0 || items.length < 2) return
    event.preventDefault()
    cancel()
    grip.focus({ preventScroll: true })
    grip.setPointerCapture(event.pointerId)
    drag = { grip, id: event.pointerId, from, items }
    items[from].classList.add('moving')
    document.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancel)
  })
  list.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return
    drag.x = event.clientX
    drag.y = event.clientY
    preview()
  })
  list.addEventListener('pointerup', event => {
    if (event.pointerId !== drag?.id) return
    const { from, items } = drag
    drag.x = event.clientX
    drag.y = event.clientY
    clearMarker()
    const to = destination()
    cancel()
    if (to >= 0 && items.every(row => row.isConnected)) move(from, to)
  })
  for (const type of ['pointercancel', 'lostpointercapture']) {
    list.addEventListener(type, event => {
      if (event.pointerId === drag?.id) cancel()
    })
  }
  return cancel
}

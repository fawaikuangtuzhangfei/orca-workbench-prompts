// Rows remain in order so DOM indices also index the full ranked result set.
// Never replace existing buttons while appending more rows under the pointer.
const BATCH = 64

/** @param {HTMLElement} list */
export function createBatch(list) {
  let total = 0
  /** @type {(index: number) => HTMLElement} */
  let rowAt

  function clear() {
    total = 0
    rowAt = undefined
  }

  /** @param {number} count */
  function ensure(count) {
    const end = Math.min(count, total)
    const start = list.childElementCount
    if (start >= end) return
    const rows = document.createDocumentFragment()
    for (let index = start; index < end; index++) rows.append(rowAt(index))
    list.append(rows)
  }

  // Rows have variable heights. Fill tall panes and allow restoring a scroll
  // offset that the browser would otherwise clamp to the first batch.
  function fill(top) {
    if (list.childElementCount >= total || !list.clientHeight) return
    const bottom = top + list.clientHeight + 200
    while (list.childElementCount < total && list.scrollHeight <= bottom) {
      ensure(list.childElementCount + BATCH)
    }
  }

  function restore(top) {
    fill(top)
    list.scrollTop = top
  }

  /** @param {number} size @param {(index: number) => HTMLElement} build */
  function reset(size, build, minimum = 0) {
    total = size
    rowAt = build
    list.replaceChildren()
    ensure(Math.max(BATCH, minimum))
    restore(0)
  }

  const extend = () => fill(list.scrollTop)
  list.addEventListener('scroll', extend)
  new ResizeObserver(extend).observe(list)
  list.addEventListener('focusin', event => {
    if (event.target instanceof Node && list.lastElementChild?.contains(event.target)) {
      ensure(list.childElementCount + BATCH)
    }
  })
  return { reset, ensure, restore, clear }
}

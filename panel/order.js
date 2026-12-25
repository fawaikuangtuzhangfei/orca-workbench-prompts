/** @typedef {import('./model.js').Prompt} Prompt */

/** @param {unknown} saved @param {string[]} tags @returns {string[]} */
export function reconcileTags(saved, tags) {
  /** @type {Map<string, string>} */
  const remaining = new Map()
  for (const tag of tags) {
    const key = tag.toLowerCase()
    if (tag && !remaining.has(key)) remaining.set(key, tag)
  }

  const ordered = []
  if (Array.isArray(saved)) {
    for (const name of saved) {
      if (typeof name !== 'string') continue
      const key = name.toLowerCase()
      const tag = remaining.get(key)
      if (tag === undefined) continue
      ordered.push(tag)
      remaining.delete(key)
    }
  }
  return ordered.concat([...remaining.values()])
}

/** @param {unknown} saved @param {number[]} ids @returns {number[]} */
export function reconcilePins(saved, ids) {
  const remaining = new Set(ids)
  const ordered = []
  if (Array.isArray(saved)) {
    for (const id of saved) {
      if (typeof id === 'number' && remaining.delete(id)) ordered.push(id)
    }
  }
  return ordered.concat([...remaining])
}

/** @param {Prompt[]} items @param {number[]} ids @returns {Prompt[]} */
export function orderPinned(items, ids) {
  /** @type {Map<number, Prompt>} */
  const pins = new Map()
  const others = []
  for (const item of items) {
    if (item.pinned) pins.set(item.id, item)
    else others.push(item)
  }

  const ordered = []
  for (const id of ids) {
    const item = pins.get(id)
    if (!item) continue
    ordered.push(item)
    pins.delete(id)
  }
  return ordered.concat([...pins.values()], others)
}

/**
 * Moves a visible item to the requested final index, preserving hidden slots.
 * @template {number | string} T
 * @param {T[]} order
 * @param {T[]} visible
 * @param {number} from
 * @param {number} to
 * @returns {T[]}
 */
export function moveVisible(order, visible, from, to) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from === to ||
    from < 0 || from >= visible.length || to < 0 || to >= visible.length) return order

  const shown = new Set(visible)
  const projection = order.filter(id => shown.has(id))
  if (new Set(order).size !== order.length || projection.length !== visible.length ||
    !projection.every((id, i) => id === visible[i])) return order

  const moved = [...visible]
  const [item] = moved.splice(from, 1)
  moved.splice(to, 0, item)
  let index = 0
  return order.map(id => shown.has(id) ? moved[index++] : id)
}

/** @param {number[]} order @param {number} id @param {number} slot @returns {number[]} */
export function restoreSlot(order, id, slot) {
  const from = order.indexOf(id)
  if (from < 0 || !Number.isInteger(slot)) return order
  const to = Math.min(Math.max(slot, 0), order.length - 1)
  if (from === to) return order

  const restored = [...order]
  restored.splice(from, 1)
  restored.splice(to, 0, id)
  return restored
}

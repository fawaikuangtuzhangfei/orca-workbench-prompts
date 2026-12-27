import { t } from './i18n.js'
import { withWriter } from './storage.js'

/** @typedef {Pick<import('./storage.js').StorageBridge, 'get' | 'set' | 'keys' | 'onDidChange'>} PreferenceStorage */

// Orca can return null on a failed read. Preferences are only ever created
// for an existing library. A blank key listing cannot authorize a first write.
/** @param {PreferenceStorage} storage @param {string} key */
export function preferenceReader(storage, key) {
  let known = false
  return async (writing = false) => {
    const saved = await storage.get(key)
    if (saved === undefined) throw new Error()
    if (saved === null) {
      if (known) throw new Error()
      const keys = await storage.keys()
      known ||= keys.includes(key)
      if (known || (writing && !keys.includes('library'))) throw new Error()
    } else {
      known = true
    }
    return saved
  }
}

/** @param {unknown[]} a @param {unknown[]} b */
const same = (a, b) => a.length === b.length && a.every((item, i) => item === b[i])

// Tags are case-insensitive. A different first spelling after a copy changes
// the label, but it doesn't change the saved positions.
/** @param {unknown} item */
const identity = item => typeof item === 'string' ? item.toLowerCase() : item

// Move only the slots that changed in this panel. A move through a filtered
// list can touch nonadjacent slots. Conflicting moves never get a partial save.
/** @template T @param {T[]} base @param {T[]} desired @param {T[]} latest */
function merge(base, desired, latest) {
  const next = [...latest]
  for (let i = 0; i < base.length; i++) {
    if (identity(desired[i]) === identity(base[i])) continue
    if (identity(latest[i]) !== identity(base[i]) &&
        identity(latest[i]) !== identity(desired[i])) return null
    next[i] = desired[i]
  }
  return next
}

// An order notification can arrive before the library that adds its members.
// Preserve such slots until this panel has actually observed their removal.
/** @template T @param {T[]} saved @param {T[]} next @param {Set<unknown>} removed */
function retainHidden(saved, next, removed) {
  const visible = new Set(next.map(identity))
  const seen = new Set()
  const result = []
  let i = 0
  for (const entry of saved) {
    const id = identity(entry)
    if (seen.has(id) || removed.has(id)) continue
    seen.add(id)
    result.push(visible.has(id) ? next[i++] : entry)
  }
  return result.concat(next.slice(i))
}

/**
 * @template {string | number} T
 * @param {PreferenceStorage} storage
 * @param {string} key
 * @param {(saved: unknown, live: T[]) => T[]} reconcile
 * @param {() => void} onChange
 * @param {(message?: string) => void} onError
 * @param {() => Promise<boolean>} [isLibraryCurrent]
 */
export function orderPreference(storage, key, reconcile, onChange, onError, isLibraryCurrent = async () => true) {
  const read = preferenceReader(storage, key)
  // Base tracks the displayed order before optimistic moves. Both arrays
  // always describe the same live membership, even during a delete/undo.
  /** @type {T[]} */
  let base = []
  let current = base
  const removed = new Set()
  let ready = false, pendingRead = false, readable = true, unsaved = false
  let queue = Promise.resolve(), revision = 0

  /** @param {(version: number) => Promise<void>} operation */
  function enqueue(operation) {
    const version = revision
    queue = queue.then(async () => {
      if (version === revision) await operation(version)
    }).catch(() => {
      if (version !== revision) return
      // Roll back a rejected move. The original grip must still be able to
      // move in the same direction when the user retries.
      if (unsaved) accept(base)
      onError()
    })
  }

  async function load() {
    try {
      const saved = await read()
      if (Array.isArray(saved)) current = base = saved
      else if (saved != null) readable = false
    } catch {
      // Don't overwrite an unread preference with an automatically seeded one.
      readable = false
      onError()
    }
  }

  /** @param {T[]} next */
  function accept(next) {
    readable = true
    unsaved = false
    base = next
    if (!same(next, current)) {
      current = next
      onChange()
    }
  }

  /** @param {number} version */
  async function refresh(version) {
    pendingRead = false
    const saved = await read()
    if (revision !== version || pendingRead || (saved != null && !Array.isArray(saved))) return
    accept(reconcile(saved, base))
  }

  /** @param {T[]} stored */
  async function publish(stored) {
    // Leave space for the envelope in the host's 64 KiB frame messages.
    if (new TextEncoder().encode(JSON.stringify(stored)).length > 56 * 1024) throw new Error()
    try {
      await storage.set(key, stored)
    } catch (error) {
      // The host can commit the order but lose its acknowledgement.
      const actual = await read()
      if (!Array.isArray(actual) || !same(actual, stored)) throw error
    }
  }

  // Delete and undo need an authoritative slot, even before remote order
  // notifications arrive. Acquire the preference lock before the library
  // queue, just as save() does for its membership check.
  /** @template R @param {(getOrder: () => Promise<T[]>, stage: (next: T[]) => Promise<void>) => Promise<R>} operation */
  function withOrder(operation) {
    return withWriter(async () => {
      let order, staged
      async function getOrder() {
        const saved = await read(true).catch(() => undefined)
        if (saved !== null && !Array.isArray(saved)) {
          throw new Error(t('无法读取置顶顺序，请重试。', 'Could not read the pin order. Try again.'))
        }
        order = Array.isArray(saved) ? saved : []
        return order
      }
      const result = await operation(getOrder, async next => {
        staged = next
        const stored = retainHidden(order, next, new Set())
        if (same(stored, order)) return
        try {
          await publish(stored)
        } catch {
          throw new Error(t('无法保存置顶顺序，请重试撤销。', 'Could not save the pin order. Try Undo again.'))
        }
      })
      if (staged) {
        // A user can still reorder other pins while Undo awaits publication.
        // Rebase those moves on the confirmed order, keeping the reserved slot.
        const moved = merge(base, current, reconcile(staged, base))
        revision++
        removed.clear()
        unsaved = false
        current = base = staged
        if (moved) set(retainHidden(staged, moved, new Set()))
        else onError(t('排序已在其他窗口更改，请重新调整。', 'Order changed in another window. Move the item again.'))
      }
      return result
    }, 'promptkit-' + key)
  }

  /** @param {number} version */
  async function save(version, retry = true) {
    if (version !== revision) return
    pendingRead = false
    const saved = await read(true)
    if (version !== revision) return
    if (saved !== null && !Array.isArray(saved) && (readable || !unsaved)) return onError()
    const order = Array.isArray(saved) ? saved : []
    const latest = reconcile(order, base)
    const desired = current
    const next = merge(base, desired, latest)
    const stored = next && retainHidden(order, next, removed)
    const writing = stored && !same(order.map(identity), stored.map(identity))
    const membershipChanged = removed.size > 0 || stored?.length !== order.length
    const stale = writing && saved !== null && membershipChanged && !(await isLibraryCurrent())
    if (version !== revision) return
    // A delayed notification can overtake a read even under the writer lock.
    if (pendingRead) {
      if (retry) return save(version, false)
      return onError()
    }
    if (!next || stale) {
      const explicit = unsaved
      accept(latest)
      if (!explicit) return
      return onError(t('排序已在其他窗口更改，请重新调整。', 'Order changed in another window. Move the item again.'))
    }
    if (writing) await publish(stored)
    if (version === revision) {
      removed.clear()
      accept(next)
    } else {
      // A later local move was made against this optimistic order. Keep its
      // delta separate from any other panel's move merged into this write.
      base = reconcile(desired, base)
    }
  }

  /** @param {T[]} next */
  function set(next, automatic = false) {
    const changedDuringStartup = !ready && pendingRead
    if (!changedDuringStartup && same(next, current) && (automatic || !unsaved)) return
    current = next
    revision++
    if (automatic && !readable) {
      if (pendingRead) enqueue(refresh)
      return
    }
    if (!automatic) unsaved = true
    enqueue(version => withWriter(() => save(version), 'promptkit-' + key))
  }

  /** @param {T[]} live */
  function sync(live) {
    const next = reconcile(current, live)
    const ids = new Set(next.map(identity))
    if (ready) for (const item of current) {
      if (!ids.has(identity(item))) removed.add(identity(item))
    }
    for (const id of ids) removed.delete(id)
    base = reconcile(base, live)
    set(next, true)
    ready = true
  }

  storage.onDidChange(event => {
    if (event.key !== key) return
    pendingRead = true
    if (ready) enqueue(refresh)
  })

  // A set() can enqueue its own change notification before resolving.
  async function flush() {
    let pending
    do {
      pending = queue
      await pending
    } while (pending !== queue)
  }

  return { load, sync, set, flush, withOrder, get value() { return current } }
}

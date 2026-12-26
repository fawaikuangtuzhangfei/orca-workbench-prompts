// The host notifies by key, sometimes before set() resolves. Serialize reads
// and writes so a delayed echo cannot undo a more recent move in this panel.
/** @param {unknown[]} a @param {unknown[]} b */
const same = (a, b) => a.length === b.length && a.every((item, i) => item === b[i])

// Tags are case-insensitive. A different first spelling after a copy changes
// the label, but it doesn't change the saved positions.
/** @param {unknown} item */
const identity = item => typeof item === 'string' ? item.toLowerCase() : item

/**
 * @template {string | number} T
 * @param {Pick<import('./storage.js').StorageBridge, 'get' | 'set' | 'onDidChange'>} storage
 * @param {string} key
 * @param {(saved: unknown, live: T[]) => T[]} reconcile
 * @param {() => void} onChange
 * @param {() => void} onError
 */
export function orderPreference(storage, key, reconcile, onChange, onError) {
  /** @type {T[]} */
  let current = []
  let ready = false, pendingRead = false, readable = true, unsaved = false
  let queue = Promise.resolve(), revision = 0

  /** @param {(version: number) => Promise<void>} operation */
  function enqueue(operation) {
    const version = revision
    queue = queue.then(async () => {
      if (version === revision) await operation(version)
    }).catch(() => { if (version === revision) onError() })
    return queue
  }

  async function load() {
    try {
      const saved = await storage.get(key)
      if (Array.isArray(saved)) current = saved
      else if (saved != null) readable = false
    } catch {
      // Don't overwrite an unread preference with an automatically seeded one.
      readable = false
      onError()
    }
  }

  /** @param {number} version */
  async function refresh(version) {
    pendingRead = false
    const saved = await storage.get(key)
    if (revision !== version || pendingRead || (saved != null && !Array.isArray(saved))) return
    readable = true
    unsaved = false
    const next = reconcile(saved, current)
    if (!same(next, current)) {
      current = next
      onChange()
    }
    return Array.isArray(saved) ? saved : []
  }

  /** @param {T[]} next */
  function set(next, automatic = false) {
    const changedDuringStartup = !ready && pendingRead
    if (!changedDuringStartup && same(next, current) && (automatic || !unsaved)) return
    const verify = automatic && !unsaved
    current = next
    revision++
    if (automatic && !readable) return
    if (!automatic) unsaved = true
    enqueue(async version => {
      // Another panel may have restored a slot before its library update
      // reached us. Never replace that order with an automatic append.
      if (verify) {
        const saved = await refresh(version)
        if (!saved || version !== revision || pendingRead || same(saved.map(identity), current.map(identity))) return
        next = current
      }
      unsaved = true
      // Leave space for the envelope in the host's 64 KiB frame messages.
      if (new TextEncoder().encode(JSON.stringify(next)).length > 56 * 1024) {
        return onError()
      }
      await storage.set(key, next)
      readable = true
      if (version === revision) unsaved = false
    })
  }

  /** @param {T[]} live */
  function sync(live) {
    set(reconcile(current, live), true)
    ready = true
  }

  storage.onDidChange(event => {
    if (event.key !== key) return
    pendingRead = true
    if (ready) enqueue(async version => { await refresh(version) })
  })

  // A set() can enqueue its own change notification before resolving.
  async function flush() {
    let pending
    do {
      pending = queue
      await pending
    } while (pending !== queue)
  }

  return { load, sync, set, flush, get value() { return current } }
}

import { emptyLibrary, validateLibrary } from './model.js'
import { t } from './i18n.js'

/** @typedef {ReturnType<typeof emptyLibrary>} Library */
/** @typedef {{revision: string, count?: number}} Head */
/**
 * @typedef {object} StorageBridge
 * @property {(key: string) => Promise<unknown>} get
 * @property {() => Promise<string[]>} keys
 * @property {(key: string, value: unknown) => Promise<void>} set
 * @property {(key: string) => Promise<void>} delete
 * @property {(fn: (event: {key: string}) => void) => {dispose(): void}} onDidChange
 */

// Leave space for two generations in the 5 MiB store, and for the envelope
// around each 64 KiB frame message. 42 KiB of bytes becomes 56 KiB of base64.
export const MAX_LIBRARY_BYTES = 1024 * 1024
const INLINE_BYTES = 56 * 1024
const PART_BYTES = 42 * 1024
const HEAD = 'library'

/** @param {Head | null} head */
function partKeys(head) {
  if (!head?.count) return []
  return Array.from({ length: head.count }, (_, i) => `part-${head.revision}-${i}`)
}

/** @param {unknown} head */
function parseHead(head) {
  if (!head || typeof head !== 'object' || !('revision' in head) ||
      typeof head.revision !== 'string' || !/^\d+(-\d+){3}$/.test(head.revision)) throw new Error()
  const { revision } = head
  if ('data' in head && !('count' in head)) return { revision, data: head.data }
  if (!('bytes' in head) || typeof head.bytes !== 'number' || !Number.isInteger(head.bytes) ||
      head.bytes <= INLINE_BYTES || head.bytes > MAX_LIBRARY_BYTES ||
      !('count' in head) || head.count !== Math.ceil(head.bytes / PART_BYTES)) throw new Error()
  return { revision, bytes: head.bytes, count: head.count }
}

/** @typedef {() => Promise<ReturnType<typeof parseHead> | null>} ReadHead */

/** @param {StorageBridge} storage @param {ReadHead} readHead @param {(revision?: string) => void} [onHead] */
async function load(storage, readHead, onHead, retry = true) {
  try {
    const head = await readHead()
    onHead?.(head?.revision)
    if (head === null) return { head, library: emptyLibrary() }
    if (head.bytes === undefined) return { head, library: validateLibrary(head.data) }
    const bytes = new Uint8Array(head.bytes)
    const parts = await Promise.all(partKeys(head).map(key => storage.get(key)))
    // Readers don't hold up writers. A writer may have published and removed
    // this generation between our head and part reads. Retry only that case.
    if (retry && parts.includes(null)) {
      const latest = await readHead()
      if (latest && latest.revision !== head.revision) return load(storage, readHead, onHead, false)
    }
    parts.forEach((part, i) => {
      if (typeof part !== 'string') throw new Error()
      const chunk = atob(part)
      const offset = i * PART_BYTES
      if (chunk.length !== Math.min(PART_BYTES, bytes.length - offset)) throw new Error()
      for (let j = 0; j < chunk.length; j++) bytes[offset + j] = chunk.charCodeAt(j)
    })
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return { head, library: validateLibrary(JSON.parse(text)) }
  } catch {
    throw new Error(t('无法读取提示词库，请重试。已有数据不会被覆盖。', 'Could not read the library. Your data is safe. Try again.'))
  }
}

/** @param {StorageBridge} storage @param {string[]} keys */
async function discard(storage, keys) {
  // Housekeeping errors must not turn a committed save into a failed save.
  await Promise.allSettled(keys.map(async key => storage.delete(key)))
}

// Keep the four decimal fields understood by older readers. An 11-digit
// first field (2 + a padded uint32) cannot be produced by older writers.
// Only revisions with this marker participate in automatic crash recovery.
function newRevision() {
  const [first, ...rest] = crypto.getRandomValues(new Uint32Array(4))
  return ['2' + String(first).padStart(10, '0'), ...rest].join('-')
}

/** @param {string} field */
const uint32 = field => /^(?:0|[1-9]\d{0,9})$/.test(field) && Number(field) <= 0xffffffff

/** @param {string[]} keys @param {Head | null} current */
function unusedParts(keys, current) {
  const automatic = [], legacy = []
  for (const key of keys) {
    const match = /^part-([\d-]+)-(\d{1,2})$/.exec(key)
    if (!match || match[1] === current?.revision) continue
    if (!uint32(match[2]) || Number(match[2]) >= Math.ceil(MAX_LIBRARY_BYTES / PART_BYTES)) continue
    const [first, ...rest] = match[1].split('-')
    if (rest.length !== 3 || !rest.every(uint32)) continue
    if (/^2\d{10}$/.test(first) && Number(first.slice(1)) <= 0xffffffff) automatic.push(key)
    else if (uint32(first)) legacy.push(key)
  }
  return { automatic, legacy }
}

// Present this option only on a failed write. Old panels can be midway
// through staging without holding a lock, so their parts require consent.
export class LegacyPartsError extends Error {
  /** @param {Head | null} previous @param {string[]} keys */
  constructor(previous, keys) {
    super(t('保存失败，发现旧版临时数据。', 'Save failed. Temporary data from an older version was found.'))
    this.revision = previous?.revision
    this.keys = keys
  }
}

// A failed bridge call can still have published. Keep the two possible
// revisions so the editor can resolve a retry without appending twice.
export class UnconfirmedSave extends Error {
  /** @param {Head | null} previous @param {string} revision */
  constructor(previous, revision) {
    super(t('无法确认保存结果，请重试以核对。', 'Could not confirm the save. Retry to check the result.'))
    this.previous = previous?.revision
    this.revision = revision
  }
}

function concurrentChange() {
  return new Error(t('提示词库已在其他窗口更新，请重试。', 'Another window updated the library. Try again.'))
}

/** @param {StorageBridge} storage @param {Head | null} head */
async function inventory(storage, head) {
  const keys = await storage.keys().catch(() => {
    throw new Error(t('无法核实存储状态，请稍后重试。', 'Could not verify the storage state. Try again later.'))
  })
  if (keys.includes(HEAD) !== !!head) throw concurrentChange()
  return unusedParts(keys, head)
}

// Orca may report null and an empty key list on a failed read. For the
// first publication, require a positive witness in the same key listing
// that shows the head is absent. Opening an empty panel never writes.
const PROBE = 'library-check'

/** @param {StorageBridge} storage @param {string[]} staged */
async function verifiedEmpty(storage, staged) {
  const keys = await storage.keys()
  return keys.includes(staged[0] ?? PROBE) && !keys.includes(HEAD)
}

/** @param {StorageBridge} storage @param {ReadHead} readHead @param {Head | null} previous
 * @param {Library} library @param {Uint8Array} bytes */
async function commit(storage, readHead, previous, library, bytes) {
  const revision = newRevision()
  const next = bytes.length <= INLINE_BYTES
    ? { revision, data: library }
    : { revision, bytes: bytes.length, count: Math.ceil(bytes.length / PART_BYTES) }
  // The writer lock is held and load() has validated the active generation.
  const { automatic, legacy } = await inventory(storage, previous)
  await discard(storage, automatic)
  /** @type {string[]} */
  const staged = []
  const probe = !previous && !next.count
  try {
    if (probe) await storage.set(PROBE, true)
    for (const key of partKeys(next)) {
      const start = staged.length * PART_BYTES
      const chunk = bytes.subarray(start, start + PART_BYTES)
      staged.push(key)
      await storage.set(key, btoa(String.fromCharCode(...chunk)))
    }
  } catch {
    await discard(storage, probe ? [PROBE] : staged)
    if (legacy.length) throw new LegacyPartsError(previous, legacy)
    throw new Error(t('写入提示词数据失败，请稍后重试。', 'Could not write the prompt data. Try again later.'))
  }
  try {
    if ((await readHead())?.revision !== previous?.revision) throw concurrentChange()
    if (!previous && !await verifiedEmpty(storage, staged)) throw concurrentChange()
  } catch {
    await discard(storage, probe ? [PROBE] : staged)
    throw concurrentChange()
  }
  try {
    await storage.set(HEAD, next)
  } catch {
    // A lost acknowledgement followed by a failed read can look like an
    // absent head. Leave all generations intact until a verified write.
    const actual = await readHead().catch(() => null)
    if (!actual && (previous || !await verifiedEmpty(storage, staged).catch(() => false))) {
      throw new UnconfirmedSave(previous, revision)
    }
    if (actual?.revision !== revision) {
      await discard(storage, staged)
      if (actual?.revision !== previous?.revision) throw concurrentChange()
      if (legacy.length) throw new LegacyPartsError(previous, legacy)
      throw new Error(t('保存提示词库失败，请稍后重试。', 'Could not save the library. Try again later.'))
    }
  } finally {
    if (probe) await discard(storage, [PROBE])
  }
  await discard(storage, partKeys(previous))
  return revision
}

function createQueue() {
  let queue = Promise.resolve()

  /** @template T @param {() => Promise<T>} operation */
  return function enqueue(operation) {
    const result = queue.then(operation)
    queue = result.then(() => {}, () => {})
    return result
  }
}

// The CLI test runner has one JS realm. Installed panels have independent
// realms but share the plugin's browser origin and storage partition.
/** @type {Map<string, ReturnType<typeof createQueue>>} */
const inProcess = new Map()

/** @template T @param {() => Promise<T>} operation @param {string} [name] */
export async function withWriter(operation, name = 'promptkit-library') {
  if (typeof window === 'undefined') {
    if (!inProcess.has(name)) inProcess.set(name, createQueue())
    return inProcess.get(name)(operation)
  }
  let acquired = false
  try {
    // Abort only a queued request. Never revoke ownership while a suspended
    // writer might still resume and publish the head.
    return await navigator.locks.request(name, {
      signal: AbortSignal.timeout(10000)
    }, () => {
      acquired = true
      return operation()
    })
  } catch (error) {
    if (acquired) throw error
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new Error(t('其他窗口仍在保存，请稍后重试。', 'Another window is still saving. Try again shortly.'))
    }
    throw new Error(t('无法安全保存，请启用 Orca 的插件隔离并重新打开面板。', 'Saving is unavailable. Enable plugin isolation in Orca and reopen the panel.'))
  }
}

/** @param {StorageBridge} storage */
export function createStore(storage) {
  const enqueue = createQueue()
  let pendingChecks = 0
  let known = false
  /** @type {string | undefined} */
  let seen

  // Deleting the last prompt publishes an empty library, never a missing
  // head. Even a failed chunk read must not reset this evidence.
  async function readHead() {
    const raw = await storage.get(HEAD)
    if (raw !== null) {
      known = true
      return parseHead(raw)
    }
    if (!known && !(await storage.keys()).includes(HEAD)) return null
    known = true
    throw new Error()
  }

  function read() {
    return enqueue(async () => {
      const { head, library } = await load(storage, readHead)
      seen = head?.revision
      return library
    })
  }

  /** @param {LegacyPartsError} error */
  function clearLegacyParts(error) {
    return enqueue(() => withWriter(async () => {
      const { head } = await load(storage, readHead)
      if (head?.revision !== error.revision) throw concurrentChange()
      const { legacy } = await inventory(storage, head)
      const confirmed = new Set(error.keys)
      const keys = legacy.filter(key => confirmed.has(key))
      if (!keys.length || (await readHead())?.revision !== error.revision) throw concurrentChange()
      await discard(storage, keys)
      // Without a head the last successful delete can leave an empty store.
      // Distinguish that case from a silent delete failure and an empty read.
      let cleared = false
      try {
        if (!head) await storage.set(PROBE, true)
        const remaining = await storage.keys()
        cleared = remaining.includes(head ? HEAD : PROBE) && !remaining.some(key => confirmed.has(key))
      } catch {
        // A failed check cannot be reported as a successful cleanup.
      } finally {
        if (!head) await discard(storage, [PROBE])
      }
      if (!cleared) {
        throw new Error(t('未能清理全部临时数据，请稍后重试。', 'Could not clear all temporary data. Try again later.'))
      }
    }))
  }

  /**
   * @param {(library: Library, revision?: string) => Library | Promise<Library>} transform
   * @param {() => void} [onStale] Mark the displayed snapshot stale immediately.
   */
  function update(transform, onStale) {
    // Lock before reading so the transform always sees the previous writer's
    // committed library, including when this update only records a copy.
    return enqueue(() => withWriter(async () => {
      // A different revision may be visible before its change event arrives,
      // and before the first part of a chunked library finishes loading.
      const { head, library } = await load(storage, readHead, revision => {
        if (revision !== seen) onStale?.()
      }).catch(error => {
        onStale?.()
        throw error
      })
      const before = JSON.stringify(library)
      const next = validateLibrary(await transform(library, head?.revision))
      const text = JSON.stringify(next)
      if (text !== before) {
        const bytes = new TextEncoder().encode(text)
        if (bytes.length > MAX_LIBRARY_BYTES) {
          throw new Error(t('提示词库超过 1 MiB，请减少内容后重试。', 'The library exceeds 1 MiB. Reduce the content and try again.'))
        }
        seen = await commit(storage, readHead, head, next, bytes).catch(error => {
          onStale?.()
          throw error
        })
        known = true
      } else {
        seen = head?.revision
      }
      return next
    }))
  }

  // Compare without advancing seen. Only accepting a complete library can
  // acknowledge a revision, even when an export notices it first.
  function isCurrent() {
    pendingChecks++
    return enqueue(async () => (await readHead())?.revision === seen)
      .catch(() => false)
      .finally(() => { pendingChecks-- })
  }

  /** @param {() => void} onChange */
  function watch(onChange) {
    let active = true
    const subscription = storage.onDidChange(({ key }) => {
      if (key !== HEAD) return
      known = true
      // Orca reports only the key, and can notify before set() resolves.
      // Shortcuts must pause immediately, including while this check waits
      // behind an earlier write or another notification in the queue.
      isCurrent().then(current => {
        if (active && !current) onChange()
      })
    })
    return () => {
      active = false
      subscription.dispose()
    }
  }

  return { read, update, watch, isCurrent, clearLegacyParts, get checkingForChanges() { return pendingChecks > 0 } }
}

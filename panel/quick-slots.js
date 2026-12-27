import { t } from './i18n.js'
import { preferenceReader } from './preference.js'
import { withWriter } from './storage.js'

const KEY = 'quickSlots'

// A shortcut belongs to a prompt ID, never a position in a filtered or pinned list.
// Keep gaps, including IDs absent during delete/undo. Only live prompts may run.
/** @param {unknown} saved @returns {(number | null)[]} */
function decode(saved) {
  if (saved == null) return Array(9).fill(null)
  if (!Array.isArray(saved) || saved.length !== 9) throw new Error()
  const used = new Set()
  return Array.from(saved, id => {
    if (id === null) return null
    if (!Number.isSafeInteger(id) || id <= 0 || used.has(id)) throw new Error()
    used.add(id)
    return id
  })
}

/**
 * @param {import('./preference.js').PreferenceStorage} storage
 * @param {() => void} changed
 * @param {(message: string) => void} report
 */
export function quickSlots(storage, changed, report) {
  const read = preferenceReader(storage, KEY)
  let value = decode(null)
  let epoch = 0, reading = false, phase = 'idle', available = false
  let latest = Promise.resolve()

  function load() {
    const token = ++epoch
    const request = refresh(token)
    if (token === epoch) latest = request
    return request
  }

  /** @param {number} token */
  async function refresh(token) {
    reading = true
    try {
      const next = decode(await read())
      if (token !== epoch) return
      if (available && next.every((entry, i) => value[i] === entry)) return
      value = next
      available = true
      changed()
    } catch {
      if (token !== epoch) return
      value = decode(null)
      available = false
      changed()
      report(t('无法读取快捷键，请重新打开快速调用。', 'Could not read shortcuts. Reopen Quick access to retry.'))
    } finally {
      if (token === epoch) reading = false
    }
  }

  storage.onDidChange(({ key }) => {
    // Orca can echo a write before it resolves. A final read follows every write.
    if (key !== KEY) return
    if (phase === 'writing') epoch++
    else void load()
  })

  /** @param {number} id @param {number} index -1 clears the assignment.
   * @param {number | null} [confirmedOwner] The exact ID shown in a replacement confirmation. */
  async function assign(id, index, confirmedOwner = null) {
    if (reading || phase !== 'idle' || !available || !Number.isInteger(index) || index < -1 || index >= value.length) return false
    if (!Number.isSafeInteger(id) || id <= 0) return false
    const before = value
    // Even an unavailable prompt owns its number until explicitly replaced.
    if (index >= 0 && before[index] !== id && before[index] !== confirmedOwner) {
      report(t('此编号已被占用，请确认替换。', 'This shortcut is in use. Confirm the replacement.'))
      return false
    }
    phase = 'writing'
    let attempted = false
    const conflict = t('快捷键已在别处更改，请重新选择。', 'Shortcuts changed elsewhere. Choose again.')
    let issue = ''
    try {
      await withWriter(async () => {
        // Read after acquiring the lock. Other numbers may have changed
        // while waiting, but the source and destination must still agree.
        let started = epoch
        let current = decode(await read(true))
        if (epoch !== started) {
          started = epoch
          current = decode(await read(true))
        }
        if (started === epoch && current.indexOf(id) === index) return
        if (started !== epoch || current.indexOf(id) !== before.indexOf(id) ||
            (index >= 0 && current[index] !== before[index])) {
          issue = conflict
          return
        }
        const next = current.map(entry => entry === id ? null : entry)
        if (index !== -1) next[index] = id
        attempted = true
        await storage.set(KEY, next)
      }, 'promptkit-' + KEY)
    } catch {
      issue = t('无法保存快捷键，请重试。', 'Could not save the shortcut. Try again.')
    } finally {
      phase = 'checking'
      try {
        // A delayed notification can supersede this read. Wait for the
        // winning refresh before announcing success or a conflict.
        await load()
        while (reading) await latest
      } finally {
        phase = 'idle'
      }
    }
    // Prefer the confirmed result if the host committed but lost the reply.
    if (available && value.indexOf(id) === index && (!issue || attempted)) return true
    if (available) report(issue || conflict)
    return false
  }

  return {
    load, assign,
    get value() { return value },
    get available() { return available },
    get busy() { return reading || phase !== 'idle' }
  }
}

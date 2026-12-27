import { t } from './i18n.js'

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
 * @param {Pick<import('./storage.js').StorageBridge, 'get'|'set'|'onDidChange'>} storage
 * @param {() => void} changed
 * @param {(message: string) => void} report
 */
export function quickSlots(storage, changed, report) {
  let value = decode(null)
  let epoch = 0, reading = false, saving = false, available = false

  async function load() {
    const token = ++epoch
    reading = true
    try {
      const next = decode(await storage.get(KEY))
      if (token !== epoch) return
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
    if (saving) epoch++
    else void load()
  })

  /** @param {number} id @param {number} index -1 clears the assignment. */
  async function assign(id, index) {
    if (reading || saving || !available || !Number.isInteger(index) || index < -1 || index >= value.length) return false
    const started = epoch
    saving = true
    let issue = ''
    try {
      // Do not silently replace an assignment edited from another panel.
      const current = decode(await storage.get(KEY))
      if (epoch !== started || current.some((entry, i) => entry !== value[i])) {
        issue = t('快捷键已在别处更改，请重新选择。', 'Shortcuts changed elsewhere. Choose again.')
      } else {
        const next = current.map(entry => entry === id ? null : entry)
        if (index !== -1) next[index] = id
        await storage.set(KEY, next)
      }
    } catch {
      issue = t('无法保存快捷键，请重试。', 'Could not save the shortcut. Try again.')
    } finally {
      saving = false
      await load()
    }
    if (issue) report(issue)
    return !issue && available && !reading && value.indexOf(id) === index
  }

  return {
    load, assign,
    get value() { return value },
    get available() { return available },
    get busy() { return reading || saving }
  }
}

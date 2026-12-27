import { t } from './i18n.js'

/** @typedef {{title: string, body: string, tags: string[]}} Content */
/** @typedef {Content & {id: number, pinned: boolean}} Prompt */
/** @typedef {{version: 1, nextId: number, items: Prompt[]}} Library */

const MAX_ID = 0xffffffff

/** @returns {Library} */
export function emptyLibrary() {
  return { version: 1, nextId: 1, items: [] }
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** @param {unknown} value @returns {value is number} */
function isId(value) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_ID
}

/** @param {unknown} title @param {unknown} body @param {unknown} tags @returns {Content} */
function content(title, body, tags) {
  if (typeof title !== 'string' || !title.trim()) throw new Error(t('请填写标题', 'Enter a title.'))
  if (typeof body !== 'string' || !body.trim()) throw new Error(t('请填写正文', 'Enter the prompt text.'))
  if (!Array.isArray(tags)) throw new Error(t('标签格式有误', 'Invalid tag format.'))
  const unique = new Map()
  for (const raw of tags) {
    if (typeof raw !== 'string') throw new Error(t('标签必须是文字', 'Tags must be text.'))
    const tag = raw.trim()
    const key = tag.toLowerCase()
    if (tag && !unique.has(key)) unique.set(key, tag)
  }
  // Body whitespace, line endings and Markdown are part of the prompt.
  return { title: title.trim(), body, tags: [...unique.values()] }
}

/** @param {unknown} value @param {boolean} allowLegacy @returns {Library} */
function decode(value, allowLegacy) {
  if (!isRecord(value) || !Array.isArray(value.items) || !isId(value.nextId)) {
    throw new Error(t('提示词库格式有误，请检查文件', 'Invalid library format. Check the file.'))
  }
  const legacy = allowLegacy && !Object.hasOwn(value, 'version')
  if (!legacy && value.version !== 1) throw new Error(t('暂不支持这个提示词库版本', 'Unsupported library version.'))
  const nextId = value.nextId
  const ids = new Set()
  const items = Array.from(value.items, (item, index) => {
    if (!isRecord(item) || !isId(item.id) || item.id >= nextId || ids.has(item.id)) {
      throw new Error(t(`第 ${index + 1} 条提示词的编号无效或重复`, `Prompt ${index + 1} has an invalid or duplicate ID.`))
    }
    if (typeof item.pinned !== 'boolean') {
      throw new Error(t(`第 ${index + 1} 条提示词的置顶状态有误`, `Prompt ${index + 1} has an invalid pin state.`))
    }
    ids.add(item.id)
    const tags = legacy && item.tags === undefined ? [] : item.tags
    return { id: item.id, pinned: item.pinned, ...content(item.title, item.body, tags) }
  })
  return { version: 1, nextId, items }
}

/** @param {unknown} value */
export function validateLibrary(value) {
  return decode(value, false)
}

/** @param {string} text */
export function parseImport(text) {
  let value
  try {
    value = JSON.parse(text.trim())
  } catch {
    throw new Error(t('无法解析 JSON，请检查文件或粘贴完整内容', 'Invalid JSON. Check the file or paste the full backup.'))
  }
  return decode(value, true)
}

/** @param {number} nextId */
function allocate(nextId) {
  if (nextId >= MAX_ID) throw new Error(t('提示词编号已用完', 'No more prompt IDs are available.'))
  return nextId
}

/** @param {Content} item */
function contentKey(item) {
  return JSON.stringify([item.title, item.body])
}

/** @param {Library} current @param {Library} incoming */
export function mergeLibrary(current, incoming) {
  // Restore a fresh library exactly, including intentionally repeated entries.
  if (!current.items.length && current.nextId === 1) {
    return { library: incoming, added: incoming.items.length, skipped: 0 }
  }
  const seen = new Set(current.items.map(contentKey))
  const items = [...current.items]
  let nextId = current.nextId
  for (const item of incoming.items) {
    const identity = contentKey(item)
    if (seen.has(identity)) continue
    seen.add(identity)
    items.push({ ...item, id: allocate(nextId) })
    nextId++
  }
  const added = items.length - current.items.length
  const library = added ? { ...current, nextId, items } : current
  return { library, added, skipped: incoming.items.length - added }
}

/** @param {Content} item @param {string} sourceTag */
export function curatedContent(item, sourceTag) {
  return content(item.title, item.body, [sourceTag, ...item.tags])
}

/** @param {Library} current @param {Content[]} entries @param {string} sourceTag */
export function mergeCurated(current, entries, sourceTag) {
  // Existing duplicates may be intentional. Reuse a tagged copy or, failing that, the first.
  /** @type {Map<string, number>} */
  const positions = new Map()
  const items = [...current.items]
  items.forEach((item, i) => {
    const key = contentKey(item)
    const previous = positions.get(key)
    if (previous === undefined || (item.tags.includes(sourceTag) && !items[previous].tags.includes(sourceTag))) {
      positions.set(key, i)
    }
  })
  let nextId = current.nextId, added = 0, tagged = 0
  const ids = []
  for (const entry of entries) {
    const data = curatedContent(entry, sourceTag)
    const key = contentKey(data)
    const index = positions.get(key)
    if (index === undefined) {
      const id = allocate(nextId++)
      positions.set(key, items.length)
      items.push({ id, pinned: false, ...data })
      ids.push(id)
      added++
    } else {
      const item = items[index]
      ids.push(item.id)
      if (!item.tags.includes(sourceTag)) {
        items[index] = { ...item, tags: [...item.tags, sourceTag] }
        tagged++
      }
    }
  }
  const library = added || tagged ? { ...current, items, nextId } : current
  return { library, ids, added, tagged, unchanged: entries.length - added - tagged }
}

/** @param {Library} lib @param {number} id */
function indexOf(lib, id) {
  const index = lib.items.findIndex(item => item.id === id)
  if (index < 0) throw new Error(t('这条提示词已不存在', 'This prompt no longer exists.'))
  return index
}

/** @param {Library} lib @param {Content & {id?: number}} draft @returns {Library} */
export function savePrompt(lib, draft) {
  const data = content(draft.title, draft.body, draft.tags)
  const items = [...lib.items]
  if (draft.id === undefined) {
    items.push({ id: allocate(lib.nextId), pinned: false, ...data })
    return { ...lib, nextId: lib.nextId + 1, items }
  }
  const index = indexOf(lib, draft.id)
  items[index] = { ...items[index], ...data }
  return { ...lib, items }
}

/** @param {Library} lib @param {number} id */
export function togglePin(lib, id) {
  const index = indexOf(lib, id)
  const items = [...lib.items]
  items[index] = { ...items[index], pinned: !items[index].pinned }
  return { ...lib, items }
}

/** @param {Library} lib @param {number} id */
export function recordCopy(lib, id) {
  const index = indexOf(lib, id)
  if (!index) return lib
  const items = [...lib.items]
  items.unshift(...items.splice(index, 1))
  return { ...lib, items }
}

/** @param {Library} lib @param {number} id */
export function deletePrompt(lib, id) {
  const items = [...lib.items]
  items.splice(indexOf(lib, id), 1)
  return { ...lib, items }
}

/** @param {Library} lib @param {Prompt} item @param {number} index */
export function restorePrompt(lib, item, index) {
  if (lib.items.some(existing => existing.id === item.id) || item.id >= lib.nextId) {
    throw new Error(t('提示词库已变更，无法撤销删除', 'Could not undo this deletion. The library has changed.'))
  }
  const items = [...lib.items]
  items.splice(Math.max(0, index), 0, item)
  return { ...lib, items }
}

/** @param {string} query */
function words(query) {
  return query.toLowerCase().match(/\S+/gu) ?? []
}

/** @param {Library} lib @param {string} [query] @param {string | null} [tag] */
export function filterItems(lib, query = '', tag = '') {
  const terms = words(query)
  const selected = tag?.toLowerCase()
  const pinned = []
  const others = []
  for (const item of lib.items) {
    if (selected && !item.tags.some(t => t.toLowerCase() === selected)) continue
    if (terms.length) {
      const haystack = [item.title, ...item.tags, item.body].join('\n').toLowerCase()
      if (!terms.every(term => haystack.includes(term))) continue
    }
    if (item.pinned) pinned.push(item)
    else others.push(item)
  }
  return pinned.concat(others)
}

/** Rank filtered items while keeping the input order within each tier.
 * @param {Prompt[]} items @param {string} query
 */
export function rankMatches(items, query) {
  const terms = words(query)
  if (!terms.length) return items
  const phrase = query.trim().toLowerCase()
  const exact = []
  const prefix = []
  const titleHits = []
  const tagHits = []
  const bodyHits = []

  for (const item of items) {
    const title = item.title.trim().toLowerCase()
    if (title === phrase) {
      exact.push(item)
    } else if (title.startsWith(phrase)) {
      prefix.push(item)
    } else if (terms.every(term => title.includes(term))) {
      titleHits.push(item)
    } else {
      // Use the highest tier whose fields, taken together, cover every word.
      const tags = item.tags.join('\n').toLowerCase()
      if (terms.every(term => title.includes(term) || tags.includes(term))) {
        tagHits.push(item)
      } else {
        bodyHits.push(item)
      }
    }
  }
  return exact.concat(prefix, titleHits, tagHits, bodyHits)
}

/** @param {string} body @param {string} [query] */
export function excerpt(body, query = '') {
  const text = body.replace(/\s+/gu, ' ').trim()
  const lower = text.toLowerCase()
  let first = Infinity
  for (const term of words(query)) {
    const at = lower.indexOf(term)
    if (at >= 0 && at < first) first = at
  }
  const start = Number.isFinite(first) ? Math.max(0, first - 10) : 0
  const end = start + 96
  // Don't split an emoji's surrogate pair when trimming a long preview.
  const slice = text.slice(start, end).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '')
  return (start ? '…' : '') + slice + (end < text.length ? '…' : '')
}

const placeholder = /\{\{([^{}\r\n]+)\}\}/g

/** @param {string} body */
export function fields(body) {
  const keys = new Set()
  for (const match of body.matchAll(placeholder)) {
    const name = match[1].trim()
    if (name) keys.add(name)
  }
  return [...keys]
}

/** @param {string} body @param {Record<string, string>} values */
export function fill(body, values) {
  return body.replace(placeholder, (literal, raw) => {
    const key = raw.trim()
    return key && Object.hasOwn(values, key) ? values[key] : literal
  })
}

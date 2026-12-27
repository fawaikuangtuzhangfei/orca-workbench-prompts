// DOM builders only. Storage, clipboard access and navigation live in app.js.
import { excerpt, fields } from './model.js'
import { icon } from './icons.js'
import { t } from './i18n.js'

// Controls shared by the library, tag picker and editor in index.html.
/** @overload
 * @param {'title'|'search'|'tag-search'|'tags'|'import-file'} id
 * @returns {HTMLInputElement} */
/** @overload
 * @param {'body'|'manual'|'import-json'} id
 * @returns {HTMLTextAreaElement} */
/** @overload
 * @param {'tag-picker'|'discard'|'fallback'} id
 * @returns {HTMLDialogElement} */
/** @overload
 * @param {'editor'} id
 * @returns {HTMLFormElement} */
/** @overload
 * @param {'new'|'tools'|'import-curated'|'export'|'merge'|'copy-preview'} id
 * @returns {HTMLButtonElement} */
/** @overload
 * @param {string} id
 * @returns {HTMLElement} */
/** @param {string} id */
export function byId(id) {
  return document.getElementById(id)
}

export function node(tag, cls = '', text = '') {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = text
  return el
}
export function button(label, symbol, action, text = '') {
  const el = node('button', '', text)
  el.type = 'button'
  el.title = label
  el.setAttribute('aria-label', label)
  if (symbol) el.prepend(icon(symbol))
  if (action) el.dataset.action = action
  return el
}

function highlight(el, text, terms) {
  const lower = text.toLowerCase()
  let cursor = 0
  // Use text nodes even when a prompt or search term contains markup.
  while (cursor < text.length && terms.length) {
    let start = -1, size = 0
    for (const term of terms) {
      const found = lower.indexOf(term, cursor)
      if (found < 0 || (start >= 0 && found > start)) continue
      if (found === start && size > term.length) continue
      start = found
      size = term.length
    }
    if (start < 0) break
    el.append(text.slice(cursor, start), node('mark', '', text.slice(start, start + size)))
    cursor = start + size
    if (el.childNodes.length >= 32) break
  }
  el.append(text.slice(cursor))
  return el
}

export function moveHandle(label) {
  const grip = button(t(`调整「${label}」顺序`, `Reorder “${label}”`), 'grip', 'move')
  grip.className = 'grip'
  grip.title = t('拖动排序，或聚焦后按 ↑ ↓ 移动', 'Drag, or focus and press ↑ or ↓ to move')
  grip.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown Home End')
  return grip
}

export function promptRow(item, query, compact, movable = false) {
  const terms = query.toLowerCase().match(/\S+/gu) ?? []
  const row = node('article', 'row')
  row.dataset.id = item.id
  const title = button(item.title, null, 'preview')
  title.className = 'row-title'
  title.append(highlight(node('span'), item.title, terms))
  const pin = button(item.pinned ? t('取消置顶', 'Unpin') : t('置顶', 'Pin'), 'pinned', 'pin')
  pin.setAttribute('aria-pressed', String(item.pinned))
  const edit = button(t('编辑', 'Edit'), 'edit', 'edit')
  const copy = button(t('复制正文', 'Copy prompt'), 'copy', 'copy')
  const line = node('div', 'row-head')
  if (item.pinned && movable) line.append(moveHandle(item.title))
  line.append(title, pin, edit, copy)
  const description = highlight(node('div', 'excerpt'), excerpt(item.body, query), terms)
  const details = node('div', 'details')
  if (fields(item.body).length) {
    const fillButton = button(t('填空后复制', 'Fill in before copying'), 'brace', 'fill', compact ? '' : t('填空', 'Fill'))
    if (compact) line.insertBefore(fillButton, pin)
    else details.append(fillButton)
  }
  for (const tag of item.tags) details.append(node('span', 'tag', tag))
  row.append(line, description, details)
  return row
}

export function emptyState(title, note, label, action, symbol = 'notes') {
  const state = node('div', 'empty')
  const mark = node('div', 'mark')
  mark.append(icon(symbol))
  const btn = button(label, null, null, label)
  btn.className = 'primary'
  btn.onclick = action
  state.append(mark, node('h2', '', title), node('p', '', note), btn)
  return state
}

export function sampleRow(item, index, onRead, onCopy) {
  const row = node('div', 'sample-row')
  const btn = button(item.title, null, null)
  btn.className = 'sample'
  const badge = node('span', 'sample-icon', String(index + 1).padStart(2, '0'))
  const caption = node('span', 'sample-name')
  caption.append(node('strong', '', item.title), node('small', '', excerpt(item.body)))
  const copy = button(t(`复制「${item.title}」`, `Copy “${item.title}”`), 'copy', null)
  copy.className = 'sample-copy'
  copy.onclick = () => onCopy(item.body, copy)
  btn.append(badge, caption)
  btn.onclick = () => onRead(item, btn)
  row.append(btn, copy)
  return row
}

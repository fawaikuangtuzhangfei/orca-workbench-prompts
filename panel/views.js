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
 * @param {'tag-picker'|'discard'|'fallback'|'recover'} id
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

// A passive redraw may move the same ID offscreen or change its contents.
// Keyboard actions must still target the visible prompt the user chose.
/** @param {import('./model.js').Prompt | undefined} before
 * @param {import('./model.js').Prompt | undefined} after */
export function samePrompt(before, after) {
  return !!before && before.id === after?.id && before.title === after.title && before.body === after.body
}

/** @param {HTMLElement} list @param {Element | null} target */
export function inView(list, target) {
  if (!target) return false
  const bounds = list.getBoundingClientRect()
  const box = target.getBoundingClientRect()
  const center = (box.top + box.bottom) / 2
  return box.height > 0 && center >= bounds.top && center <= bounds.bottom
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

// Slot updates can arrive while the user is navigating a row or assigning a key.
// Change the badge in place so the browser keeps focus on the original control.
export function setRowShortcut(row, shortcut, compact = row.parentElement?.classList.contains('compact')) {
  const old = row.querySelector('.row-shortcut')
  if ((old?.title || '') === shortcut) return
  const title = row.querySelector('.row-title')
  const action = row.querySelector('[data-action=fill]') || row.querySelector('[data-action=copy]')
  old?.remove()
  if (!shortcut) {
    title.removeAttribute('aria-describedby')
    action.removeAttribute('aria-keyshortcuts')
    return
  }
  const badge = node('kbd', 'row-shortcut')
  badge.id = 'shortcut-' + row.dataset.id
  badge.title = shortcut
  badge.append(node('span', '', shortcut))
  title.setAttribute('aria-describedby', badge.id)
  action.setAttribute('aria-keyshortcuts', 'Alt+' + shortcut.slice(-1))
  if (compact) title.after(badge)
  else row.querySelector('.details').prepend(badge)
}

export function showSearchHint(item, hasQuery, hasTag, hasResults) {
  const action = item && fields(item.body).length ? t('填空', 'Fill in') : t('复制', 'Copy')
  byId('shortcuts').hidden = !hasResults && !hasQuery && !hasTag
  byId('select-hint').hidden = !hasResults
  byId('enter-hint').hidden = !item
  byId('enter-action').textContent = action
  byId('escape-hint').hidden = !hasQuery && !hasTag
  byId('escape-action').textContent = hasQuery ? t('清空搜索', 'Clear search') : t('全部标签', 'All tags')
  const status = byId('search-status')
  const message = item ? item.title + ' · Enter ' + action :
    hasResults ? t('请用方向键重新选择', 'Select a prompt with the arrow keys') : t('没有匹配项', 'No matches')
  if (status.textContent !== message) status.textContent = message
}

export function promptRow(item, query, compact, movable = false, shortcut = '') {
  const terms = query.toLowerCase().match(/\S+/gu) ?? []
  const row = node('article', 'row')
  row.dataset.id = item.id
  const title = button(item.title, null, 'preview')
  title.className = 'row-title'
  title.append(highlight(node('span'), item.title, terms))
  const pin = button(item.pinned ? t('取消置顶', 'Unpin') : t('置顶', 'Pin'), 'pinned', 'pin')
  pin.setAttribute('aria-pressed', String(item.pinned))
  const edit = button(t('编辑', 'Edit'), 'edit', 'edit')
  const template = fields(item.body).length > 0
  const copy = button(template ? t('复制原文（保留填空标记）', 'Copy original with placeholders')
    : t('复制正文', 'Copy prompt'), 'copy', 'copy')
  const line = node('div', 'row-head')
  if (item.pinned && movable) line.append(moveHandle(item.title))
  line.append(title, pin, edit, copy)
  const description = highlight(node('div', 'excerpt'), excerpt(item.body, query), terms)
  const details = node('div', 'details')
  if (template) {
    const fillButton = button(t('填空后复制', 'Fill in before copying'), 'brace', 'fill', compact ? '' : t('填空', 'Fill'))
    if (compact) line.insertBefore(fillButton, pin)
    else details.append(fillButton)
  }
  for (const tag of item.tags) details.append(node('span', 'tag', tag))
  row.append(line, description, details)
  if (shortcut) setRowShortcut(row, shortcut, compact)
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

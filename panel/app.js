import { emptyLibrary, savePrompt, togglePin, recordCopy, deletePrompt, restorePrompt,
  filterItems, rankMatches, fields, fill, curatedContent, mergeCurated, mergeLibrary, parseImport } from './model.js'
import { createStore, LegacyPartsError, UnconfirmedSave, MAX_LIBRARY_BYTES } from './storage.js'
import { moveVisible, orderPinned, reconcilePins, reconcileTags, restoreSlot } from './order.js'
import { orderPreference } from './preference.js'
import { enableReorder } from './reorder.js'
import { createTagPicker } from './tag-picker.js'
import { createEditorTags } from './editor-tags.js'
import { icon } from './icons.js'
import { copyPlain } from './clipboard.js'
import { byId as $, node, button, promptRow, emptyState, sampleRow, samePrompt, inView,
  setRowShortcut, showSearchHint } from './views.js'
import { composing, justComposed } from './composition.js'
import { createBatch } from './batch.js'
import { curatedTag as sourceTag, examples as originals, englishExamples } from './examples.js'
import { localize, t } from './i18n.js'
import { createQuickAccess } from './quick.js'
import { setupLibraryTools, showStarters } from './library-tools.js'

const show = (id, visible) => { $(id).hidden = !visible }
let curatedTag = sourceTag, examples = originals
const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'
$('copy-keys').textContent = mod + 'C'
document.querySelector('.save-keys').textContent = mod + 'Enter'
$('save').title = mod + 'Enter'

const store = createStore(window.orca.storage)
let library = emptyLibrary()
let activeTag = '', selected = 0, visible = [], ready = false
let view = 'list', editing, originalDraft, incoming, removed
let returnTo, lastTrigger, noticeTimer, undoTimer, readEpoch = 0
let alertText = '', alertType = 'info', failedOrder
let compact = false, sampleReturn
/** @type {ReturnType<typeof listTarget> | undefined} */
let quickReturn
const rows = createBatch($('list'))
const pending = new Set()

// A transient status (including a background error) must never consume the
// user's undo action. Keep the deletion and its deadline separate.
function renderNotice() {
  const undo = view === 'list' ? removed : null
  const waiting = undo?.state === 'waiting'
  const retry = undo?.state === 'retry'
  $('notice').className = alertType
  $('notice').classList.toggle('undo', !!undo)
  $('notice').querySelector('span').textContent = alertText || (undo ? t('已删除提示词', 'Prompt deleted') : '')
  $('undo').setAttribute('aria-disabled', String(waiting))
  const action = alertText ? t('撤销删除', 'Undo delete') : t('撤销', 'Undo')
  $('undo').textContent = waiting ? t('恢复中…', 'Restoring…') : retry ? t('重试撤销', 'Retry undo') : action
  show('undo', !!undo)
  show('dismiss-undo', retry)
  show('notice', !!alertText || !!undo)
}
function notice(message = '', type = 'info') {
  clearTimeout(noticeTimer)
  failedOrder = undefined
  alertText = message
  alertType = type
  renderNotice()
  if (message) noticeTimer = setTimeout(() => notice(), type === 'info' ? 2200 : 8000)
}
function dismissUndo() {
  removed = null
  renderNotice()
}
$('dismiss-undo').onclick = dismissUndo
function offerUndo(deleted) {
  clearTimeout(undoTimer)
  removed = deleted
  renderNotice()
  undoTimer = setTimeout(dismissUndo, 8000)
}
function report(error) {
  if (error instanceof LegacyPartsError) return offerCleanup(error)
  notice(error.message || t('操作失败，请重试', 'Something went wrong. Try again.'), 'error')
}
function offerCleanup(error) {
  const dialog = $('recover')
  if (dialog.open) return
  $('recover-cancel').onclick = () => dialog.close()
  $('recover-clear').onclick = async () => {
    dialog.close()
    try {
      await store.clearLegacyParts(error)
      notice(t('已清理临时数据，请重试保存。', 'Temporary data cleared. Retry your save.'))
    } catch (err) {
      report(err)
    }
  }
  dialog.showModal()
}
const itemById = (lib, id) => lib.items.find(i => i.id === id)
function ensureFresh(lib, item) {
  const current = itemById(lib, item.id)
  if (!current || current.title !== item.title || current.body !== item.body ||
      current.tags.length !== item.tags.length || current.tags.some((tag, i) => tag !== item.tags[i])) {
    throw new Error(t('这条提示词已在别处修改。请先保留草稿，再返回列表。', 'This prompt changed in another window. Copy your draft before returning to the list.'))
  }
}
async function update(key, change, after, fail = report, lockPins = false) {
  if (pending.has(key)) return
  pending.add(key)
  if (key === 'save') $('secondary').inert = true
  try {
    const onStale = () => {
      if (readState !== 'loading') void refresh()
    }
    const next = lockPins
      ? await pinOrder.withOrder((getOrder, stage) =>
        store.update((lib, revision) => change(lib, revision, getOrder, stage), onStale))
      : await store.update(change, onStale)
    library = next
    // A successful update also loaded the library. A newer queued refresh,
    // however, must finish before readers can rely on this snapshot.
    if (readState === 'failed') readState = 'ready'
    syncOrders()
    after?.()
  } catch (err) {
    fail(err)
  } finally {
    if (key === 'save') $('secondary').inert = false
    pending.delete(key)
  }
}
function allTags() {
  const tags = new Map()
  for (const item of library.items) {
    for (const tag of item.tags) if (!tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag)
  }
  return [...tags.values()]
}

function orderError(order, message = t('无法保存排序，请重新调整后重试', 'Could not save this order. Try moving the item again.')) {
  if (order === tagOrder && $('tag-picker').open) {
    $('tag-tip').classList.add('danger')
    $('tag-tip').textContent = message
  }
  notice(message, 'error')
  failedOrder = order
}
function moveOrder(order, next) {
  if (failedOrder === order) notice()
  order.set(next)
}
function renderTags() {
  const tags = tagOrder.value
  activeTag = tags.find(tag => tag.toLowerCase() === activeTag.toLowerCase()) ?? ''
  picker.render(tags, activeTag)
}
const tagOrder = orderPreference(window.orca.storage, 'tagOrder', reconcileTags, renderTags,
  message => orderError(tagOrder, message), store.isCurrent)
const pinOrder = orderPreference(window.orca.storage, 'pinnedOrder', reconcilePins, () => {
  if (view !== 'list') return
  quick.sync()
  redrawList()
}, message => orderError(pinOrder, message), store.isCurrent)
function listTarget() {
  const active = document.activeElement
  const row = active?.closest('.row')
  // Tab can move focus to a different row without changing search selection.
  const item = row ? visible.find(entry => entry.id === Number(row.getAttribute('data-id'))) : visible[selected]
  const action = row && active.getAttribute('data-action')
  return { item, action, scroll: $('list').scrollTop }
}
function redrawList({ item: previous, action, scroll } = listTarget()) {
  renderList(previous?.id ?? -1, null, true, scroll)
  const list = $('list')
  const current = visible[selected]
  const button = list.children[selected]?.querySelector('[data-action=' + (action || 'preview') + ']')
  if (!samePrompt(previous, current) || !inView(list, button) ||
      (action === 'pin' && previous.pinned !== current.pinned)) {
    select(-1)
    if (action) $('search').focus({ preventScroll: true })
  } else if (action && button instanceof HTMLElement) button.focus({ preventScroll: true })
}
let readState = 'loading'
function canUseLibrary() {
  if (!store.checkingForChanges && readState === 'ready') return true
  notice(t('提示词库正在重新读取，请稍后重试。', 'Refreshing the library. Try again in a moment.'), 'error')
  if (readState === 'failed' && !store.checkingForChanges) void refresh()
  return false
}
function canActivate(item) {
  if (!canUseLibrary()) return false
  const current = itemById(library, item.id)
  // A copy changes recency and may recreate unchanged items. Compare the
  // rendered text, not object identity. Never defer a clipboard write.
  if (samePrompt(item, current)) return true
  if (view === 'list') redrawList()
  notice(view === 'fill'
    ? t('提示词已在别处修改或删除。请保留填写内容，再返回列表。',
      'This prompt changed or was deleted. Keep your input before returning to the list.')
    : t('提示词已在别处修改或删除，请从列表重新选择。',
      'This prompt changed or was deleted. Select it again from the list.'), 'error')
  return false
}
const quick = createQuickAccess({
  storage: window.orca.storage,
  items: () => orderPinned(library.items, pinOrder.value),
  onSlotsChange() {
    // Changing shortcuts in another window must not replace a focused row.
    for (const row of $('list').querySelectorAll('.row')) {
      setRowShortcut(row, quick.shortcutFor(Number(row.getAttribute('data-id'))))
    }
  },
  notify: message => notice(message, 'error'),
  activate(item) {
    if (fields(item.body).length) {
      if (!canActivate(item)) return
      quickReturn = listTarget()
      openReader(item, true)
    } else {
      copyItem(item, item.body, $('quick'), t('已复制「' + item.title + '」', 'Copied “' + item.title + '”'))
    }
  }
})
const pinnedIds = lib => lib.items.filter(item => item.pinned).map(item => item.id)
function syncOrders() {
  tagOrder.sync(allTags())
  pinOrder.sync(pinnedIds(library))
  quick.sync()
}
const picker = createTagPicker(tag => {
  activeTag = tag
  renderList()
  focusActiveTag()
}, next => {
  moveOrder(tagOrder, next)
  renderTags()
})
function focusActiveTag() {
  const active = $('tags-list').querySelector('[aria-pressed=true]')
  if (active instanceof HTMLButtonElement) active.focus({ preventScroll: true })
}
/** @type {ReturnType<typeof createEditorTags>} */
let editorTags

// Reorder takes a snapshot of the visible grips. Include every filtered pin
// before it computes drag targets and keyboard destinations such as End.
function preparePinMove(event) {
  if (!event.target.closest('[data-action=move]')) return
  const firstUnpinned = visible.findIndex(item => !item.pinned)
  rows.ensure(firstUnpinned < 0 ? visible.length : firstUnpinned)
}
$('list').addEventListener('pointerdown', preparePinMove, true)
$('list').addEventListener('keydown', preparePinMove, true)

const cancelPinDrag = enableReorder($('list'), '.row:has([data-action=move])', (from, to) => {
  const ids = visible.filter(item => item.pinned).map(item => item.id)
  const next = moveVisible(pinOrder.value, ids, from, to)
  if (next === pinOrder.value) return
  moveOrder(pinOrder, next)
  renderList(ids[from], 'move', true)
  document.activeElement.scrollIntoView({ block: 'nearest' })
})
// One listener for the list, including rows replaced while searching or pinning.
$('list').onclick = event => {
  if (!(event.target instanceof Element)) return
  const row = event.target.closest('.row')
  if (!(row instanceof HTMLElement)) return
  const target = event.target.closest('button')
  if (!target && (window.getSelection()?.toString() || event.target.closest('.details'))) return
  if (!event.detail && target && !inView($('list'), target)) {
    select(-1)
    $('search').focus()
    return
  }
  const action = target?.dataset.action || 'preview'
  if (action === 'move') return
  const id = Number(row.dataset.id)
  const index = visible.findIndex(i => i.id === id)
  const item = visible[index]
  if (!item) return
  select(index)
  if (action === 'copy') return copyItem(item, item.body, target)
  if (action === 'pin') return update('pin-' + item.id, lib => {
    // Honor the requested state even if another window already set it.
    if (itemById(lib, item.id)?.pinned === !item.pinned) return lib
    return togglePin(lib, item.id)
  }, () => {
    if (view === 'list' && document.activeElement === target) renderList(item.id, 'pin')
    else refreshView()
  })
  if (!canActivate(item)) return
  lastTrigger = target || row.querySelector('.row-title')
  if (action === 'edit') openEditor(item)
  else openReader(item, action === 'fill')
}

function select(index, scroll = false) {
  const list = $('list')
  selected = visible.length ? Math.min(index, visible.length - 1) : index
  showSearchHint(visible[selected], !!$('search').value.trim(), !!activeTag, visible.length > 0)
  list.querySelector('.selected')?.classList.remove('selected')
  if (selected < 0 || !visible.length) return
  rows.ensure(selected + 1)
  const row = list.children[selected]
  row.classList.add('selected')
  if (scroll) row.scrollIntoView({ block: 'nearest' })
}
function readSample(item, target) {
  if (view === 'samples') sampleReturn = { button: target, scrollTop: $('content').scrollTop }
  openReader(item, false)
}
function renderSample(item, index) {
  return sampleRow(item, index, readSample, (text, target) => copyItem(null, text, target))
}
function showImported() {
  $('search').value = ''
  activeTag = curatedTag
  goHome()
  $('list').scrollTop = 0
  focusActiveTag()
}
function importCounts({ added, tagged }) {
  const counts = []
  if (added) counts.push(t(`新增 ${added} 条`, `${added} new`))
  if (tagged) counts.push(t(`补标签 ${tagged} 条`, `${tagged} to tag`))
  return counts.join(t('，', ', '))
}
async function importCurated() {
  let result
  await update('save', lib => {
    // A second panel may have changed the library since the preview.
    result = mergeCurated(lib, examples, curatedTag)
    return result.library
  }, () => {
    showImported()
    notice(t(importCounts(result) || '已全部导入', 'Collection imported'))
  })
  if (view === 'samples') $('import-curated').focus({ preventScroll: true })
}
function previewCurated() {
  const action = $('import-curated')
  const summary = $('curated-summary')
  try {
    const counts = importCounts(mergeCurated(library, examples, curatedTag))
    action.disabled = false
    action.classList.toggle('primary', !!counts)
    action.replaceChildren(icon(counts ? 'import' : 'book'), counts ? t('全部导入', 'Import all') : t('查看已导入', 'In library'))
    action.onclick = counts ? importCurated : showImported
    summary.className = ''
    summary.replaceChildren(node('span', 'tag', curatedTag),
      node('span', '', counts ? t('将' + counts, counts) : t(`${examples.length} 条均已导入`, 'All imported')))
  } catch (error) {
    action.disabled = true
    action.replaceChildren(icon('import'), t('全部导入', 'Import all'))
    summary.className = 'danger'
    summary.textContent = error.message + t('，仍可预览和复制。', ' You can still preview and copy.')
  }
}
function browseSamples() {
  openView('samples', t('精选提示词', 'Featured'))
  previewCurated()
  const list = $('sample-list')
  if (!list.childElementCount) list.append(...examples.map(renderSample))
  const target = sampleReturn?.button || list.querySelector('.sample')
  $('content').scrollTop = sampleReturn?.scrollTop ?? 0
  sampleReturn = null
  target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'nearest' })
}
$('featured').onclick = $('browse').onclick = browseSamples
$('sample-list').onkeydown = event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
  if (!(event.target instanceof Element)) return
  const row = event.target.closest('.sample-row')
  if (!row || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const list = $('sample-list')
  const next = {
    ArrowDown: row.nextElementSibling,
    ArrowUp: row.previousElementSibling,
    Home: list.firstElementChild,
    End: list.lastElementChild
  }
  const column = event.target.closest('.sample-copy') ? '.sample-copy' : '.sample'
  const target = next[event.key]?.querySelector(column)
  if (target instanceof HTMLButtonElement) target.focus()
}
function welcome() {
  const box = node('div', 'welcome')
  const intro = node('div', 'intro')
  const section = node('div', 'section')
  const all = button(t('浏览全部精选提示词', 'Browse all featured prompts'), null, null, t(`全部 ${examples.length} 条`, `All ${examples.length}`))
  all.id = 'browse-all'
  all.append(icon('arrow'))
  all.onclick = browseSamples
  section.append(icon('book'), node('h2', '', t('精选提示词', 'Featured')), all)
  intro.append(section, node('p', '', t('整理自数字生命卡兹克在 X 的分享', 'Adapted from @Khazix0918 on X')))
  const bring = button(t('导入 JSON', 'Import JSON'), 'import', null, t('导入 JSON 备份', 'Import a JSON backup'))
  bring.onclick = openImport
  const starter = button(t('试用填空模板', 'Try a starter template'), 'brace', null, t('试用填空模板', 'Try a starter template'))
  starter.onclick = () => showStarters(item => openReader(item, true))
  box.append(intro, ...examples.slice(0, 5).map(renderSample), starter, bring)
  return box
}
function setCompact(value) {
  compact = value
  $('compact').setAttribute('aria-pressed', String(value))
  $('compact').title = value ? t('显示正文摘要', 'Show excerpts') : t('切换紧凑视图', 'Use compact view')
  $('list').classList.toggle('compact', value)
}
$('compact').onclick = async () => {
  const id = visible[selected]?.id
  setCompact(!compact)
  renderList(id, null)
  try {
    await window.orca.storage.set('compact', compact)
  } catch {
    notice(t('视图已切换，但未能保存偏好', 'View changed, but the setting could not be saved.'), 'error')
  }
}
function resetFilters() {
  $('search').value = ''
  activeTag = ''
}
function renderList(focusId, action = 'copy', keepScroll = false, scroll = $('list').scrollTop) {
  if (!ready) return
  cancelPinDrag()
  const list = $('list')
  $('count').textContent = String(library.items.length)
  show('count', library.items.length > 0)
  show('featured', library.items.length > 0)
  show('filters', !!library.items.length)
  renderTags()
  const query = $('search').value
  const ordered = orderPinned(filterItems(library, query, activeTag), pinOrder.value)
  visible = rankMatches(ordered, query)
  const idx = visible.findIndex(i => i.id === focusId)
  show('clear', !!$('search').value)
  show('hint', !$('search').value)
  $('export').disabled = !library.items.length
  if (!library.items.length) {
    rows.clear()
    list.replaceChildren(welcome())
  } else if (!visible.length) {
    rows.clear()
    list.replaceChildren(emptyState(t('没有匹配的提示词', 'No matching prompts'), t('换个关键词，或清除当前筛选。', 'Try another word or clear the filters.'), t('清除筛选', 'Clear filters'), () => {
      resetFilters()
      renderList()
      $('search').focus()
    }, 'search'))
  } else {
    // A ranked result is not a projection of the manual pin order.
    const movable = !query.trim() && !!visible[1]?.pinned
    rows.reset(visible.length, index => {
      const item = visible[index]
      return promptRow(item, query, compact, movable, quick.shortcutFor(item.id))
    }, idx + 1)
  }
  if (keepScroll && visible.length) rows.restore(scroll)
  else list.scrollTop = 0
  // On a passive refresh, never transfer Enter to another prompt if the
  // original vanished. A query change or arrow key selects a result again.
  const lost = keepScroll && idx < 0 && (focusId != null || selected < 0)
  select(lost ? -1 : Math.max(0, idx), idx >= 0 && !keepScroll)
  if (idx >= 0 && action) {
    const target = list.children[idx].querySelector('[data-action=' + action + ']')
    if (target instanceof HTMLElement) target.focus({ preventScroll: true })
  }
}
const timers = new WeakMap()
function copyItem(item, text, target, message = t('已复制到剪贴板', 'Copied to clipboard')) {
  if (item?.id && !canActivate(item)) return false
  if (!copyPlain(text)) {
    $('manual').value = text
    $('fallback').showModal()
    $('manual').select()
    return false
  }
  clearTimeout(timers.get(target))
  target.classList.add('success')
  const symbol = target.dataset.icon || 'copy'
  target.querySelector('svg')?.replaceWith(icon('check'))
  timers.set(target, setTimeout(() => {
    target.classList.remove('success')
    target.querySelector('svg')?.replaceWith(icon(symbol))
  }, 1600))
  notice(message)
  if (item?.id) update(Symbol(), lib => recordCopy(lib, item.id), null, () =>
    notice(t('已复制，但未能保存最近使用顺序', 'Copied, but the recent order could not be saved.'), 'error'))
  return true
}
$('done').onclick = () => $('fallback').close()
$('fallback').onclose = () => { $('manual').value = '' }

function openView(next, heading) {
  cancelPinDrag()
  if (view === 'list' && next !== 'list') {
    returnTo = $('menu').contains(document.activeElement) ? $('tools') : document.activeElement
  }
  view = next
  notice()
  show('library', next === 'list')
  show('secondary', next !== 'list')
  $('heading').textContent = heading || ''
  $('content').scrollTop = 0
  const reading = next === 'fill' || next === 'preview'
  const edit = next === 'edit'
  const importing = next === 'import'
  show('editor', edit)
  show('remove', edit && !!editing?.id)
  show('reader', reading)
  show('edit-preview', reading)
  show('prompt-tools', next === 'preview' && !!editing?.id)
  show('importer', importing)
  show('guide', next === 'guide')
  show('samples', next === 'samples')
  show('import-curated', next === 'samples')
  show('save', edit)
  show('cancel', edit || importing)
  show('copy-preview', reading)
  show('fill', next === 'preview' && !!fields(editing.body).length)
  show('merge', importing)
  show('actions', reading || edit || importing)
  $('back').focus({ preventScroll: true })
}
function clearDraft() {
  uncertainDraft = null
  $('fields').replaceChildren()
  $('preview').replaceChildren()
  $('editor').reset()
  editorTags.reset()
  editing = originalDraft = null
}
function goHome(focusId) {
  // A copy has no id. Restore its source row on cancel, even after a list refresh.
  const source = lastTrigger?.closest('.row')
  const lastItem = editing
  const lastId = lastItem?.id ?? (source && Number(source.dataset.id))
  const origin = quickReturn
  quickReturn = undefined
  fileEpoch++
  sampleReturn = null
  openView('list')
  clearDraft()
  $('import-json').value = ''
  $('import-file').value = ''
  incoming = null
  if (focusId != null) {
    if (!filterItems(library, $('search').value, activeTag).some(i => i.id === focusId)) resetFilters()
    renderList(focusId)
  } else if (origin) {
    redrawList(origin)
    if (!origin.action) (returnTo?.offsetWidth ? returnTo : $('search')).focus({ preventScroll: true })
  } else {
    renderList(lastId, null, true)
    const ref = lastTrigger || (returnTo?.id ? $(returnTo.id) : returnTo)
    // If a template became plain text while filling it, Enter would now copy.
    const current = visible[selected]
    if (ref === $('search') && current && !samePrompt(lastItem, current) && !fields(current.body).length) select(-1)
    const action = ref?.dataset.action
    const btn = lastId && action && $('list').querySelector('[data-id="' + lastId + '"] [data-action="' + action + '"]')
    const sample = ref?.classList.contains('sample') && [...$('list').querySelectorAll('.sample')].find(el => el.getAttribute('title') === ref.title)
    const target = btn || sample || (ref?.offsetWidth ? ref : library.items.length ? $('search') : $('new'))
    target.focus({ preventScroll: true })
    if (btn) btn.scrollIntoView({ block: 'nearest' })
  }
  lastTrigger = returnTo = null
}
function draft() {
  return [$('title').value, $('body').value, JSON.stringify(editorTags.currentTags())]
}
function draftChanged() {
  return editorTags.pending() || draft().some((s, i) => s !== originalDraft[i])
}
function back() {
  if (pending.has('save')) return
  if (view === 'edit' && draftChanged()) {
    $('discard').showModal()
    return
  }
  leaveView()
}
function leaveView() {
  if (!sampleReturn) return goHome()
  clearDraft()
  browseSamples()
}
$('back').onclick = $('cancel').onclick = back
$('keep').onclick = () => $('discard').close()
$('drop').onclick = () => { $('discard').close(); leaveView() }
$('new').onclick = () => openEditor()
function openEditor(item) {
  uncertainDraft = null
  quickReturn = undefined
  editing = item
  const initial = item?.source ? curatedContent(item, curatedTag) : item
  openView('edit', item?.id ? t('编辑提示词', 'Edit prompt') : t('新建提示词', 'New prompt'))
  $('title').value = initial?.title ?? ''
  $('body').value = initial?.body ?? ''
  editorTags.reset(initial?.tags)
  originalDraft = draft()
  const focusTarget = item?.id || item?.source ? $('body') : $('title')
  focusTarget.focus()
}
$('insert-field').onclick = () => {
  const body = $('body')
  const { selectionStart: start, selectionEnd: end } = body
  const name = body.value.slice(start, end) || t('字段名', 'field')
  body.setRangeText('{{' + name + '}}', start, end)
  body.focus()
  body.setSelectionRange(start + 2, start + 2 + name.length)
}
// Built-in required-field messages follow Chromium's locale, which may
// differ from the language the user chose in Orca.
$('editor').addEventListener('invalid', event => {
  event.preventDefault()
  const missingTitle = $('title').validity.valueMissing
  const field = missingTitle ? $('title') : $('body')
  if (event.target !== field) return
  field.focus()
  notice(missingTitle ? t('请填写标题', 'Enter a title.') : t('请填写正文', 'Enter the prompt text.'), 'error')
}, true)
// Retry only against the exact previous head. If our candidate was
// published, finish its original UI action without applying it twice.
let uncertainDraft
function submitEditor(action, change, after) {
  const values = draft()
  let finish = after
  update('save', (lib, revision, order) => {
    const prior = uncertainDraft
    if (!prior || revision === prior.error.previous) return change(lib, order)
    if (revision === prior.error.revision && action === prior.action &&
        values.every((value, i) => value === prior.values[i]) && !editorTags.pending()) {
      finish = prior.after
      return lib
    }
    throw new Error(t('保存结果已变更。请先复制草稿，再返回列表核对。', 'The library changed. Copy your draft and return to the list to check the result.'))
  }, () => finish(), error => {
    if (error instanceof UnconfirmedSave) uncertainDraft = { error, action, values, after }
    report(error)
  }, action === 'delete')
}
$('editor').onsubmit = e => {
  e.preventDefault()
  if (!editorTags.validate()) return
  if (editing?.source && !draftChanged()) {
    const sample = editing
    let result
    return submitEditor('curated', lib => {
      result = mergeCurated(lib, [sample], curatedTag)
      return result.library
    }, () => {
      goHome(result.ids[0])
      notice(result.unchanged ? t('已在我的库中', 'Already in your library') : t('已保存', 'Saved'))
    })
  }
  const [title, body] = draft()
  const original = editing?.id ? editing : null
  // Input controls normalize newlines. Preserve untouched text even in a new copy.
  const content = {
    title: editing && title === originalDraft[0] ? editing.title : title,
    body: editing && body === originalDraft[1] ? editing.body : body,
    tags: editorTags.currentTags()
  }
  let focus
  submitEditor('save', lib => {
    if (original) ensureFresh(lib, original)
    focus = original?.id ?? lib.nextId
    return savePrompt(lib, { id: original?.id, ...content })
  }, () => { goHome(focus); notice(t('已保存', 'Saved')) })
}
$('remove').onclick = () => {
  if (draftChanged()) {
    notice(t('有未保存的修改，请先保存或取消编辑。', 'Save or discard your edits before deleting.'), 'error')
    return
  }
  const item = editing
  let deleted
  submitEditor('delete', async (lib, getOrder) => {
    ensureFresh(lib, item)
    // Another panel may have pinned or reordered the entry since editing began.
    const index = lib.items.findIndex(i => i.id === item.id)
    const pinSlot = lib.items[index].pinned ? reconcilePins(await getOrder(), pinnedIds(lib)).indexOf(item.id) : -1
    deleted = { item: lib.items[index], index, pinSlot, state: 'available' }
    return deletePrompt(lib, item.id)
  }, () => {
    goHome()
    offerUndo(deleted)
  })
}
$('undo').onclick = () => {
  if (!removed || pending.has('undo')) return
  clearTimeout(undoTimer)
  const deleted = removed
  const { item, index, pinSlot } = deleted
  deleted.state = 'waiting'
  notice()
  update('undo', async (lib, revision, getOrder, stage) => {
    // An earlier attempt may have committed, then been deleted again in
    // another panel. Only replay a lost acknowledgement on the old head.
    const prior = deleted.uncertain
    if (prior && revision !== prior.previous) {
      if (revision === prior.revision) return lib
      throw new Error(t('提示词库已更新，请核对撤销结果。', 'Library changed. Check the result of your undo.'))
    }
    const next = restorePrompt(lib, item, index)
    if (item.pinned) {
      // Reserve the slot before making the prompt visible. If the order
      // write fails, nothing was restored and the same Undo can be retried.
      const order = reconcilePins(await getOrder(), pinnedIds(next))
      await stage(restoreSlot(order, item.id, pinSlot))
    }
    return next
  }, () => {
    if (removed !== deleted) return refreshView()
    removed = null
    if (view === 'list' && document.activeElement === $('undo')) {
      renderList(item.id)
      notice(t('已恢复', 'Restored'))
    } else {
      refreshView()
      renderNotice()
    }
  }, error => {
    // A retry may need another writer to finish or a cleanup dialog to close.
    // Do not restart the short grace period after a failed attempt.
    if (removed === deleted) {
      if (error instanceof UnconfirmedSave) deleted.uncertain = error
      deleted.state = 'retry'
      renderNotice()
    }
    report(error)
  }, item.pinned)
}

function openReader(item, withFields) {
  editing = item
  $('edit-preview').replaceChildren(icon('edit'), item.id ? t('编辑', 'Edit') : t('存入我的库', 'Save to library'))
  openView(withFields ? 'fill' : 'preview', withFields ? t('填空复制', 'Fill in') : t('预览', 'Preview'))
  $('prompt-title').textContent = item.title
  show('sample-actions', !!item.source)
  if (item.source) {
    $('credit').textContent = t('数字生命卡兹克 · ' + (item.quoted ? '原文节选' : '整理版'), 'Adapted from @Khazix0918')
    $('source').onclick = () => copyItem(null, item.source, $('source'), t('已复制原帖链接', 'Source link copied'))
  }
  $('preview-label').textContent = withFields ? t('复制预览', 'Preview') : t('正文', 'Prompt')
  const resultLabel = quickReturn ? t('复制并返回', 'Copy & return') : t('复制结果', 'Copy result')
  $('copy-preview').replaceChildren(icon('copy'), withFields ? resultLabel : t('复制正文', 'Copy prompt'))
  $('fields').replaceChildren()
  const inputs = []
  if (withFields) {
    for (const name of fields(item.body)) {
      const label = node('label', '', name)
      const input = node('textarea', 'field-value')
      input.rows = 1
      input.placeholder = t('填写' + name, 'Enter ' + name)
      input.oninput = refresh
      label.append(input)
      $('fields').append(label)
      inputs.push([name, input])
    }
  }
  function refresh() {
    const values = Object.fromEntries(inputs.filter(([, el]) => el.value.trim()).map(([name, el]) => [name, el.value]))
    $('preview').textContent = withFields ? fill(item.body, values) : item.body
    $('copy-preview').disabled = inputs.some(([, el]) => !el.value.trim())
  }
  refresh()
  if (inputs.length) inputs[0][1].focus()
  else $('copy-preview').focus()
}
$('edit-preview').onclick = () => openEditor(editing)
$('fill').onclick = () => {
  if (!editing.id || canActivate(editing)) openReader(editing, true)
}
$('copy-preview').onclick = () => {
  const copied = copyItem(editing, $('preview').textContent, $('copy-preview'))
  if (copied && quickReturn) {
    goHome()
    notice(t('已复制到剪贴板', 'Copied to clipboard'))
  }
}

$('duplicate').onclick = () => {
  const { title, body, tags } = editing
  const names = new Set(library.items.map(item => item.title))
  let name = title + t('（副本）', ' (copy)')
  for (let i = 2; names.has(name); i++) name = title + t(`（副本 ${i}）`, ` (copy ${i})`)
  // Pass content only. The original id, pin and fill-in values belong to the source.
  openEditor({ title: name, body, tags: [...tags] })
  $('heading').textContent = t('另存为新提示词', 'Save a copy')
  $('title').select()
}

function bindMenu(triggerId, menuId) {
  const trigger = $(triggerId)
  const menu = $(menuId)
  const enabledButtons = () => [...menu.querySelectorAll('button')].filter(button => !button.disabled)
  function toggle(open) {
    menu.hidden = !open
    trigger.setAttribute('aria-expanded', String(open))
  }
  trigger.onclick = () => {
    toggle(menu.hidden)
    if (!menu.hidden) enabledButtons()[0]?.focus()
  }
  menu.onkeydown = event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const actions = enabledButtons()
    if (!actions.length) return
    const index = actions.findIndex(button => button === document.activeElement)
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: actions.length - 1 }
    actions[(next[event.key] + actions.length) % actions.length].focus()
  }
  document.addEventListener('click', event => {
    if (!menu.hidden && event.target instanceof Node && !trigger.contains(event.target)) toggle(false)
  })
  /** @param {FocusEvent} event */
  function closeOnExit(event) {
    const target = event.relatedTarget
    if (!menu.hidden && target instanceof Node && !trigger.contains(target) && !menu.contains(target)) toggle(false)
  }
  trigger.addEventListener('focusout', closeOnExit)
  menu.addEventListener('focusout', closeOnExit)
  return () => {
    if (menu.hidden) return false
    toggle(false)
    trigger.focus()
    return true
  }
}
const closeTools = bindMenu('tools', 'menu')
const closePromptTools = bindMenu('prompt-tools', 'prompt-menu')
$('help').onclick = () => openView('guide', t('使用技巧', 'Tips'))
$('export').onclick = async () => {
  if (!canUseLibrary()) return
  if (pending.size) {
    notice(t('提示词库正在保存，请稍后再导出。', 'Saving the library. Try exporting again shortly.'), 'error')
    return
  }
  const snapshot = library
  try {
    // The host may have accepted a write without delivering the event yet.
    // Check only the head, never wait for a writer or hold a lock in a dialog.
    if (!await store.isCurrent() || library !== snapshot || pending.size ||
        store.checkingForChanges || readState !== 'ready') {
      if (readState !== 'loading') void refresh()
      notice(t('提示词库正在更新，请核对列表后重新导出。',
        'The library is updating. Check the list and export again.'), 'error')
      return
    }
    const response = await window.orca.files.saveAs({
      suggestedName: 'promptkit-' + new Date().toISOString().slice(0, 10) + '.json',
      mimeType: 'application/json',
      data: JSON.stringify(snapshot, null, 2)
    })
    if (response.status === 'saved') notice(t(`已导出 ${snapshot.items.length} 条提示词`, `Exported ${snapshot.items.length}`))
  } catch {
    notice(t('导出失败，请检查保存位置后重试', 'Export failed. Check the destination and try again.'), 'error')
  }
}
let fileEpoch = 0
function openImport() {
  openView('import', t('导入提示词', 'Import prompts'))
  review('')
}
$('import').onclick = openImport
function review(text) {
  $('merge').disabled = true
  incoming = null
  const summary = $('summary')
  summary.replaceChildren()
  if (!text.trim()) return
  try {
    const data = parseImport(text)
    const { library: merged, added, skipped } = mergeLibrary(library, data)
    if (new TextEncoder().encode(JSON.stringify(merged)).length > MAX_LIBRARY_BYTES) throw new Error(t('合并后超过 1 MiB，请减少条目。', 'This would exceed 1 MiB. Import fewer prompts.'))
    summary.append(node('strong', '', t(`新增 ${added} 条，跳过 ${skipped} 条重复内容`,
      `${added} new, ${skipped} duplicates skipped`)))
    for (const item of merged.items.slice(library.items.length, library.items.length + 4)) {
      summary.append(node('p', '', item.title))
    }
    if (added > 4) summary.append('…')
    incoming = data
    $('merge').disabled = !added
  } catch (error) {
    summary.append(node('span', 'danger', error.message))
  }
}
$('import-json').oninput = () => {
  fileEpoch++
  $('import-file').value = ''
  review($('import-json').value)
}
$('import-file').onchange = async () => {
  const file = $('import-file').files[0]
  if (!file) return
  const token = ++fileEpoch
  $('import-json').value = ''
  review('')
  try {
    if (file.size > 8 * MAX_LIBRARY_BYTES) throw new Error(t('文件过大，请选择 8 MiB 以内的 JSON 文件。', 'Choose a JSON file up to 8 MiB.'))
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    if (token === fileEpoch && view === 'import') review(text)
  } catch {
    if (token === fileEpoch) notice(t('请选择 8 MiB 以内的 UTF-8 JSON 文件，或直接粘贴内容。', 'Choose a UTF-8 JSON file up to 8 MiB, or paste the text.'), 'error')
  }
}
$('merge').onclick = () => {
  const data = incoming
  if (!data) return
  let result
  update('save', lib => {
    result = mergeLibrary(lib, data)
    return result.library
  }, () => {
    resetFilters()
    goHome()
    $('list').scrollTop = 0
    notice(t(`已导入 ${result.added} 条提示词`, `Imported ${result.added}`))
  })
}

$('search').oninput = event => { if (!composing(event)) renderList() }
$('search').addEventListener('compositionend', () => renderList())
$('clear').onclick = () => {
  $('search').value = ''
  renderList()
  $('search').focus()
}
document.addEventListener('keydown', e => {
  if (composing(e) || document.querySelector('dialog[open]')) return
  if (justComposed(e)) {
    e.preventDefault()
    return
  }
  // Holding Enter across a view change must not insert a newline into a
  // newly focused field, submit a draft or click the next action.
  if (e.repeat && e.key === 'Enter' && (e.target === $('title') ||
      e.target instanceof HTMLButtonElement || (e.target instanceof HTMLTextAreaElement &&
      e.target.classList.contains('field-value')))) {
    e.preventDefault()
    return
  }
  if (e.key === 'Escape') {
    if (e.repeat) return
    if (!closeTools() && !closePromptTools()) {
      if (view !== 'list') back()
      else if ($('search').value || activeTag) {
        if (!$('search').value.trim()) activeTag = ''
        $('search').value = ''
        renderList()
        $('search').focus()
      } else return
    }
    e.preventDefault()
    e.stopPropagation()
    return
  }
  if (view !== 'list') {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.repeat) {
      e.preventDefault()
      if (view === 'edit') $('editor').requestSubmit()
      if (view === 'fill') $('copy-preview').click()
    }
    return
  }
  if (!ready || !$('menu').hidden) return
  if (quick.handleKey(e) || e.ctrlKey || e.altKey || e.metaKey) return
  if (e.key === '/' && e.target !== $('search') && library.items.length) {
    e.preventDefault()
    $('search').focus()
    $('search').select()
  }
  if (e.target !== $('search') || !visible.length) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    select(Math.max(0, selected + (e.key === 'ArrowDown' ? 1 : -1)), true)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    if (e.repeat || selected < 0) return
    if (!inView($('list'), $('list').children[selected]?.querySelector('.row-title'))) {
      select(-1)
      return
    }
    const item = visible[selected]
    if (fields(item.body).length) {
      if (canActivate(item)) openReader(item, true)
      return
    }
    if (!e.shiftKey) {
      const target = $('list').children[selected].querySelector('[data-action=copy]')
      if (copyItem(item, item.body, target)) $('search').select()
    }
  }
})

function refreshView() {
  if (view === 'list') redrawList()
  else if (view === 'samples') previewCurated()
  else if (view === 'import' && incoming) review(JSON.stringify(incoming))
}
async function refresh() {
  const seq = ++readEpoch
  readState = 'loading'
  try {
    const fresh = await store.read()
    if (seq !== readEpoch) return
    library = fresh
    syncOrders()
    const first = !ready
    ready = true
    readState = 'ready'
    $('new').disabled = $('tools').disabled = false
    if (first) renderList()
    else refreshView()
    if (first && library.items.length) $('search').focus()
  } catch (error) {
    if (seq !== readEpoch) return
    readState = 'failed'
    if (ready) return report(error)
    show('filters', false)
    show('shortcuts', false)
    $('list').replaceChildren(emptyState(t('暂时无法打开提示词库', 'Could not open your library'), error.message, t('重试', 'Try again'), refresh))
  }
}
async function start() {
  // Orca sends its locale with the frame handshake. Before then orca.locale
  // may still report the browser language instead of the host preference.
  const isCompact = await window.orca.storage.get('compact').catch(() => false)
  localize(window.orca.locale || navigator.language)
  editorTags = createEditorTags(() => tagOrder.value)
  curatedTag = t(sourceTag, 'Khazix prompts')
  examples = t(originals, englishExamples)
  for (const el of document.querySelectorAll('[data-icon]')) el.prepend(icon(el.getAttribute('data-icon')))
  setupLibraryTools({ closeMenu: closeTools, onFill: item => openReader(item, true) })
  $('quick').onclick = () => { if (ready) quick.open() }
  document.body.hidden = false
  await Promise.all([tagOrder.load(), pinOrder.load(), quick.load()])
  setCompact(isCompact === true)
  store.watch(refresh)
  await refresh()
}
start()

import { emptyLibrary, savePrompt, togglePin, recordCopy, deletePrompt, restorePrompt,
  filterItems, rankMatches, fields, fill, curatedContent, mergeCurated, mergeLibrary, parseImport } from './model.js'
import { createStore, MAX_LIBRARY_BYTES } from './storage.js'
import { moveVisible, orderPinned, reconcilePins, reconcileTags, restoreSlot } from './order.js'
import { orderPreference } from './preference.js'
import { enableReorder } from './reorder.js'
import { createTagPicker } from './tag-picker.js'
import { createEditorTags } from './editor-tags.js'
import { icon } from './icons.js'
import { copyPlain } from './clipboard.js'
import { byId as $, node, button, promptRow, emptyState, sampleRow } from './views.js'
import { curatedTag, examples } from './examples.js'

const show = (id, visible) => { $(id).hidden = !visible }
for (const el of document.querySelectorAll('[data-icon]')) el.prepend(icon(el.getAttribute('data-icon')))
const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'
$('copy-keys').textContent = mod + 'C'
document.querySelector('.save-keys').textContent = mod + 'Enter'
$('save').title = mod + 'Enter'

const store = createStore(window.orca.storage)
let library = emptyLibrary()
let activeTag = '', selected = 0, visible = [], ready = false
let view = 'list', editing, originalDraft, incoming, removed
let returnTo, lastTrigger, noticeTimer, readEpoch = 0
let compact = false, sampleReturn
const pending = new Set()

function notice(message = '', type = 'info') {
  clearTimeout(noticeTimer)
  $('notice').className = type
  $('notice').querySelector('span').textContent = message
  show('undo', type === 'undo')
  show('notice', !!message)
  if (message) noticeTimer = setTimeout(() => show('notice', false), type === 'info' ? 2200 : 8000)
}
function report(error) {
  notice(error.message || '操作失败，请重试', 'error')
}
const itemById = (lib, id) => lib.items.find(i => i.id === id)
function ensureFresh(lib, item) {
  const current = itemById(lib, item.id)
  if (!current || current.title !== item.title || current.body !== item.body ||
      current.tags.length !== item.tags.length || current.tags.some((tag, i) => tag !== item.tags[i])) {
    throw new Error('这条提示词已在别处修改。请先保留草稿，再返回列表。')
  }
}
async function update(key, change, after, fail = report) {
  if (pending.has(key)) return
  pending.add(key)
  if (key === 'save') $('secondary').inert = true
  try {
    const next = await store.update(change)
    readEpoch++
    library = next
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

function orderError() {
  const message = '无法保存排序，请重新调整后重试'
  if ($('tag-picker').open) {
    $('tag-tip').classList.add('danger')
    $('tag-tip').textContent = message
  }
  if (!$('notice').hidden && !$('undo').hidden) {
    notice('已删除提示词。' + message, 'undo')
    $('notice').classList.add('error')
  } else notice(message, 'error')
}
function renderTags() {
  const tags = tagOrder.value
  activeTag = tags.find(tag => tag.toLowerCase() === activeTag.toLowerCase()) ?? ''
  picker.render(tags, activeTag)
}
const tagOrder = orderPreference(window.orca.storage, 'tagOrder', reconcileTags, renderTags, orderError)
const pinOrder = orderPreference(window.orca.storage, 'pinnedOrder', reconcilePins, () => {
  if (view !== 'list') return
  const active = document.activeElement
  const row = active?.closest('.row')
  const id = row ? Number(row.getAttribute('data-id')) : visible[selected]?.id
  renderList(id, active?.getAttribute('data-action') || null, true)
}, orderError)
function syncOrders() {
  tagOrder.sync(allTags())
  pinOrder.sync(library.items.filter(item => item.pinned).map(item => item.id))
}
const picker = createTagPicker(tag => {
  activeTag = tag
  renderList()
  focusActiveTag()
}, next => {
  tagOrder.set(next)
  renderTags()
})
function focusActiveTag() {
  const active = $('tags-list').querySelector('[aria-pressed=true]')
  if (active instanceof HTMLButtonElement) active.focus({ preventScroll: true })
}
const editorTags = createEditorTags(() => tagOrder.value)

const cancelPinDrag = enableReorder($('list'), '.row:has([data-action=move])', (from, to) => {
  const ids = visible.filter(item => item.pinned).map(item => item.id)
  const next = moveVisible(pinOrder.value, ids, from, to)
  if (next === pinOrder.value) return
  pinOrder.set(next)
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
  const action = target?.dataset.action || 'preview'
  if (action === 'move') return
  const item = itemById(library, Number(row.dataset.id))
  if (!item) return
  select(visible.findIndex(i => i.id === item.id))
  if (action === 'copy') return copyItem(item, item.body, target)
  if (action === 'pin') return update('pin', lib => togglePin(lib, item.id), () => {
    renderList(item.id, 'pin')
  })
  lastTrigger = target || row.querySelector('.row-title')
  if (action === 'edit') openEditor(item)
  else openReader(item, action === 'fill')
}

function select(index, scroll = false) {
  const list = $('list')
  selected = Math.max(0, Math.min(index, visible.length - 1))
  list.querySelector('.selected')?.classList.remove('selected')
  const row = list.children[selected]
  if (!visible.length || !row) return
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
  if (added) counts.push('新增 ' + added + ' 条')
  if (tagged) counts.push('补标签 ' + tagged + ' 条')
  return counts.join('，')
}
async function importCurated() {
  let result
  await update('save', lib => {
    // A second panel may have changed the library since the preview.
    result = mergeCurated(lib, examples, curatedTag)
    return result.library
  }, () => {
    showImported()
    notice(importCounts(result) || '已全部导入')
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
    action.replaceChildren(icon(counts ? 'import' : 'book'), counts ? '全部导入' : '查看已导入')
    action.onclick = counts ? importCurated : showImported
    summary.className = ''
    summary.replaceChildren(node('span', 'tag', curatedTag),
      node('span', '', counts ? '将' + counts : examples.length + ' 条均已导入'))
  } catch (error) {
    action.disabled = true
    action.replaceChildren(icon('import'), '全部导入')
    summary.className = 'danger'
    summary.textContent = error.message + '，仍可预览和复制。'
  }
}
function browseSamples() {
  openView('samples', '精选提示词')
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
  const all = button('浏览全部精选提示词', null, null, '全部 ' + examples.length + ' 条')
  all.id = 'browse-all'
  all.append(icon('arrow'))
  all.onclick = browseSamples
  section.append(icon('book'), node('h2', '', '精选提示词'), all)
  intro.append(section, node('p', '', '整理自数字生命卡兹克在 X 的分享'))
  const bring = button('导入 JSON', 'import', null, '导入 JSON 备份')
  bring.onclick = openImport
  box.append(intro, ...examples.slice(0, 5).map(renderSample), bring)
  return box
}
function setCompact(value) {
  compact = value
  $('compact').setAttribute('aria-pressed', String(value))
  $('compact').title = value ? '显示正文摘要' : '切换紧凑视图'
  $('list').classList.toggle('compact', value)
}
$('compact').onclick = async () => {
  const id = visible[selected]?.id
  setCompact(!compact)
  renderList(id, null)
  try {
    await window.orca.storage.set('compact', compact)
  } catch {
    notice('视图已切换，但未能保存偏好', 'error')
  }
}
function resetFilters() {
  $('search').value = ''
  activeTag = ''
}
function renderList(focusId, action = 'copy', keepScroll = false) {
  if (!ready) return
  cancelPinDrag()
  const list = $('list')
  const scroll = list.scrollTop
  $('count').textContent = String(library.items.length)
  show('count', library.items.length > 0)
  show('featured', library.items.length > 0)
  show('filters', !!library.items.length)
  renderTags()
  const query = $('search').value
  const ordered = orderPinned(filterItems(library, query, activeTag), pinOrder.value)
  visible = rankMatches(ordered, query)
  show('clear', !!$('search').value)
  show('hint', !$('search').value)
  show('shortcuts', !!visible.length)
  $('export').disabled = !library.items.length
  if (!library.items.length) {
    list.replaceChildren(welcome())
  } else if (!visible.length) {
    list.replaceChildren(emptyState('没有匹配的提示词', '换个关键词，或清除当前筛选。', '清除筛选', () => {
      resetFilters()
      renderList()
      $('search').focus()
    }, 'search'))
  } else {
    // A ranked result is not a projection of the manual pin order.
    const movable = !query.trim() && !!visible[1]?.pinned
    list.replaceChildren(...visible.map(item => promptRow(item, query, compact, movable)))
  }
  list.scrollTop = keepScroll ? scroll : 0
  const idx = visible.findIndex(i => i.id === focusId)
  select(idx, idx >= 0 && !keepScroll)
  if (idx >= 0 && action) {
    const target = list.children[idx].querySelector('[data-action=' + action + ']')
    if (target instanceof HTMLElement) target.focus({ preventScroll: true })
  }
}
const timers = new WeakMap()
function copyItem(item, text, target, message = '已复制到剪贴板') {
  if (!copyPlain(text)) {
    $('manual').value = text
    $('fallback').showModal()
    $('manual').select()
    return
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
  if (item?.id) update(Symbol(), lib => recordCopy(lib, item.id), null, () => notice('已复制，但未能保存最近使用顺序', 'error'))
}
$('done').onclick = () => $('fallback').close()
$('fallback').onclose = () => { $('manual').value = '' }

function openView(next, heading) {
  cancelPinDrag()
  notice()
  if (view === 'list' && next !== 'list') {
    returnTo = $('menu').contains(document.activeElement) ? $('tools') : document.activeElement
  }
  view = next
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
  $('fields').replaceChildren()
  $('preview').replaceChildren()
  $('editor').reset()
  editorTags.reset()
  editing = originalDraft = null
}
function goHome(focusId) {
  // A copy has no id. Restore its source row on cancel, even after a list refresh.
  const source = lastTrigger?.closest('.row')
  const lastId = editing?.id ?? (source && Number(source.dataset.id))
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
  } else {
    renderList(lastId, null, true)
    const ref = lastTrigger || (returnTo?.id ? $(returnTo.id) : returnTo)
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
  editing = item
  const initial = item?.source ? curatedContent(item, curatedTag) : item
  openView('edit', item?.id ? '编辑提示词' : '新建提示词')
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
  const name = body.value.slice(start, end) || '字段名'
  body.setRangeText('{{' + name + '}}', start, end)
  body.focus()
  body.setSelectionRange(start + 2, start + 2 + name.length)
}
$('editor').onsubmit = e => {
  e.preventDefault()
  if (!editorTags.validate()) return
  if (editing?.source && !draftChanged()) {
    const sample = editing
    let result
    return update('save', lib => {
      result = mergeCurated(lib, [sample], curatedTag)
      return result.library
    }, () => {
      goHome(result.ids[0])
      notice(result.unchanged ? '已在我的库中' : '已保存')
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
  update('save', lib => {
    if (original) ensureFresh(lib, original)
    focus = original?.id ?? lib.nextId
    return savePrompt(lib, { id: original?.id, ...content })
  }, () => { goHome(focus); notice('已保存') })
}
$('remove').onclick = () => {
  if (draftChanged()) {
    notice('有未保存的修改，请先保存或取消编辑。', 'error')
    return
  }
  const item = editing
  let deleted
  update('save', lib => {
    ensureFresh(lib, item)
    // Another panel may have pinned or reordered the entry since editing began.
    const index = lib.items.findIndex(i => i.id === item.id)
    deleted = { item: lib.items[index], index, pinSlot: pinOrder.value.indexOf(item.id) }
    return deletePrompt(lib, item.id)
  }, () => {
    removed = deleted
    goHome()
    notice('已删除提示词', 'undo')
  })
}
$('undo').onclick = () => {
  const { item, index, pinSlot } = removed
  update('undo', lib => restorePrompt(lib, item, index), () => {
    if (item.pinned && pinSlot >= 0) pinOrder.set(restoreSlot(pinOrder.value, item.id, pinSlot))
    removed = null
    renderList(item.id)
    notice('已恢复')
  })
}

function openReader(item, withFields) {
  editing = item
  $('edit-preview').replaceChildren(icon('edit'), item.id ? '编辑' : '存入我的库')
  openView(withFields ? 'fill' : 'preview', withFields ? '填空复制' : '预览')
  $('prompt-title').textContent = item.title
  show('sample-actions', !!item.source)
  if (item.source) {
    $('credit').textContent = '数字生命卡兹克 · ' + (item.quoted ? '原文节选' : '整理版')
    $('source').onclick = () => copyItem(null, item.source, $('source'), '已复制原帖链接')
  }
  $('preview-label').textContent = withFields ? '复制预览' : '正文'
  $('copy-preview').replaceChildren(icon('copy'), withFields ? '复制结果' : '复制正文')
  $('fields').replaceChildren()
  const inputs = []
  if (withFields) {
    for (const name of fields(item.body)) {
      const label = node('label', '', name)
      const input = node('textarea', 'field-value')
      input.rows = 1
      input.placeholder = '填写' + name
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
$('fill').onclick = () => openReader(editing, true)
$('copy-preview').onclick = () => copyItem(editing, $('preview').textContent, $('copy-preview'))

$('duplicate').onclick = () => {
  const { title, body, tags } = editing
  const names = new Set(library.items.map(item => item.title))
  let name = title + '（副本）'
  for (let i = 2; names.has(name); i++) name = title + '（副本 ' + i + '）'
  // Pass content only. The original id, pin and fill-in values belong to the source.
  openEditor({ title: name, body, tags: [...tags] })
  $('heading').textContent = '另存为新提示词'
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
$('help').onclick = () => openView('guide', '使用技巧')
$('export').onclick = async () => {
  try {
    const response = await window.orca.files.saveAs({
      suggestedName: 'promptkit-' + new Date().toISOString().slice(0, 10) + '.json',
      mimeType: 'application/json',
      data: JSON.stringify(library, null, 2)
    })
    if (response.status === 'saved') notice('已导出 ' + library.items.length + ' 条提示词')
  } catch {
    notice('导出失败，请检查保存位置后重试', 'error')
  }
}
let fileEpoch = 0
function openImport() {
  openView('import', '导入提示词')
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
    if (new TextEncoder().encode(JSON.stringify(merged)).length > MAX_LIBRARY_BYTES) throw new Error('合并后超过 1 MiB，请减少条目。')
    summary.append(node('strong', '', '新增 ' + added + ' 条，跳过 ' + skipped + ' 条重复内容'))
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
    if (file.size > 8 * MAX_LIBRARY_BYTES) throw new Error('文件过大，请选择 8 MiB 以内的 JSON 文件。')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    if (token === fileEpoch && view === 'import') review(text)
  } catch {
    if (token === fileEpoch) notice('请选择 8 MiB 以内的 UTF-8 JSON 文件，或直接粘贴内容。', 'error')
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
    notice('已导入 ' + result.added + ' 条提示词')
  })
}

$('search').oninput = () => renderList()
$('clear').onclick = () => {
  $('search').value = ''
  renderList()
  $('search').focus()
}
document.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229 || document.querySelector('dialog[open]')) return
  // Holding Enter across a view change must not submit a draft or click its next action.
  if (e.repeat && e.key === 'Enter' && (e.target === $('title') || e.target instanceof HTMLButtonElement)) {
    e.preventDefault()
    return
  }
  if (e.key === 'Escape') {
    if (!closeTools() && !closePromptTools()) {
      if (view !== 'list') back()
      else if ($('search').value || activeTag) {
        resetFilters()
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
  if (!ready || !$('menu').hidden || e.ctrlKey || e.altKey || e.metaKey) return
  if (e.key === '/' && e.target !== $('search') && library.items.length) {
    e.preventDefault()
    $('search').focus()
    $('search').select()
  }
  if (e.target !== $('search') || !visible.length) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    select(selected + (e.key === 'ArrowDown' ? 1 : -1), true)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    if (e.repeat) return
    const row = $('list').children[selected]
    const item = visible[selected]
    if (e.shiftKey && fields(item.body).length) openReader(item, true)
    else if (!e.shiftKey) copyItem(item, item.body, row.querySelector('[data-action=copy]'))
  }
})

async function refresh() {
  const seq = ++readEpoch
  try {
    const fresh = await store.read()
    if (seq !== readEpoch) return
    library = fresh
    syncOrders()
    const first = !ready
    ready = true
    $('new').disabled = $('tools').disabled = false
    if (view === 'list') renderList(null, null, !first)
    else if (view === 'samples') previewCurated()
    else if (view === 'import' && incoming) review(JSON.stringify(incoming))
    if (first && library.items.length) $('search').focus()
  } catch (error) {
    if (seq !== readEpoch) return
    if (ready) return report(error)
    show('filters', false)
    show('shortcuts', false)
    $('list').replaceChildren(emptyState('暂时无法打开提示词库', error.message, '重试', refresh))
  }
}
async function start() {
  const [isCompact] = await Promise.all([
    window.orca.storage.get('compact').catch(() => false),
    tagOrder.load(),
    pinOrder.load()
  ])
  setCompact(isCompact === true)
  store.watch(refresh)
  await refresh()
}
start()

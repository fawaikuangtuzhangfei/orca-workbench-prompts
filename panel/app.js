import { emptyLibrary, savePrompt, togglePin, recordCopy, deletePrompt, restorePrompt,
  filterItems, excerpt, fields, fill, mergeLibrary, parseImport } from './model.js'
import { createStore, MAX_LIBRARY_BYTES } from './storage.js'
import { icon } from './icons.js'
import { copyPlain } from './clipboard.js'
import { examples } from './examples.js'

const $ = id => document.getElementById(id)
const show = (id, visible) => { $(id).hidden = !visible }
function node(tag, cls = '', text = '') {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = text
  return el
}
function button(label, symbol, action, text = '') {
  const el = node('button', '', text)
  el.type = 'button'
  el.title = label
  el.setAttribute('aria-label', label)
  if (symbol) el.prepend(icon(symbol))
  if (action) el.dataset.action = action
  return el
}
for (const el of document.querySelectorAll('[data-icon]')) el.prepend(icon(el.dataset.icon))
const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'
$('copy-keys').textContent = mod + 'C'
document.querySelector('.save-keys').textContent = mod + 'Enter'
$('save').title = mod + 'Enter'

const store = createStore(window.orca.storage)
let library = emptyLibrary()
let activeTag = '', selected = 0, visible = [], ready = false
let view = 'list', editing, originalDraft, incoming, removed
let returnTo, lastTrigger, noticeTimer, readEpoch = 0
let compact = false, exampleIndex = -1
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
      current.tags.join('\n') !== item.tags.join('\n')) {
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

function renderTags() {
  const tags = allTags()
  activeTag = tags.find(tag => tag.toLowerCase() === activeTag.toLowerCase()) ?? ''
  const bar = $('tags-list')
  if (!tags.length) return bar.replaceChildren()
  const pos = bar.scrollLeft
  bar.replaceChildren(...['', ...tags].map(tag => {
    const btn = button(tag || '全部', null, null, tag || '全部')
    btn.setAttribute('aria-pressed', String(tag === activeTag))
    btn.onclick = () => {
      activeTag = tag
      renderList()
      const focus = bar.querySelector('[aria-pressed=true]')
      focus?.focus({ preventScroll: true })
      focus?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    return btn
  }))
  bar.scrollLeft = pos
}
for (const id of ['tags-list', 'suggestions']) {
  $(id).addEventListener('wheel', event => {
    const bar = event.currentTarget
    if (event.deltaX || event.ctrlKey || bar.scrollWidth <= bar.clientWidth) return
    const previous = bar.scrollLeft
    bar.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 18 : 1)
    if (bar.scrollLeft !== previous) event.preventDefault()
  }, { passive: false })
}
function highlight(el, text) {
  const terms = $('search').value.trim().toLowerCase().split(/\s+/).filter(Boolean)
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
function renderRow(item) {
  const row = node('article', 'row')
  row.dataset.id = item.id
  const title = button(item.title, null, 'preview')
  title.className = 'row-title'
  title.append(highlight(node('span'), item.title))
  const pin = button(item.pinned ? '取消置顶' : '置顶', 'pinned', 'pin')
  pin.setAttribute('aria-pressed', String(item.pinned))
  const edit = button('编辑', 'edit', 'edit')
  const copy = button('复制正文', 'copy', 'copy')
  const line = node('div', 'row-head')
  line.append(title, pin, edit, copy)
  const description = highlight(node('div', 'excerpt'), excerpt(item.body, $('search').value))
  const details = node('div', 'details')
  if (fields(item.body).length) {
    const fillButton = button('填空后复制', 'brace', 'fill', compact ? '' : '填空')
    if (compact) line.insertBefore(fillButton, pin)
    else details.append(fillButton)
  }
  for (const tag of item.tags) details.append(node('span', 'tag', tag))
  row.append(line, description, details)
  row.onclick = e => {
    const target = e.target.closest('button')
    if (!target && (window.getSelection()?.toString() || e.target.closest('.details'))) return
    const action = target?.dataset.action || 'preview'
    const current = itemById(library, item.id)
    if (!current) return
    select(visible.findIndex(i => i.id === item.id))
    if (action === 'copy') return copyItem(current, current.body, copy)
    if (action === 'pin') return update('pin', lib => togglePin(lib, item.id), () => {
      renderList(item.id, 'pin')
    })
    lastTrigger = target || title
    if (action === 'edit') openEditor(current)
    else openReader(current, action === 'fill')
  }
  return row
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
function emptyState(title, note, label, action, symbol = 'notes') {
  const state = node('div', 'empty')
  const mark = node('div', 'mark')
  mark.append(icon(symbol))
  const btn = button(label, null, null, label)
  btn.className = 'primary'
  btn.onclick = action
  state.append(mark, node('h2', '', title), node('p', '', note), btn)
  return state
}
function sampleButton(item, index) {
  const btn = button(item.title, null, null)
  btn.className = 'sample'
  const badge = node('span', 'sample-icon')
  badge.append(icon(['speed', 'trace', 'shield'][index] || 'notes'))
  const caption = node('span', 'sample-name')
  caption.append(node('strong', '', item.title), node('small', '', item.hints.join(' · ')))
  btn.append(badge, caption, icon('arrow'))
  btn.onclick = () => {
    exampleIndex = view === 'samples' ? index : -1
    openReader(item, true)
  }
  return btn
}
function browseSamples(index = 0) {
  editing = null
  openView('samples', '示例库')
  $('sample-list').replaceChildren(...examples.map(sampleButton))
  $('sample-list').children[index].focus()
  exampleIndex = -1
}
$('browse').onclick = () => browseSamples()
function welcome() {
  const box = node('div', 'welcome')
  const intro = node('div', 'intro')
  intro.append(icon('brace'), node('h2', '', '从一个好问题开始'), node('p', '', '点「新建」写下常用提示词，或先试试下面的模板。'))
  const section = node('div', 'section')
  const all = button('浏览全部示例', null, null, '全部 ' + examples.length + ' 条')
  all.append(icon('arrow'))
  all.onclick = () => browseSamples()
  section.append(node('strong', '', '精选示例'), all)
  const bring = button('导入 JSON', 'import', null, '导入 JSON 备份')
  bring.onclick = openImport
  box.append(intro, section, ...examples.slice(0, 3).map(sampleButton), bring)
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
  const list = $('list')
  const scroll = list.scrollTop
  $('count').textContent = String(library.items.length)
  show('count', library.items.length > 0)
  renderTags()
  visible = filterItems(library, $('search').value, activeTag)
  show('clear', !!$('search').value)
  show('hint', !$('search').value)
  show('filters', !!library.items.length)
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
    list.replaceChildren(...visible.map(renderRow))
  }
  list.scrollTop = keepScroll ? scroll : 0
  const idx = visible.findIndex(i => i.id === focusId)
  select(idx, idx >= 0 && !keepScroll)
  if (idx >= 0 && action) list.children[idx].querySelector('[data-action=' + action + ']')?.focus({ preventScroll: true })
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
  notice()
  if (view === 'list' && next !== 'list') returnTo = document.activeElement
  view = next
  show('library', next === 'list')
  show('secondary', next !== 'list')
  $('heading').textContent = heading || ''
  $('content').scrollTop = 0
  const reading = next === 'fill' || next === 'preview'
  const edit = next === 'edit'
  const importing = next === 'import'
  show('editor', edit)
  show('remove', edit && !!editing)
  show('reader', reading)
  show('edit-preview', reading)
  show('importer', importing)
  show('guide', next === 'guide')
  show('samples', next === 'samples')
  show('save', edit)
  show('cancel', edit || importing)
  show('copy-preview', reading)
  show('fill', next === 'preview' && !!fields(editing.body).length)
  show('merge', importing)
  show('actions', reading || edit || importing)
  $('back').focus({ preventScroll: true })
}
function goHome(focusId) {
  const lastId = editing?.id
  fileEpoch++
  exampleIndex = -1
  openView('list')
  $('fields').replaceChildren()
  $('preview').replaceChildren()
  $('editor').reset()
  $('import-json').value = ''
  $('import-file').value = ''
  incoming = editing = originalDraft = null
  if (focusId != null) {
    if (!filterItems(library, $('search').value, activeTag).some(i => i.id === focusId)) resetFilters()
    renderList(focusId)
  } else {
    renderList(lastId, null, true)
    const ref = lastTrigger || returnTo
    const btn = lastId && $('list').querySelector('[data-id="' + lastId + '"] [data-action="' + (ref?.dataset.action || 'preview') + '"]')
    const sample = ref?.classList.contains('sample') && [...$('list').querySelectorAll('.sample')].find(el => el.title === ref.title)
    const target = btn || sample || (ref?.offsetWidth ? ref : library.items.length ? $('search') : $('new'))
    target.focus({ preventScroll: true })
    if (btn) btn.scrollIntoView({ block: 'nearest' })
  }
  lastTrigger = returnTo = null
}
function draft() {
  return [$('title').value, $('body').value, $('tags').value]
}
function back() {
  if (pending.has('save')) return
  if (view === 'edit' && draft().some((s, i) => s !== originalDraft[i])) {
    $('discard').showModal()
    return
  }
  if (exampleIndex >= 0) {
    $('fields').replaceChildren()
    $('preview').replaceChildren()
    browseSamples(exampleIndex)
    return
  }
  goHome()
}
$('back').onclick = $('cancel').onclick = back
$('keep').onclick = () => $('discard').close()
$('drop').onclick = () => { $('discard').close(); goHome() }
$('new').onclick = () => openEditor()
function openEditor(item) {
  editing = item?.id ? item : null
  openView('edit', editing ? '编辑提示词' : '新建提示词')
  $('title').value = item?.title ?? ''
  $('body').value = item?.body ?? ''
  $('tags').value = item?.tags.join('，') ?? ''
  originalDraft = draft()
  $('suggestions').replaceChildren(...allTags().map(tag => {
    const btn = button('添加标签 ' + tag, null, null, tag)
    btn.onclick = () => {
      const tags = currentTags()
      if (!tags.some(t => t.toLowerCase() === tag.toLowerCase())) tags.push(tag)
      $('tags').value = tags.join('，')
      $('tags').focus()
    }
    return btn
  }))
  const focusTarget = item ? $('body') : $('title')
  focusTarget.focus()
}
function currentTags() {
  return $('tags').value.split(/[,，]/).map(t => t.trim()).filter(Boolean)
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
  const [title, body] = draft()
  const original = editing
  const tags = currentTags()
  const raw = original && body === originalDraft[1] ? original.body : body
  let focus
  update('save', lib => {
    if (original) ensureFresh(lib, original)
    focus = original?.id ?? lib.nextId
    return savePrompt(lib, { id: original?.id, title, body: raw, tags })
  }, () => { goHome(focus); notice('已保存') })
}
$('remove').onclick = () => {
  if (draft().some((s, i) => s !== originalDraft[i])) {
    notice('有未保存的修改，请先保存或取消编辑。', 'error')
    return
  }
  const item = editing
  let index
  update('save', lib => {
    ensureFresh(lib, item)
    index = lib.items.findIndex(i => i.id === item.id)
    return deletePrompt(lib, item.id)
  }, () => {
    removed = { item, index }
    goHome()
    notice('已删除提示词', 'undo')
  })
}
$('undo').onclick = () => {
  const { item, index } = removed
  update('undo', lib => restorePrompt(lib, item, index), () => {
    removed = null
    renderList(item.id)
    notice('已恢复')
  })
}

function openReader(item, withFields) {
  editing = item
  $('edit-preview').replaceChildren(icon('edit'), item.id ? '编辑' : '存为模板')
  openView(withFields ? 'fill' : 'preview', withFields ? '填空复制' : '预览')
  $('prompt-title').textContent = item.title
  show('sample-actions', !!item.hints)
  show('credit', !!item.source)
  show('source', !!item.source)
  $('source').onclick = () => copyItem(null, item.source, $('source'), '已复制原帖链接')
  $('preview-label').textContent = withFields ? '复制预览' : '正文'
  $('copy-preview').replaceChildren(icon('copy'), withFields ? '复制结果' : '复制正文')
  $('fields').replaceChildren()
  const inputs = []
  if (withFields) {
    for (const name of fields(item.body)) {
      const label = node('label', '', name)
      const input = node('textarea', 'field-value')
      input.rows = 1
      input.placeholder = item.hints ? '例如，' + item.hints[inputs.length] : '填写' + name
      input.oninput = refresh
      label.append(input)
      $('fields').append(label)
      inputs.push([name, input])
    }
  }
  $('try-values').onclick = () => {
    inputs.forEach(([, el], index) => {
      if (!el.value.trim()) el.value = item.hints[index]
    })
    refresh()
    $('copy-preview').focus()
  }
  function refresh() {
    const values = Object.fromEntries(inputs.filter(([, el]) => el.value.trim()).map(([name, el]) => [name, el.value]))
    $('preview').textContent = withFields ? fill(item.body, values) : item.body
    $('copy-preview').disabled = inputs.some(([, el]) => !el.value.trim())
    $('try-values').disabled = !$('copy-preview').disabled
  }
  refresh()
  if (inputs.length) inputs[0][1].focus()
  else $('copy-preview').focus()
}
$('edit-preview').onclick = () => openEditor(editing)
$('fill').onclick = () => openReader(editing, true)
$('copy-preview').onclick = () => copyItem(editing, $('preview').textContent, $('copy-preview'))

function menu(open) {
  show('menu', open)
  $('tools').setAttribute('aria-expanded', String(open))
}
$('tools').onclick = () => {
  menu($('menu').hidden)
  if (!$('menu').hidden) $('browse').focus()
}
$('menu').onkeydown = event => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const actions = [...$('menu').querySelectorAll('button:enabled')]
  const index = actions.indexOf(document.activeElement)
  const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: actions.length - 1 }
  actions[(next[event.key] + actions.length) % actions.length].focus()
}
document.addEventListener('click', e => {
  if (!e.target.closest('#tools')) menu(false)
})
$('menu').onfocusout = e => {
  if (e.relatedTarget && !e.relatedTarget.closest('#tools, #menu')) menu(false)
}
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
  if (e.key === 'Escape') {
    if (!$('menu').hidden) { menu(false); $('tools').focus() }
    else if (view !== 'list') back()
    else if ($('search').value || activeTag) {
      resetFilters()
      renderList()
      $('search').focus()
    } else return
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
    const first = !ready
    ready = true
    $('new').disabled = $('tools').disabled = false
    if (view === 'list') renderList(null, null, !first)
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
store.watch(refresh)
window.orca.storage.get('compact').then(value => setCompact(value === true))
  .catch(() => setCompact(false)).then(refresh)

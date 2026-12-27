import { t } from './i18n.js'
import { icon } from './icons.js'
import { node, button } from './views.js'
import { emptyLibrary, filterItems, rankMatches, excerpt, fields } from './model.js'
import { quickSlots } from './quick-slots.js'
import { createBatch } from './batch.js'
import { composing, justComposed } from './composition.js'

const mac = /Mac|iPhone|iPad/.test(navigator.platform)
const shortcut = number => (mac ? '⌥' : 'Alt+') + number

/** @typedef {import('./model.js').Prompt} Prompt */
/**
 * @param {{
 *   storage: import('./storage.js').StorageBridge,
 *   items: () => Prompt[],
 *   activate: (item: Prompt) => void,
 *   notify: (message: string) => void,
 *   onSlotsChange?: () => void
 * }} options
 */
export function createQuickAccess({ storage, items, activate, notify, onSlotsChange }) {
  const dialog = document.createElement('dialog')
  dialog.id = 'quick-dialog'
  dialog.setAttribute('aria-labelledby', 'quick-heading')
  const head = node('div', 'picker-head')
  const heading = node('h2')
  heading.id = 'quick-heading'
  const back = button('', 'back')
  back.id = 'quick-back'
  const close = button('', 'close')
  close.id = 'quick-close'
  head.append(back, heading, close)

  const search = node('div', 'search')
  const input = document.createElement('input')
  input.id = 'quick-search'
  input.autocomplete = 'off'
  input.spellcheck = false
  input.autofocus = true
  input.setAttribute('aria-controls', 'quick-results')
  input.setAttribute('aria-describedby', 'quick-tip')
  search.append(icon('search'), input)
  const results = node('div')
  results.id = 'quick-results'
  const batch = createBatch(results)
  const label = node('div', 'quick-label')
  const choices = node('div')
  choices.id = 'quick-slots'
  const clear = button('', null)
  clear.id = 'quick-unassign'
  const replace = button('', null)
  replace.id = 'quick-replace'
  replace.className = 'primary'
  const selection = node('div', 'quick-selection')
  selection.setAttribute('role', 'status')
  const tip = node('div')
  tip.id = 'quick-tip'
  tip.setAttribute('role', 'status')
  dialog.append(head, search, results, label, choices, clear, replace, tip, selection)
  document.body.append(dialog)

  /** @type {Prompt[]} */
  let matches = []
  let selected = -1, assigning = 0, confirming = -1
  const slots = quickSlots(storage, () => {
    onSlotsChange?.()
    sync()
  }, warn)
  const byId = id => id ? items().find(item => item.id === id) : undefined

  /** @param {number} id */
  function shortcutFor(id) {
    const assigned = slots.available ? slots.value.indexOf(id) : -1
    return assigned < 0 ? '' : shortcut(assigned + 1)
  }

  function status(text, error = false) {
    tip.classList.toggle('danger', error)
    tip.textContent = text
  }
  function warn(message) {
    if (dialog.open) status(message, true)
    else notify(message)
  }

  function select(index, scroll = false) {
    selected = index
    // Only the current row needs a tab stop. Shift+Tab returns to search
    // even if the selected prompt is hundreds of rows down the list.
    const previous = results.querySelector('.is-current')
    if (previous) {
      previous.classList.remove('is-current')
      previous.querySelector('.quick-assign').tabIndex = -1
    }
    batch.ensure(index + 1)
    const row = results.children[index]
    if (row) {
      row.classList.add('is-current')
      row.querySelector('.quick-assign').tabIndex = 0
      if (scroll) row.scrollIntoView({ block: 'nearest' })
    }
    const item = matches[index]
    selection.textContent = item ? item.title + ' · ' + (index + 1) + ' / ' + matches.length : ''
    if (item) {
      const action = fields(item.body).length ? t('填空', 'Fill in') : t('复制', 'Copy')
      status(t('↑ ↓ 选择　Enter ' + action + '　Tab 设快捷键', '↑ ↓ Select · Enter ' + action + ' · Tab Assign'))
    } else status(t('↑ ↓ 选择提示词', '↑ ↓ Select a prompt'))
  }

  function use(id) {
    const item = byId(id)
    if (!item) return warn(t('未绑定有效的提示词。', 'No prompt assigned.'))
    if (dialog.open) dialog.close()
    activate(item)
  }

  function rowFor(item, index, query) {
    const row = node('div', 'quick-row')
    row.dataset.id = item.id
    const fill = fields(item.body).length > 0
    const action = button((fill ? t('填空 ', 'Fill in ') : t('复制 ', 'Copy ')) + item.title, fill ? 'brace' : 'copy')
    action.className = 'quick-use'
    action.tabIndex = -1
    const text = node('span')
    text.append(node('strong', '', item.title), node('small', '', excerpt(item.body, query)))
    action.append(text)
    action.onclick = () => use(item.id)

    const key = shortcutFor(item.id)
    const change = button(t('设置快捷键 ', 'Set shortcut for ') + item.title + ' ' + key, key ? null : 'keys')
    change.className = 'quick-assign'
    change.tabIndex = -1
    if (key) change.append(node('kbd', '', key))
    change.onclick = () => {
      if (slots.busy) return
      if (!slots.available) return void slots.load()
      select(index)
      showSlots(item)
    }
    row.append(action, change)
    return row
  }

  function showResults(keepId = 0) {
    assigning = 0
    confirming = -1
    back.hidden = choices.hidden = clear.hidden = label.hidden = replace.hidden = true
    search.hidden = results.hidden = false
    heading.textContent = t('快速调用', 'Quick access')
    const all = items()
    const query = input.value
    if (query.trim()) {
      matches = rankMatches(filterItems({ ...emptyLibrary(), items: all }, query), query)
    } else {
      const assigned = slots.value.map(id => all.find(item => item.id === id)).filter(Boolean)
      matches = assigned.concat(all.filter(item => !slots.value.includes(item.id)))
    }
    const index = keepId ? matches.findIndex(item => item.id === keepId) : 0
    batch.reset(matches.length, i => rowFor(matches[i], i, query), index + 1)
    if (!matches.length) {
      results.append(node('div', 'muted', all.length
        ? t('没有匹配的提示词', 'No matching prompts')
        : t('先添加一条提示词', 'Add a prompt to get started')))
    }
    // A disappeared selection must not silently activate its successor.
    select(matches.length ? index : -1, !!keepId)
  }

  async function save(index) {
    const id = assigning
    if (slots.busy || !byId(id)) return
    if (await slots.assign(id, index) && dialog.open && id === assigning) {
      showResults(id)
      input.focus()
      status(index < 0 ? t('已移除快捷键', 'Shortcut removed') : t('已设置 ', 'Assigned ') + shortcut(index + 1))
    }
  }

  function showSlots(item) {
    assigning = item.id
    confirming = -1
    search.hidden = results.hidden = replace.hidden = true
    back.hidden = choices.hidden = label.hidden = false
    heading.textContent = t('设置快捷键', 'Set shortcut')
    label.textContent = label.title = item.title
    const current = slots.value.indexOf(item.id)
    clear.hidden = current < 0
    const all = items()
    const keys = slots.value.map((id, i) => {
      const owner = id && all.find(entry => entry.id === id)
      const key = shortcut(i + 1)
      const text = owner?.title || t('空闲', 'Available')
      const option = button(key + ' · ' + text, null)
      option.dataset.slot = String(i + 1)
      option.setAttribute('aria-pressed', String(i === current))
      option.append(node('kbd', '', key), node('span', owner ? '' : 'free', text))
      if (i === current) option.append(icon('check'))
      option.onclick = () => {
        if (slots.busy) return
        if (i === current) return goBack()
        if (!owner) return save(i)
        confirming = i
        clear.hidden = choices.hidden = true
        replace.hidden = false
        label.textContent = t(`用「${item.title}」替换「${owner.title}」？`, `Replace “${owner.title}” with “${item.title}”?`)
        heading.textContent = key
        status(t('仅更改快捷键，保留两条提示词。', 'Both prompts stay in your library.'))
        replace.focus()
      }
      return option
    })
    choices.replaceChildren(...keys)
    status(t('选择编号，其他快捷键保持原位。', 'Choose a number. Other shortcuts keep their positions.'))
    keys[Math.max(current, 0)].focus()
  }

  function goBack() {
    const item = byId(assigning)
    if (confirming >= 0 && item) return showSlots(item)
    showResults(assigning)
    input.focus()
  }

  function sync() {
    if (!dialog.open) return
    const item = byId(assigning)
    if (item) {
      showSlots(item)
      // A different panel may have just replaced the number under Enter.
      back.focus()
      return
    }
    showResults(assigning || matches[selected]?.id || -1)
    input.focus()
  }

  function open() {
    if (document.querySelector('dialog[open]')) return
    input.placeholder = t('搜索全部提示词', 'Search all prompts')
    input.setAttribute('aria-label', input.placeholder)
    input.value = ''
    back.title = t('返回', 'Back')
    close.title = t('关闭', 'Close')
    clear.textContent = t('移除快捷键', 'Remove shortcut')
    replace.textContent = t('替换快捷键', 'Replace shortcut')
    for (const btn of [back, close, clear, replace]) btn.setAttribute('aria-label', btn.title || btn.textContent)
    showResults()
    dialog.showModal()
    input.focus()
    if (!slots.available && !slots.busy) void slots.load()
  }

  function handleKey(e) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.getModifierState('AltGraph') ||
        composing(e) || e.defaultPrevented) return false
    // Option produces different characters on macOS. Match the physical key.
    const digit = /^Digit([1-9])$/.exec(e.code)
    if (!digit && e.code !== 'KeyQ') return false
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat || (assigning && dialog.open)) return true
    if (!digit) open()
    else if (!slots.available || slots.busy) warn(t('快捷键暂不可用。', 'Shortcuts temporarily unavailable.'))
    else use(slots.value[Number(digit[1]) - 1])
    return true
  }

  input.oninput = event => { if (!composing(event)) showResults() }
  input.addEventListener('compositionend', () => showResults())
  close.onclick = () => dialog.close()
  back.onclick = goBack
  clear.onclick = () => save(-1)
  replace.onclick = () => save(confirming)
  // Let Escape cancel a candidate without also dismissing the native dialog.
  dialog.oncancel = event => { if (composing(event)) event.preventDefault() }
  dialog.onclose = () => {
    if (dialog.open) return
    matches = []
    batch.clear()
    results.replaceChildren()
    choices.replaceChildren()
    label.textContent = label.title = selection.textContent = input.value = ''
  }
  dialog.onkeydown = e => {
    if (justComposed(e)) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if (composing(e) || e.defaultPrevented || handleKey(e)) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      if (assigning) goBack()
      else dialog.close()
      return
    }
    if (e.repeat && (e.key === 'Enter' || e.key === ' ' && e.target !== input)) {
      e.preventDefault()
      return
    }
    if (e.target !== input || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      select(Math.min(matches.length - 1, Math.max(0, selected + (e.key === 'ArrowDown' ? 1 : -1))), true)
    } else if (e.key === 'Enter' && matches[selected]) {
      e.preventDefault()
      e.stopPropagation()
      use(matches[selected].id)
    }
  }

  return { open, handleKey, sync, load: slots.load, shortcutFor }
}

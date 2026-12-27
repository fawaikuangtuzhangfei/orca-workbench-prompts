import { byId as $, button, node } from './views.js'
import { icon } from './icons.js'
import { t } from './i18n.js'
import { justComposed } from './composition.js'

// Keep imported tags intact, including commas and line breaks. Only parse
// separators in newly entered text, never in the selected values.
/** @param {() => string[]} orderedTags */
export function createEditorTags(orderedTags) {
  const input = $('tags')
  const chips = $('selected-tags')
  const options = $('suggestions')
  const help = $('tag-help')
  const hint = help.textContent
  const selected = new Map()
  let active = -1, composing = false

  function currentTags() {
    return [...selected.values()]
  }

  function pending() {
    return composing || !!input.value.trim()
  }

  function validate() {
    if (!pending()) return true
    help.classList.add('danger')
    help.textContent = t('请确认标签，或按 Esc 清空', 'Confirm the tag or press Esc to clear.')
    input.focus()
    return false
  }

  function clearWarning() {
    if (!help.classList.contains('danger')) return
    help.classList.remove('danger')
    help.textContent = hint
  }

  function renderChips() {
    chips.replaceChildren(...currentTags().map(tag => {
      const remove = button(t('移除标签 ', 'Remove tag ') + tag)
      remove.append(node('span', '', tag), icon('close'))
      remove.onclick = () => {
        selected.delete(tag.toLowerCase())
        renderChips()
        input.focus()
      }
      return remove
    }))
    const field = input.parentElement
    field.scrollTop = field.scrollHeight
  }

  function highlight(index) {
    options.children[active]?.classList.remove('active')
    active = index
    const row = options.children[index]
    if (!row) return input.removeAttribute('aria-activedescendant')
    row.classList.add('active')
    input.setAttribute('aria-activedescendant', row.id)
    row.scrollIntoView({ block: 'nearest' })
  }

  function close() {
    highlight(-1)
    options.hidden = true
    input.setAttribute('aria-expanded', 'false')
  }

  function choose(tag) {
    const key = tag.toLowerCase()
    if (!selected.delete(key)) selected.set(key, tag)
    input.value = ''
    clearWarning()
    renderChips()
    showOptions()
  }

  function availableTags() {
    const tags = new Map(orderedTags().map(tag => [tag.toLowerCase(), tag]))
    for (const [key, tag] of selected) if (!tags.has(key)) tags.set(key, tag)
    return tags
  }

  function showOptions() {
    const text = input.value.trim()
    const query = text.toLowerCase()
    const rows = []
    let exact = -1
    function option(tag, create = false) {
      const checked = selected.has(tag.toLowerCase())
      const label = create ? t(`新建「${tag}」`, `Create “${tag}”`) : tag
      const row = node('div', create ? 'create' : '')
      row.title = label
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', String(checked))
      row.append(icon(create ? 'plus' : 'check'), node('span', '', label))
      row.onclick = () => choose(tag)
      return row
    }
    for (const [key, tag] of availableTags()) {
      if (!key.includes(query)) continue
      if (key === query) exact = rows.length
      rows.push(option(tag))
    }
    if (text && exact < 0) rows.push(option(text, true))
    if (!rows.length) return close()
    rows.forEach((row, index) => { row.id = 'editor-option-' + index })
    options.replaceChildren(...rows)
    options.hidden = false
    input.setAttribute('aria-expanded', 'true')
    options.scrollTop = 0
    highlight(text ? Math.max(0, exact) : -1)
  }

  function addBatch(text) {
    const known = availableTags()
    for (const part of text.split(/[,，]/)) {
      const tag = part.trim(), key = tag.toLowerCase()
      if (tag && !selected.has(key)) selected.set(key, known.get(key) ?? tag)
    }
    renderChips()
  }

  function change() {
    if (composing) return
    clearWarning()
    if (/[,，]/.test(input.value)) {
      addBatch(input.value)
      input.value = ''
    }
    showOptions()
  }

  input.onfocus = showOptions
  input.onclick = () => { if (options.hidden) showOptions() }
  input.onblur = close
  // A pointer selection should keep the caret in the search field.
  options.onmousedown = event => event.preventDefault()
  input.addEventListener('compositionstart', () => { composing = true })
  input.addEventListener('compositionend', () => {
    composing = false
    change()
  })
  input.addEventListener('input', event => {
    if (!(event instanceof InputEvent && event.isComposing)) change()
  })
  input.onpaste = event => {
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (composing || !/[,，]/.test(text)) return
    // A pending search prefix is not part of the pasted batch.
    event.preventDefault()
    input.setRangeText('')
    addBatch(text)
    change()
  }
  input.onkeydown = event => {
    if (justComposed(event)) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (composing || event.isComposing || event.keyCode === 229) {
      event.stopPropagation()
      return
    }
    const key = event.key
    if (key === 'Escape' && (!options.hidden || input.value)) {
      event.preventDefault()
      event.stopPropagation()
      input.value = ''
      clearWarning()
      close()
    } else if (key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      event.stopPropagation()
      const option = options.children[active]
      if (!event.repeat && option instanceof HTMLElement) option.click()
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault()
      if (options.hidden) showOptions()
      const n = options.childElementCount
      if (!options.hidden) highlight(key === 'ArrowDown' ? (active + 1) % n : active <= 0 ? n - 1 : active - 1)
    }
  }

  function reset(tags = []) {
    composing = false
    input.value = ''
    clearWarning()
    selected.clear()
    for (const tag of tags) selected.set(tag.toLowerCase(), tag)
    renderChips()
    close()
    options.replaceChildren()
  }

  return { reset, currentTags, pending, validate }
}

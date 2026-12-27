import { moveVisible } from './order.js'
import { enableReorder } from './reorder.js'
import { byId as $, button, moveHandle, node } from './views.js'
import { icon } from './icons.js'
import { t } from './i18n.js'
import { composing, justComposed } from './composition.js'

export function createTagPicker(onSelect, onOrder) {
  const bar = $('tag-bar')
  const strip = $('tags-list')
  const opener = $('manage-tags')
  const picker = $('tag-picker')
  const search = $('tag-search')
  const options = $('tag-options')
  const tip = $('tag-tip')
  let tags = [], active = '', lastWidth = 0

  function chip(name) {
    const label = name || t('全部', 'All')
    const el = button(label, null, null, label)
    el.setAttribute('aria-pressed', String(name === active))
    el.onclick = () => onSelect(name)
    return el
  }

  function more(count) {
    opener.hidden = tags.length < 2
    opener.title = count ? t(`更多标签，另有 ${count} 个`, `More tags (${count})`) : t('调整标签顺序', 'Reorder tags')
    opener.setAttribute('aria-label', opener.title)
    if (count) opener.replaceChildren(t('更多 ', 'More ') + count, icon('down'))
    else opener.replaceChildren(icon('sort'))
  }

  function layout() {
    lastWidth = bar.clientWidth
    if (!lastWidth) return
    const previous = strip.contains(document.activeElement) ? document.activeElement.textContent : null
    const all = chip('')
    // Measure only a prefix that could fit, plus the active tag even when it
    // was picked from the end of a large collection.
    const names = tags.slice(0, Math.ceil(lastWidth / 24))
    if (active && !names.includes(active)) names.push(active)
    const chips = names.map(chip)
    more(0)
    strip.replaceChildren(all, ...chips)
    const gap = parseFloat(getComputedStyle(strip).columnGap)
    const width = el => el.getBoundingClientRect().width
    const fixed = width(all) + gap
    const sizes = chips.map(width)
    const required = sizes.reduce((sum, size) => sum + size + gap, 0) - gap
    if (names.length < tags.length || required > strip.clientWidth - fixed) {
      // Reserve the active tag first. Recompute once if the count loses a digit.
      const priority = active ? names.indexOf(active) : 0
      const fit = () => {
        const space = Math.max(0, strip.clientWidth - fixed)
        chips[priority].style.maxWidth = space + 'px'
        let free = space - sizes[priority]
        const show = new Set([priority])
        for (let i = 0; i < chips.length; i++) {
          if (i === priority) continue
          free -= sizes[i] + gap
          if (free < 0) break
          show.add(i)
        }
        return chips.filter((_, i) => show.has(i))
      }
      more(tags.length - 1)
      let visible = fit()
      more(tags.length - visible.length)
      visible = fit()
      more(tags.length - visible.length)
      strip.replaceChildren(all, ...visible)
    }
    if (previous !== null) {
      const el = [...strip.querySelectorAll('button')].find(item => item.textContent === previous) || opener
      el.focus({ preventScroll: true })
    }
  }

  function choose(tag) {
    picker.close()
    onSelect(tag)
  }

  function move(from, to, control = '.grip') {
    const next = moveVisible(tags, tags, from, to)
    if (next === tags) return
    const name = tags[from]
    onOrder(next)
    const row = [...options.children].find(el => el.querySelector('.tag-select')?.textContent === name)
    const handle = row?.querySelector(control)
    const focus = handle instanceof HTMLButtonElement && handle.disabled ? row?.querySelector('.tag-select') : handle
    if (focus instanceof HTMLElement) {
      focus.focus({ preventScroll: true })
      focus.scrollIntoView({ block: 'nearest' })
    }
  }

  const cancelDrag = enableReorder(options, '.tag-option', move)

  function renderOptions() {
    cancelDrag()
    const term = search.value.trim().toLowerCase()
    const rows = []
    tags.forEach((tag, index) => {
      if (!tag.toLowerCase().includes(term)) return
      const row = node('div', 'tag-option')
      const grip = moveHandle(tag)
      grip.disabled = !!term
      if (term) grip.title = t('清空查找内容后拖动排序', 'Clear the search to drag tags')
      const select = button(tag, null, null, tag)
      select.className = 'tag-select'
      select.setAttribute('aria-pressed', String(tag === active))
      if (tag === active) select.append(icon('check'))
      select.onclick = () => choose(tag)
      const first = button(t(`将「${tag}」移到最前`, `Move “${tag}” to the top`), 'top')
      first.className = 'tag-first'
      first.disabled = index === 0
      first.onclick = () => move(index, 0, '.tag-first')
      row.append(grip, select, first)
      rows.push(row)
    })
    $('tag-count').textContent = term ? rows.length + ' / ' + tags.length : String(tags.length)
    tip.classList.remove('danger')
    tip.textContent = term ? t('点标签筛选，点箭头移到最前', 'Choose a tag to filter, or use the arrow to move it to the top.') : t('拖动手柄，或用 ↑ ↓ 排序', 'Drag a handle or use ↑ and ↓ to reorder.')
    options.replaceChildren(...(rows.length ? rows : [node('p', 'muted', t('没有匹配的标签', 'No matching tags'))]))
  }

  function render(ordered, selected) {
    if (tags === ordered && active === selected) return
    const changed = tags !== ordered
    tags = ordered
    active = selected
    bar.hidden = !tags.length
    if (bar.hidden) strip.replaceChildren()
    else layout()
    if (!picker.open) return
    if (tags.length < 2) picker.close()
    else if (changed) renderOptions()
  }

  opener.onclick = () => {
    search.value = ''
    renderOptions()
    options.scrollTop = 0
    opener.setAttribute('aria-expanded', 'true')
    picker.showModal()
    search.focus()
  }
  $('close-tags').onclick = () => picker.close()
  picker.oncancel = event => { if (composing(event)) event.preventDefault() }
  picker.onclose = () => {
    cancelDrag()
    opener.setAttribute('aria-expanded', 'false')
  }
  picker.onclick = event => {
    if (event.target !== picker) return
    const r = picker.getBoundingClientRect()
    if (event.clientX < r.left || event.clientX > r.right ||
        event.clientY < r.top || event.clientY > r.bottom) picker.close()
  }
  picker.onkeydown = event => {
    if (justComposed(event)) {
      event.preventDefault()
      return
    }
    if (composing(event) || event.defaultPrevented) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      picker.close()
      return
    }
    if (event.target === search && event.key === 'Enter') {
      event.preventDefault()
      const first = options.querySelector('.tag-select')
      if (first instanceof HTMLButtonElement) first.click()
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
    const choices = [...options.querySelectorAll('button')].filter(button => button.classList.contains('tag-select'))
    const index = choices.findIndex(button => button === event.target)
    if (!choices.length || (index < 0 && event.target !== search)) return
    event.preventDefault()
    if (event.key === 'ArrowUp' && index === 0) search.focus()
    else if (event.key === 'ArrowUp') choices.at(index < 0 ? -1 : index - 1).focus()
    else choices[Math.min(choices.length - 1, index + 1)].focus()
  }
  function refreshSearch() {
    renderOptions()
    options.scrollTop = 0
  }
  search.oninput = event => { if (!composing(event)) refreshSearch() }
  search.addEventListener('compositionend', refreshSearch)

  new ResizeObserver(() => {
    if (bar.clientWidth !== lastWidth) layout()
  }).observe(bar)
  document.fonts.ready.then(layout)
  return { render }
}

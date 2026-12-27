// Model and storage tests run without a browser. Default to the original locale
// until the frame has completed its first round trip to Orca.
let chinese = true

/** @template T @param {T} zh @param {T} en @returns {T} */
export function t(zh, en) {
  return chinese ? zh : en
}

/** Localize the static shell once, before adding icons or any personal content.
 * @param {string} locale */
export function localize(locale) {
  chinese = /^zh(?:[-_]|$)/i.test(locale)
  document.documentElement.lang = t('zh-CN', 'en')
  if (chinese) return

  for (const el of document.querySelectorAll('[data-en]')) {
    el.textContent = el.getAttribute('data-en')
  }
  for (const name of ['title', 'aria-label', 'placeholder']) {
    const attribute = 'data-en-' + name
    for (const el of document.querySelectorAll('[' + attribute + ']')) {
      el.setAttribute(name, el.getAttribute(attribute))
    }
  }
}

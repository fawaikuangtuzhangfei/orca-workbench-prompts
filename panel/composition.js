// Some IMEs omit isComposing on intermediate keydowns. Others deliver the
// candidate-confirming Enter immediately after compositionend on the same input.
let active = null, ended = null, endTime = -Infinity

document.addEventListener('compositionstart', event => {
  active = event.target
  ended = null
}, true)
document.addEventListener('compositionend', event => {
  active = null
  ended = event.target
  endTime = performance.now()
}, true)
// Choosing a suggestion with the pointer starts a new interaction even
// when the tag picker keeps focus on the same input.
document.addEventListener('pointerdown', () => { ended = null }, true)
document.addEventListener('focusout', event => {
  if (active === event.target) active = null
  if (ended === event.target) ended = null
}, true)
document.addEventListener('keyup', event => {
  if (event.key === 'Enter' || event.key === 'Escape') ended = null
}, true)

/** @param {Event} event */
export function composing(event) {
  return active !== null || (event instanceof InputEvent && event.isComposing) ||
    (event instanceof KeyboardEvent && (event.isComposing || event.keyCode === 229))
}

/** @param {KeyboardEvent} event */
export function justComposed(event) {
  return ended === event.target && (event.key === 'Enter' || event.key === 'Escape') &&
    performance.now() - endTime < 50
}

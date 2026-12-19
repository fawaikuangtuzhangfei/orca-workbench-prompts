import { assert, test } from 'orca/testing'
import {
  deletePrompt, emptyLibrary, excerpt, fields, fill, filterItems, mergeLibrary,
  parseImport, recordCopy, restorePrompt, savePrompt, togglePin, validateLibrary
} from '../panel/model.js'

const body = '  # Review\r\n\r\n    - {{模块}}\n\n  '
const prompt = { id: 2, title: '代码检查', body, pinned: true }
const legacyBackup = { nextId: 4, items: [prompt, { ...prompt, id: 1, pinned: false }] }
const review = { title: ' Review ', body, tags: [' API ', 'api', '代码', ''] }
const saved = savePrompt(emptyLibrary(), review)

test('Legacy import and plugin backup preserve order, IDs, duplicate entries and raw text', () => {
  const source = parseImport('\uFEFF' + JSON.stringify(legacyBackup))
  assert.deepEqual(source, {
    version: 1, nextId: 4, items: legacyBackup.items.map(item => ({ ...item, tags: [] }))
  })
  const { library, added } = mergeLibrary(emptyLibrary(), source)
  assert.equal(added, 2)
  assert.deepEqual(parseImport(JSON.stringify(library)), source)
  assert.deepEqual(mergeLibrary(library, source), { library, added: 0, skipped: 2 })
  assert.deepEqual(parseImport(JSON.stringify(saved)), saved)
})

test('invalid data rejects the whole snapshot, even after a valid first row', () => {
  for (const nextId of [0, -1, 2, 1.2, '4', 2 ** 32]) {
    assert.throws(() => parseImport(JSON.stringify({ ...legacyBackup, nextId })))
  }
  for (const invalid of [
    { id: 2 }, { id: 0 }, { id: -1 }, { id: 1.5 }, { id: '1' }, { id: 4 },
    { title: '   ' }, { body: '' }, { pinned: 1 }, { tags: [null] }
  ]) {
    const items = [prompt, { ...prompt, id: 1, ...invalid }]
    assert.throws(() => parseImport(JSON.stringify({ nextId: 4, items })))
  }
  for (const text of ['{', 'null', '[]', '{}', '{"items":{},"nextId":1}']) {
    assert.throws(() => parseImport(text))
  }
  assert.throws(() => parseImport(JSON.stringify({ ...saved, version: 2 })))
  assert.throws(() => validateLibrary(legacyBackup))
  assert.throws(() => validateLibrary({ ...legacyBackup, version: 1 })) // missing tags
})

test('merging skips matching title/body and remaps other IDs without changing existing metadata', () => {
  const current = togglePin(saved, 1)
  const incoming = parseImport(JSON.stringify({
    nextId: 7, items: [
      { ...prompt, id: 6, title: 'Review', pinned: false },
      { ...prompt, id: 1, title: 'Review', body: body.trim() },
      { ...prompt, id: 2 }
    ]
  }))
  const { library, added, skipped } = mergeLibrary(current, incoming)
  assert.equal(added, 2)
  assert.equal(skipped, 1)
  assert.deepEqual(library.items, [
    { id: 1, title: 'Review', body, tags: ['API', '代码'], pinned: true },
    { ...incoming.items[1], id: 2 },
    { ...incoming.items[2], id: 3 }
  ])
  assert.equal(library.nextId, 4)
  assert.equal(current.items.length, 1)
  assert.equal(incoming.items[1].id, 1)
  assert.equal(mergeLibrary(library, incoming).added, 0)
})

test('edit, pin, copy, delete and undo preserve snapshots and never reuse removed IDs', () => {
  const edited = savePrompt(togglePin(saved, 1), { ...review, id: 1, title: ' 修订 ' })
  assert.deepEqual(edited.items[0], {
    id: 1, title: '修订', body, tags: ['API', '代码'], pinned: true
  })
  const second = savePrompt(edited, { ...review, title: 'Second' })
  const copied = recordCopy(second, 2)
  assert.equal(copied.items[0].id, 2)
  assert.equal(recordCopy(copied, 2), copied)
  const deleted = deletePrompt(copied, 1)
  assert.deepEqual(restorePrompt(deleted, edited.items[0], 1), copied)
  assert.throws(() => restorePrompt(copied, edited.items[0], 1))
  assert.equal(savePrompt(deleted, review).items[1].id, 3)
  assert.equal(second.items[0].id, 1)
  assert.equal(saved.items[0].title, 'Review')
  assert.equal(saved.items[0].pinned, false)
})

test('blank prompts, stale IDs and exhausted counters cannot overwrite a library', () => {
  assert.throws(() => savePrompt(saved, { ...review, title: '\t' }))
  assert.throws(() => savePrompt(saved, { ...review, body: '\n\r' }))
  assert.throws(() => savePrompt(saved, { ...review, id: 4 }))
  for (const action of [recordCopy, deletePrompt, togglePin]) {
    assert.throws(() => action(saved, 4))
  }
  const full = { ...saved, nextId: 0xffffffff }
  assert.throws(() => savePrompt(full, review))
  assert.throws(() => mergeLibrary(full, parseImport(JSON.stringify(legacyBackup))))
  assert.equal(full.items.length, 1)
})

test('pinned groups retain recency and search combines words across title, tags and body', () => {
  let lib = emptyLibrary()
  for (let i = 1; i <= 60; i++) {
    lib = savePrompt(lib, { ...review, title: 'Review ' + i })
  }
  lib = togglePin(togglePin(lib, 3), 2)
  lib = recordCopy(recordCopy(lib, 3), 60)
  const results = filterItems(lib, '模块   RevIEW\t代码', 'api')
  assert.equal(results.length, 60)
  assert.deepEqual(results.slice(0, 4).map(item => item.id), [3, 2, 60, 1])
  assert.equal(filterItems(lib, '模块 missing').length, 0)
  assert.equal(filterItems(lib, '', 'missing').length, 0)
  assert.equal(lib.items[0].id, 60)
})

test('preview centers on the matching passage and collapses whitespace only in the excerpt', () => {
  const text = '😀'.repeat(150) + '\r\n     Find this ' + 'x'.repeat(300)
  const preview = excerpt(text, '标题 find')
  assert.ok(preview.startsWith('…') && preview.endsWith('…'))
  assert.ok(preview.includes('Find this'))
  assert.ok(preview.length < 100)
  assert.equal(excerpt(' A  \n B ', ''), 'A B')
})

test('fill resolves each field once and does not interpret replacement text or inherited keys', () => {
  const template = '{{ 项目 }} {{task}} {{项目}} {{ }} {{toString}} {{__proto__}}'
  assert.deepEqual(fields(template), ['项目', 'task', 'toString', '__proto__'])
  assert.equal(fill(template, { 项目: '{{task}}', task: '$&\n$1' }),
    '{{task}} $&\n$1 {{task}} {{ }} {{toString}} {{__proto__}}')
  assert.equal(fill('{{__proto__}}', { ['__proto__']: 'text' }), 'text')
  assert.deepEqual(fields('bad {{in\nvalid}} and {{}}'), [])
  assert.equal(fill(body, { 模块: 'API' }), body.replace('{{模块}}', 'API'))
  assert.equal(saved.items[0].body, body)
})

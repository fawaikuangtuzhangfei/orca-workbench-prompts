import { assert, test } from 'orca/testing'
import {
  deletePrompt, emptyLibrary, excerpt, fields, fill, filterItems, mergeCurated, mergeLibrary,
  parseImport, rankMatches, recordCopy, restorePrompt, savePrompt, togglePin, validateLibrary
} from '../panel/model.js'
import { curatedTag, examples } from '../panel/examples.js'
import { orderPinned } from '../panel/order.js'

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

test('curated imports copy only personal fields in original order and never write twice', () => {
  const before = structuredClone(examples)
  const { library, added, tagged, unchanged } = mergeCurated(emptyLibrary(), examples, curatedTag)
  assert.deepEqual([added, tagged, unchanged], [11, 0, 0])
  assert.equal(curatedTag, '卡兹克提示词')
  assert.deepEqual(library.items, examples.map(({ title, body, tags }, i) => ({
    id: i + 1, pinned: false, title, body, tags: [curatedTag, ...tags]
  })))
  assert.equal(library.nextId, 12)
  assert.deepEqual(parseImport(JSON.stringify(library)), library)
  const again = mergeCurated(library, examples, curatedTag)
  assert.equal(again.library, library)
  assert.deepEqual([again.added, again.tagged, again.unchanged], [0, 0, 11])
  assert.deepEqual(examples, before)
})

test('curated imports tag only one exact match, preferring an already tagged copy', () => {
  const sample = examples[0]
  for (const alreadyTagged of [false, true]) {
    const first = togglePin(savePrompt(emptyLibrary(), { ...sample, tags: ['常用'] }), 1)
    const second = savePrompt(first, { ...sample, tags: alreadyTagged ? [curatedTag] : ['旧版'] })
    const current = savePrompt(second, { ...sample, body: sample.body + '\n' })
    const before = structuredClone(current)
    const result = mergeCurated(current, examples, curatedTag)
    assert.equal(result.added, 10)
    assert.equal(result.tagged, alreadyTagged ? 0 : 1)
    assert.equal(result.unchanged, alreadyTagged ? 1 : 0)
    assert.equal(result.ids[0], alreadyTagged ? 2 : 1)
    assert.deepEqual(result.library.items[0], {
      ...first.items[0], tags: alreadyTagged ? ['常用'] : ['常用', curatedTag]
    })
    assert.deepEqual(result.library.items.slice(1, 3), before.items.slice(1))
    assert.equal(result.library.nextId, 14)
    assert.equal(filterItems(result.library, '', curatedTag).length, 11)
    assert.deepEqual(current, before)
  }
})

test('same-title rewrites keep their ids and whitespace, exhausted ids prevent partial import', () => {
  const sample = examples[0]
  const edited = savePrompt(emptyLibrary(), { ...sample, body: sample.body + ' ' })
  const current = { ...edited, nextId: 37 }
  const result = mergeCurated(current, [sample], curatedTag)
  assert.deepEqual(result.library.items[0], edited.items[0])
  assert.equal(result.library.items[1].id, 37)
  assert.equal(result.library.items[1].body, sample.body)
  assert.deepEqual(result.library.items[1].tags, [curatedTag, '排查'])
  const exhausted = { ...edited, nextId: 0xfffffffe }
  assert.throws(() => mergeCurated(exhausted, examples, curatedTag), /编号/)
  assert.equal(exhausted.items.length, 1)
  const full = { ...savePrompt(emptyLibrary(), sample), nextId: 0xffffffff }
  const tagged = mergeCurated(full, [sample], curatedTag)
  assert.equal(tagged.tagged, 1)
  assert.equal(tagged.library.nextId, full.nextId)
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

test('a curated title outranks even a recently copied or pinned body match', () => {
  const { library } = mergeCurated(emptyLibrary(), examples, curatedTag)
  const challenge = library.items.find(item => item.title === '100 倍性能挑战')!
  const rootCause = library.items.find(item => item.title === '第一性原理找根因')!
  const copied = recordCopy(library, challenge.id)
  const query = '第一性原理'
  for (const state of [copied, togglePin(copied, challenge.id)]) {
    const matches = filterItems(state, query)
    assert.equal(matches[0].id, challenge.id)
    assert.equal(rankMatches(matches, query)[0].id, rootCause.id)
    assert.equal(matches[0].id, challenge.id)
  }
})

test('rank uses the best tier covering every word and retains pinned order and copy recency within ties', () => {
  const drafts = [
    { title: '部署', tags: ['API'], body: '检查' },
    { title: '检查', tags: ['API'], body: '正文' },
    { title: 'API 入门 检查', tags: [], body: '正文' },
    { title: 'API 检查方法', tags: [], body: '正文' },
    { title: 'API 检查', tags: [], body: '正文' },
    { title: '前缀 检查 API', tags: [], body: '正文' },
    { title: 'API', tags: [], body: '正文' },
    { title: '复查 API 并检查', tags: [], body: '正文' },
    { title: '检查 API 结果', tags: [], body: '正文' }
  ]
  let library = drafts.reduce(savePrompt, emptyLibrary())
  library = togglePin(togglePin(library, 3), 6)
  library = recordCopy(library, 9)
  const query = '　aPi 检查\t'
  const matches = orderPinned(filterItems(library, query), [6, 3])
  const before = structuredClone(matches)
  assert.deepEqual(rankMatches(matches, query).map(item => item.id), [5, 4, 6, 3, 9, 8, 2, 1])
  assert.deepEqual(matches, before)

  const tagOnly = filterItems(library, '', 'api')
  assert.deepEqual(tagOnly.map(item => item.id), [1, 2])
  for (const blank of ['', ' \t　\n']) {
    assert.equal(rankMatches(matches, blank), matches)
    assert.equal(rankMatches(tagOnly, blank), tagOnly)
  }
})

test('Unicode search ranks title, tag and body without changing whitespace matching', () => {
  const library = [
    { title: '手记', tags: [], body: '😀 CAFÉ' },
    { title: '选题', tags: ['😀', 'café'], body: '正文' },
    { title: 'CAFÉ 😀', tags: [], body: '正文' }
  ].reduce(savePrompt, emptyLibrary())
  const query = '😀　café'
  assert.deepEqual(rankMatches(filterItems(library, query), query).map(item => item.id), [3, 2, 1])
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

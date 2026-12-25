import { assert, test } from 'orca/testing'
import { deletePrompt, filterItems, recordCopy, restorePrompt, togglePin } from '../panel/model.js'
import type { Library } from '../panel/model.js'
import { moveVisible, orderPinned, reconcilePins, reconcileTags, restoreSlot } from '../panel/order.js'

const library: Library = {
  version: 1,
  nextId: 6,
  items: [
    { id: 1, title: 'A', body: 'A', tags: ['Visible'], pinned: true },
    { id: 2, title: 'X', body: 'X', tags: ['Visible'], pinned: false },
    { id: 3, title: 'B', body: 'B', tags: ['Other'], pinned: true },
    { id: 4, title: 'Y', body: 'Y', tags: ['Visible'], pinned: false },
    { id: 5, title: 'C', body: 'C', tags: ['Visible'], pinned: true }
  ]
}

const pinnedIds = (lib: Library) => lib.items.filter(item => item.pinned).map(item => item.id)
const displayedIds = (lib: Library, order: number[], tag?: string) =>
  orderPinned(filterItems(lib, '', tag), order).map(item => item.id)

test('saved tag order keeps surviving tags with their current spelling and appends new tags', () => {
  const before = ['Perf', 'API', 'Removed', 'api', 'PERF']
  const tags = ['API', 'New', 'PERF']
  const result = reconcileTags(before, tags)
  assert.deepEqual(result, ['PERF', 'API', 'New'])
  assert.deepEqual(reconcileTags(result, ['New', 'PERF', 'API']), result)
  assert.deepEqual(reconcileTags(before, []), [])
  assert.deepEqual(before, ['Perf', 'API', 'Removed', 'api', 'PERF'])
  assert.deepEqual(tags, ['API', 'New', 'PERF'])
})

test('tag preferences ignore invalid entries and preserve first live spelling for duplicates', () => {
  const tags = ['API', 'api', 'Perf']
  for (const malformed of [undefined, null, { api: 0 }, 'perf']) {
    assert.deepEqual(reconcileTags(malformed, tags), ['API', 'Perf'])
  }
  assert.deepEqual(reconcileTags([true, '', '  ', {}, null, 'perf'], tags), ['Perf', 'API'])
})

test('pin preferences drop stale and invalid ids and append newly pinned ids', () => {
  const ids = [9, 2, 6, 7]
  const saved = [6, '7', null, 6, -2, 5.5, '9', 0, false, {}, 30, 2]
  assert.deepEqual(reconcilePins(saved, ids), [6, 2, 9, 7])
  for (const malformed of [undefined, null, { ids: [2, 6] }, '6,2']) {
    assert.deepEqual(reconcilePins(malformed, ids), ids)
  }
  assert.deepEqual(reconcilePins(saved, []), [])
})

test('the pin view stays fixed across copies and ordinary items retain recency order', () => {
  const order = reconcilePins(undefined, pinnedIds(library))
  const copied = recordCopy(recordCopy(library, 5), 4)
  assert.deepEqual(displayedIds(library, order), [1, 3, 5, 2, 4])
  assert.deepEqual(displayedIds(copied, order), [1, 3, 5, 4, 2])
  assert.deepEqual(displayedIds(copied, order, 'visible'), [1, 5, 4, 2])
  assert.deepEqual(displayedIds(copied, [4, 3, 3, 99]), [3, 5, 1, 4, 2])
  assert.deepEqual(copied.items.map(item => item.id), [4, 5, 1, 2, 3])
  const unpinned = togglePin(copied, 1)
  const afterUnpin = reconcilePins(order, pinnedIds(unpinned))
  assert.deepEqual(displayedIds(unpinned, afterUnpin), [3, 5, 4, 1, 2])
  const repinned = togglePin(unpinned, 1)
  assert.deepEqual(displayedIds(repinned, reconcilePins(afterUnpin, pinnedIds(repinned))), [3, 5, 1, 4, 2])
})

test('moving visible ids through final positions leaves hidden positions in place', () => {
  const order = [1, 8, 3, 5, 11, 7]
  const visible = [1, 3, 5, 7]
  const moved = moveVisible(order, visible, 0, 2)
  assert.deepEqual(moved, [3, 8, 5, 1, 11, 7])
  assert.deepEqual(moveVisible(moved, [3, 5, 1, 7], 3, 0), [7, 8, 3, 5, 11, 1])
  assert.deepEqual(order, [1, 8, 3, 5, 11, 7])
  assert.deepEqual(visible, [1, 3, 5, 7])
  assert.deepEqual(moveVisible(['A', 'B', 'C', 'D'], ['A', 'C'], 1, 0), ['C', 'B', 'A', 'D'])
})

test('stale moves and invalid positions preserve the previous order', () => {
  const order = [1, 3, 5]
  for (const visible of [[5, 1], [1, 9], [1, 1], []]) {
    assert.equal(moveVisible(order, visible, 0, 1), order)
  }
  for (const [from, to] of [[-1, 1], [0, 2], [0, 0], [0, 0.2], [Infinity, 1]]) {
    assert.equal(moveVisible(order, [1, 5], from, to), order)
  }
  const duplicateOrder = [1, 3, 3, 5]
  assert.equal(moveVisible(duplicateOrder, [1, 5], 0, 1), duplicateOrder)
})

test('undo restores the prior pin slot and clamps a slot if the group shrank', () => {
  const order = [5, 1, 3]
  const deleted = deletePrompt(library, 1)
  const afterDelete = reconcilePins(order, pinnedIds(deleted))
  assert.deepEqual(afterDelete, [5, 3])
  const restored = restorePrompt(deleted, library.items[0], 0)
  const reconciled = reconcilePins(afterDelete, pinnedIds(restored))
  assert.deepEqual(reconciled, [5, 3, 1])
  assert.deepEqual(restoreSlot(reconciled, 1, order.indexOf(1)), order)
  assert.deepEqual(restoreSlot([3, 5], 3, 20), [5, 3])
  assert.deepEqual(restoreSlot([3, 5], 5, -20), [5, 3])
  assert.equal(restoreSlot(reconciled, 100, 0), reconciled)
  assert.equal(restoreSlot(reconciled, 1, 0.5), reconciled)
  assert.equal(restoreSlot(reconciled, 1, 2), reconciled)
  assert.deepEqual(reconciled, [5, 3, 1])
})

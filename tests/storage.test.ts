import { assert, test } from 'orca/testing'
import { emptyLibrary, mergeCurated, recordCopy, savePrompt, togglePin } from '../panel/model.js'
import { curatedTag, examples } from '../panel/examples.js'
import { createStore, LegacyPartsError, MAX_LIBRARY_BYTES } from '../panel/storage.js'

type Listener = (event: { key: string }) => void
type Library = ReturnType<typeof emptyLibrary>

function fakeStorage() {
  const data = new Map<string, unknown>()
  const listeners = new Set<Listener>()
  const notify = (key: string) => listeners.forEach(fn => fn({ key }))
  return {
    data,
    async keys() { return [...data.keys()] },
    async get(key: string) { return structuredClone(data.get(key) ?? null) },
    async set(key: string, value: unknown) {
      const message = JSON.stringify({ method: 'storage.set', key, value })
      assert.ok(new TextEncoder().encode(message).length < 64 * 1024)
      data.set(key, structuredClone(value))
      notify(key)
    },
    async delete(key: string) { data.delete(key); notify(key) },
    onDidChange(fn: Listener) {
      listeners.add(fn)
      return { dispose: () => listeners.delete(fn) }
    }
  }
}

const large = '中文😀\r\n\t\\\" '.repeat(9000)
const append = (body: string) => (lib: Library) =>
  savePrompt(lib, { title: '测试', body, tags: ['存储'] })

test('rapid edits use fresh state and a rejected update does not block the queue', async () => {
  const host = fakeStorage()
  const store = createStore(host)
  assert.deepEqual(await store.read(), emptyLibrary())
  assert.equal(host.data.size, 0)
  await Promise.all([
    store.update(append('one')),
    assert.rejects(store.update(append('  '))),
    store.update(append('two')),
    store.update((lib: Library) => togglePin(lib, 2))
  ])
  assert.equal(host.data.size, 1)
  const { items } = await createStore(host).read()
  assert.deepEqual(items.map(item => [item.body, item.pinned]), [['one', false], ['two', true]])
})

test('a curated batch publishes once, retries safely and never leaves a partial collection', async () => {
  const host = fakeStorage()
  const store = createStore(host)
  const before = await store.update(append('personal'))
  const importAll = (lib: Library) => mergeCurated(lib, examples, curatedTag).library
  const set = host.set
  host.set = async () => { throw new Error('Storage unavailable') }
  await assert.rejects(store.update(importAll), /保存/)
  assert.deepEqual(await store.read(), before)
  let writes = 0
  host.set = async (key, value) => {
    writes++
    await set(key, value)
  }
  await Promise.all([store.update(importAll), store.update(importAll)])
  assert.equal(writes, 1)
  const saved = await createStore(host).read()
  assert.equal(saved.items.length, 12)
  assert.deepEqual(saved.items[0], before.items[0])
})

test('multi-byte prompts survive chunk boundaries and cleanup after shrinking', async () => {
  const host = fakeStorage()
  const store = createStore(host)
  const saved = await store.update(append(large))
  assert.ok(host.data.size > 2)
  assert.deepEqual(await createStore(host).read(), saved)
  await store.update(() => emptyLibrary())
  assert.equal(host.data.size, 1)
  assert.deepEqual(await createStore(host).read(), emptyLibrary())
})

test('corrupt heads and missing parts never get replaced by an empty library', async () => {
  const host = fakeStorage()
  const store = createStore(host)
  await store.update(append(large))
  const key = [...host.data.keys()].find(key => key !== 'library')
  if (!key) throw new Error('Expected multiple parts')
  host.data.delete(key)
  const snapshot = structuredClone(host.data)
  await assert.rejects(store.update(append('missing')), /无法读取/)
  assert.deepEqual(host.data, snapshot)
  host.data.set('library', { revision: '1-2-3-4', data: { items: [] } })
  await assert.rejects(store.update(append('invalid')), /无法读取/)
})

test('a missing head cannot turn a known library into first use, even after a failed refresh', async () => {
  const host = fakeStorage()
  const store = createStore(host)
  const saved = await store.update(append('original'))
  const snapshot = structuredClone(host.data)
  const { get, keys } = host
  host.get = async () => null
  host.keys = async () => []
  assert.equal(await store.isCurrent(), false)
  await assert.rejects(store.read(), /无法读取/)
  await assert.rejects(store.update(append('draft')), /无法读取/)
  assert.deepEqual(host.data, snapshot)
  Object.assign(host, { get, keys })
  assert.deepEqual(await store.update(append('draft')), append('draft')(saved))
})

test('an unreadable cold start cannot publish over an existing library', async () => {
  for (const body of ['draft', large]) {
    const host = fakeStorage()
    await createStore(host).update(append('original'))
    const snapshot = structuredClone(host.data)
    host.get = async () => null
    await assert.rejects(createStore(host).read(), /无法读取/)
    host.keys = async () => []
    const cold = createStore(host)
    await assert.rejects(cold.update(append(body)))
    assert.deepEqual(host.data, snapshot)
  }
})

test('an incomplete read remembers the head even if no snapshot was accepted', async () => {
  const host = fakeStorage()
  await createStore(host).update(append(large))
  const reader = createStore(host)
  const get = host.get
  host.get = async key => key === 'library' ? get(key) : null
  await assert.rejects(reader.read(), /无法读取/)
  host.get = async () => null
  host.keys = async () => []
  await assert.rejects(reader.update(append('draft')), /无法读取/)
})

test('capacity, partial staging and failed publication keep the last valid generation', async () => {
  const host = fakeStorage()
  const store = createStore(host)
  await store.update(append(large))
  const snapshot = structuredClone(host.data)
  await assert.rejects(store.update(append('A'.repeat(MAX_LIBRARY_BYTES))), /1 MiB/)
  assert.deepEqual(host.data, snapshot)
  const set = host.set
  let writes = 0
  host.set = async (key, value) => {
    if (++writes === 2) throw new Error('Interrupted')
    await set(key, value)
  }
  await assert.rejects(store.update(append('stage')), /写入/)
  assert.deepEqual(host.data, snapshot)
  host.set = async (key, value) => {
    if (key === 'library') throw new Error('Publication failed')
    await set(key, value)
  }
  await assert.rejects(store.update(append('publish')), /保存/)
  assert.deepEqual(host.data, snapshot)
})

test('lost acknowledgement during staging leaves no orphan parts or changes to the active data', async () => {
  const host = fakeStorage()
  const store = createStore(host)
  const original = await store.update(append(large))
  const snapshot = structuredClone(host.data)
  const set = host.set
  host.set = async (key, value) => {
    await set(key, value)
    if (key !== 'library') throw new Error('Lost acknowledgement')
  }
  await assert.rejects(store.update(append('extra')), /写入/)
  assert.deepEqual(host.data, snapshot)
  assert.deepEqual(await store.read(), original)
})

test('lost acknowledgement after publishing does not delete the new parts', async () => {
  const host = fakeStorage()
  const set = host.set
  host.set = async (key, value) => {
    await set(key, value)
    if (key === 'library') throw new Error('Lost acknowledgement')
  }
  const saved = await createStore(host).update(append(large))
  assert.deepEqual(await createStore(host).read(), saved)
})

test('a lost acknowledgement and null read leave the new generation readable', async () => {
  for (const first of [true, false]) {
    const host = fakeStorage()
    const store = createStore(host)
    const before = first ? emptyLibrary() : await store.update(append(large))
    const { get, set } = host
    host.set = async (key, value) => {
      await set(key, value)
      if (key === 'library') {
        host.get = async () => null
        throw new Error('Lost acknowledgement')
      }
    }
    await assert.rejects(store.update(append(large)), /无法确认/)
    Object.assign(host, { get, set })
    const reader = createStore(host)
    assert.deepEqual(await reader.read(), append(large)(before))
    await reader.update(append('retry'))
    const head = await get('library') as { count: number }
    assert.equal(host.data.size, head.count + 1)
  }
})

test('legacy leftovers can block the very first publication even after staging succeeds', async () => {
  for (const body of ['first', large]) {
    const host = fakeStorage()
    const store = createStore(host)
    const legacy = 'part-1-2-3-4-0'
    host.data.set(legacy, 'old')
    const set = host.set
    host.set = async (key, value) => {
      if (key === 'library') throw new Error('Storage full')
      await set(key, value)
    }
    const error = await store.update(append(body)).catch(e => e)
    assert.ok(error instanceof LegacyPartsError)
    assert.deepEqual([...host.data.keys()], [legacy])
    await store.clearLegacyParts(error)
    host.set = set
    assert.deepEqual(await store.update(append(body)), append(body)(emptyLibrary()))
  }
})

test('cleanup never touches active chunks, unknown keys or an unconfirmed legacy write', async () => {
  const host = fakeStorage()
  const store = createStore(host)
  const before = await store.update(append(large))
  const legacy = 'part-1-2-3-4-0'
  const concurrent = 'part-4-3-2-1-0'
  const unrelated = ['tagOrder', 'part-9-future', 'part-20000000000-2-3-4-99',
    'part-29999999999-1-2-3-0', 'part-20000000001-1-2-3-00', 'part-00-1-2-3-0']
  for (const key of [...unrelated, legacy]) host.data.set(key, 'keep')
  const set = host.set
  host.set = async () => { throw new Error('Storage full') }
  const error = await store.update(append('draft')).catch(e => e)
  assert.ok(error instanceof LegacyPartsError)
  assert.equal(host.data.get(legacy), 'keep')
  host.set = set
  host.data.set(concurrent, 'keep')
  await store.clearLegacyParts(error)
  assert.equal(host.data.has(legacy), false)
  for (const key of [...unrelated, concurrent]) assert.equal(host.data.get(key), 'keep')
  assert.deepEqual(await store.read(), before)
  host.set = async () => { throw new Error('Storage full') }
  const stale = await store.update(append('draft')).catch(e => e)
  host.set = set
  await createStore(host).update(append('another window'))
  await assert.rejects(store.clearLegacyParts(stale), /其他窗口/)
  assert.equal(host.data.get(concurrent), 'keep')
})

test('an unreadable first-use store cannot falsely confirm a silent cleanup failure', async () => {
  const host = fakeStorage()
  const store = createStore(host)
  const legacy = 'part-1-2-3-4-0'
  host.data.set(legacy, 'old')
  const { set, keys } = host
  host.set = async () => { throw new Error('Storage full') }
  const error = await store.update(append('draft')).catch(e => e)
  assert.ok(error instanceof LegacyPartsError)
  host.set = set
  host.delete = async () => { host.keys = async () => [] }
  await assert.rejects(store.clearLegacyParts(error), /未能清理/)
  assert.ok((await keys()).includes(legacy))
})

test('an older writer outside the lock during staging is still detected', async () => {
  const host = fakeStorage()
  const set = host.set
  let changed = false
  host.set = async (key, value) => {
    await set(key, value)
    if (!changed && key.startsWith('part-')) {
      changed = true
      await set('library', { revision: '3-1-4-1', data: append('other panel')(emptyLibrary()) })
    }
  }
  const store = createStore(host)
  await assert.rejects(store.update(append(large)), /其他窗口/)
  assert.deepEqual(await store.read(), append('other panel')(emptyLibrary()))
  assert.equal(host.data.size, 1)
})

test('two stores preserve independent edits and copy recency, including chunked data', async () => {
  for (const body of ['first', large]) {
    const host = fakeStorage()
    const a = createStore(host)
    const b = createStore(host)
    await a.update(lib => append('second')(append(body)(lib)))
    const edit = (lib: Library) => savePrompt(lib, { ...lib.items[0], body: body + '!' })
    await Promise.all([a.update(edit), b.update(lib => recordCopy(lib, 2))])
    await Promise.all([a.update(append('third')), b.update(append('fourth'))])
    const fresh = await createStore(host).read()
    assert.deepEqual(fresh.items.map(item => item.id), [2, 1, 3, 4])
    assert.deepEqual(fresh.items.map(item => item.body), ['second', body + '!', 'third', 'fourth'])
    const head = await host.get('library') as { count?: number }
    assert.equal(host.data.size, 1 + (head.count ?? 0))
  }
})

test('a rejected update releases the queue for a waiting panel', async () => {
  const host = fakeStorage()
  const a = createStore(host)
  const b = createStore(host)
  await a.update(append('original'))
  const set = host.set
  host.set = async () => {
    host.set = set
    throw new Error('Simulated interrupted write')
  }
  await Promise.all([
    assert.rejects(a.update(append('failed')), /保存/),
    b.update(append('after failure'))
  ])
  assert.deepEqual((await a.read()).items.map(item => item.body), ['original', 'after failure'])
})

test('a reader can recover when publication retires the chunks it was about to fetch', async () => {
  const host = fakeStorage()
  const writer = createStore(host)
  await writer.update(append(large))
  const get = host.get
  host.get = async key => {
    const value = await get(key)
    if (key === 'library') {
      host.get = get
      await writer.update(append('new generation'))
    }
    return value
  }
  const reader = createStore(host)
  assert.deepEqual(await reader.read(), await writer.read())
})

test('an update identifies an external change even before its notification arrives', async () => {
  const host = fakeStorage()
  const a = createStore(host)
  const b = createStore(host)
  await a.update(append('initial'))
  await b.update(append('another window'))
  let changes = 0
  const stale = () => { changes++ }
  const copy = (lib: Library) => recordCopy(lib, 2)
  assert.equal(await a.isCurrent(), false)
  await a.update(copy, stale)
  assert.equal(await a.isCurrent(), true)
  await a.update(copy, stale)
  assert.equal(changes, 1)
})

test('watch ignores own writes, observes a remote save once and unsubscribes', async () => {
  const host = fakeStorage()
  const local = createStore(host)
  const other = createStore(host)
  let changes = 0
  const stop = local.watch(() => { changes++ })
  await local.update(append(large))
  await local.read()
  assert.equal(changes, 0)
  await other.update(append('external'))
  assert.equal((await local.read()).items.length, 2)
  assert.equal(changes, 1)
  stop()
  await other.update(append('again'))
  await local.read()
  assert.equal(changes, 1)
})

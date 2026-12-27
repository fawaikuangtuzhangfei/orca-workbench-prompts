import { assert, test } from 'orca/testing'
import { reconcileTags } from '../panel/order.js'
import { orderPreference } from '../panel/preference.js'

type Listener = (event: { key: string }) => void

const key = 'tagOrder'
const members = ['API', 'Review', 'Plan']

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

function setup(saved: unknown = null, isLibraryCurrent = async () => true) {
  const data = new Map<string, unknown>([[key, saved]])
  const listeners = new Set<Listener>()
  const reads: string[] = []
  const writes: unknown[] = []
  const publish = (name: string, value: unknown) => {
    data.set(name, structuredClone(value))
    listeners.forEach(listener => listener({ key: name }))
  }
  const host = {
    async keys() {
      return data.get(key) === null ? ['library'] : ['library', key]
    },
    async get(name: string) {
      reads.push(name)
      return structuredClone(data.get(name) ?? null)
    },
    async set(name: string, value: unknown) {
      writes.push(structuredClone(value))
      publish(name, value)
    },
    onDidChange(listener: Listener) {
      listeners.add(listener)
      return { dispose: () => listeners.delete(listener) }
    }
  }
  const calls = { changed: 0, errors: 0 }
  const preference = orderPreference(host, key, reconcileTags, () => calls.changed++, () => calls.errors++, isLibraryCurrent)
  return { preference, host, publish, data, reads, writes, calls }
}

test('membership seeds and updates the stored order while copy recency creates no writes', async () => {
  const { preference, writes, calls } = setup()
  await preference.load()
  preference.sync([])
  await preference.flush()
  assert.deepEqual(writes, [])

  preference.sync(members)
  await preference.flush()
  assert.deepEqual(writes, [members])
  preference.sync(['Plan', 'API', 'Review'])
  await preference.flush()
  assert.deepEqual(writes, [members])

  preference.sync(['New', 'Plan', 'API'])
  await preference.flush()
  assert.deepEqual(preference.value, ['API', 'Plan', 'New'])
  assert.deepEqual(writes, [members, ['API', 'Plan', 'New']])
  assert.deepEqual(calls, { changed: 0, errors: 0 })
})

test('a preference in an unknown format is left alone until the user explicitly moves an item', async () => {
  const { preference, writes } = setup({ futureVersion: 2 })
  await preference.load()
  preference.sync(members)
  await preference.flush()
  assert.deepEqual(preference.value, members)
  assert.deepEqual(writes, [])
  const moved = ['Review', 'Plan', 'API']
  preference.set(moved)
  await preference.flush()
  assert.deepEqual(writes, [moved])
})

test('a move published during startup wins over the initial library order', async () => {
  const remote = ['Plan', 'API', 'Review']
  for (const saved of [null, members]) {
    const { preference, publish, writes, calls } = setup(saved)
    await preference.load()
    publish(key, remote)
    preference.sync(members)
    await preference.flush()
    assert.deepEqual(preference.value, remote)
    assert.deepEqual(writes, [])
    assert.deepEqual(calls, { changed: 1, errors: 0 })
  }
})

test('moves keep unseen and independently reordered slots, including case changes', async () => {
  const visible = [...members, 'Notes']
  const { preference, data, calls } = setup(visible)
  await preference.load()
  preference.sync(visible)
  // The new first pair and a hidden member arrive before the notifications.
  data.set(key, ['Review', 'Next', 'api', 'Plan', 'Notes'])
  preference.set(['API', 'Review', 'Notes', 'Plan'])
  await preference.flush()
  assert.deepEqual(data.get(key), ['Review', 'Next', 'API', 'Notes', 'Plan'])
  assert.deepEqual(preference.value, ['Review', 'API', 'Notes', 'Plan'])
  preference.sync([...visible, 'Next'])
  await preference.flush()
  assert.deepEqual(preference.value, data.get(key))
  assert.equal(calls.errors, 0)
})

test('overlapping moves show the committed order without saving a partial result', async () => {
  const { preference, data, writes, calls } = setup(members)
  await preference.load()
  preference.sync(members)
  const remote = ['Review', 'API', 'Plan']
  data.set(key, remote)
  preference.set(['API', 'Plan', 'Review'])
  await preference.flush()
  assert.deepEqual(data.get(key), remote)
  assert.deepEqual(preference.value, remote)
  assert.deepEqual(calls, { changed: 1, errors: 1 })
  assert.deepEqual(writes, [])
  const retry = ['Review', 'Plan', 'API']
  preference.set(retry)
  await preference.flush()
  assert.deepEqual(data.get(key), retry)
})

test('a stale library cannot remove or reinstate members by writing an order', async () => {
  for (const visible of [members.slice(0, 2), [...members, 'New']]) {
    const { preference, data, writes } = setup(members, async () => false)
    await preference.load()
    preference.sync(members)
    preference.sync(visible)
    await preference.flush()
    assert.deepEqual(data.get(key), members)
    assert.deepEqual(writes, [])
  }
})

test('unexpected null reads cannot reseed an existing order', async () => {
  const { preference, host, data, writes, calls } = setup(members)
  await preference.load()
  preference.sync(members)
  const read = host.get
  host.get = async () => null
  preference.sync([...members, 'New'])
  await preference.flush()
  assert.deepEqual(data.get(key), members)
  assert.deepEqual(writes, [])
  assert.equal(calls.errors, 1)
  host.get = read
  const moved = ['Review', 'API', 'Plan', 'New']
  preference.set(moved)
  await preference.flush()
  assert.deepEqual(data.get(key), moved)
})

test('a rapid follow-up move retains an independent change merged during the first save', async () => {
  const visible = [...members, 'Notes', 'Ideas']
  const { preference, host, data, calls } = setup(visible)
  await preference.load()
  preference.sync(visible)
  data.set(key, ['Review', 'API', 'Plan', 'Notes', 'Ideas'])
  const started = deferred(), release = deferred()
  const write = host.set
  host.set = async (name, value) => {
    started.resolve()
    await release.promise
    return write(name, value)
  }
  preference.set(['API', 'Review', 'Notes', 'Plan', 'Ideas'])
  await started.promise
  preference.set(['API', 'Review', 'Notes', 'Ideas', 'Plan'])
  release.resolve()
  await preference.flush()
  assert.deepEqual(data.get(key), ['Review', 'API', 'Notes', 'Ideas', 'Plan'])
  assert.deepEqual(preference.value, data.get(key))
  assert.equal(calls.errors, 0)
})

test('a remote order arriving before its membership update retains the restored slot', async () => {
  const saved = ['Plan', 'API']
  const remote = ['Plan', 'Review', 'API']
  const { preference, publish, writes } = setup(saved)
  await preference.load()
  preference.sync(saved)
  publish(key, remote)
  await preference.flush()
  preference.sync(members)
  await preference.flush()
  assert.deepEqual(preference.value, remote)
  assert.deepEqual(writes, [])
})

test('a remote move during an automatic read supersedes its stale result', async () => {
  const { preference, host, publish, writes } = setup()
  await preference.load()
  const read = host.get
  const started = deferred()
  const release = deferred()
  host.get = async name => {
    const snapshot = await read(name)
    started.resolve()
    await release.promise
    return snapshot
  }
  preference.sync(members)
  await started.promise
  const moved = ['Plan', 'Review', 'API']
  publish(key, moved)
  release.resolve()
  await preference.flush()
  assert.deepEqual(preference.value, moved)
  assert.deepEqual(writes, [])
})

test('copying an item that changes the first spelling of a tag does not write a new order', async () => {
  const { preference, writes } = setup(members)
  await preference.load()
  preference.sync(members)
  preference.sync(['Review', 'api', 'Plan'])
  await preference.flush()
  assert.deepEqual(preference.value, ['api', 'Review', 'Plan'])
  assert.deepEqual(writes, [])
})

test('rapid moves retain the latest order despite the first write echo and delayed acknowledgement', async () => {
  const { preference, host, data, writes, calls } = setup(members)
  const write = host.set
  const published = deferred()
  const acknowledge = deferred()
  let holdFirst = true
  host.set = async (name, value) => {
    await write(name, value)
    if (!holdFirst) return
    holdFirst = false
    published.resolve()
    await acknowledge.promise
  }
  await preference.load()
  preference.sync(members)
  const first = ['Plan', 'API', 'Review']
  preference.set(first)
  await published.promise

  const latest = ['Review', 'API', 'Plan']
  preference.set(['API', 'Plan', 'Review'])
  preference.set(latest)
  assert.deepEqual(preference.value, latest)
  assert.deepEqual(data.get(key), first)
  acknowledge.resolve()
  await preference.flush()

  assert.deepEqual(preference.value, latest)
  assert.deepEqual(data.get(key), latest)
  assert.deepEqual(writes, [first, latest])
  assert.deepEqual(calls, { changed: 0, errors: 0 })
})

test('a rejected initial read allows a local fallback and skips writes from membership changes', async () => {
  const saved = ['Plan', 'Review', 'API']
  const { preference, host, data, writes, calls } = setup(saved)
  host.get = async () => { throw new Error('Read failed') }

  await preference.load()
  preference.sync(members)
  preference.sync(['Plan', 'Review', 'New'])
  await preference.flush()

  assert.deepEqual(preference.value, ['Review', 'Plan', 'New'])
  assert.deepEqual(data.get(key), saved)
  assert.deepEqual(writes, [])
  assert.deepEqual(calls, { changed: 0, errors: 1 })
})

test('a failed explicit save reports the failure and the same order can be retried', async () => {
  const { preference, host, data, writes, calls } = setup(members)
  const write = host.set
  host.set = async () => { throw new Error('Write failed') }
  await preference.load()
  preference.sync(members)

  const desired = ['Review', 'Plan', 'API']
  preference.set(desired)
  await preference.flush()
  assert.deepEqual(data.get(key), members)
  assert.deepEqual(preference.value, members)
  assert.deepEqual(calls, { changed: 1, errors: 1 })

  host.set = write
  preference.set(desired)
  await preference.flush()
  assert.deepEqual(data.get(key), desired)
  assert.deepEqual(preference.value, desired)
  assert.deepEqual(writes, [desired])
  assert.deepEqual(calls, { changed: 1, errors: 1 })
})

test('an order published before a lost reply is not reported as a failed save', async () => {
  const { preference, host, data, calls } = setup(members)
  const write = host.set
  host.set = async (name, value) => {
    await write(name, value)
    throw new Error('Reply lost')
  }
  await preference.load()
  preference.sync(members)
  const desired = ['Plan', 'Review', 'API']
  preference.set(desired)
  await preference.flush()
  assert.deepEqual(data.get(key), desired)
  assert.deepEqual(preference.value, desired)
  assert.equal(calls.errors, 0)
})

test('remote changes reconcile valid preferences and keep the visible order after bad reads', async () => {
  const { preference, host, publish, reads, writes, calls } = setup(members)
  const read = host.get
  await preference.load()
  preference.sync(members)
  const remote = ['Plan', 'API', 'Review']

  publish('unrelated', remote)
  await preference.flush()
  assert.deepEqual(reads, [key])
  publish(key, ['Plan', 'Removed', false, 'aPi', 'Plan'])
  await preference.flush()
  assert.deepEqual(preference.value, remote)
  assert.equal(calls.changed, 1)

  publish(key, { order: members })
  await preference.flush()
  assert.deepEqual(preference.value, remote)
  assert.equal(calls.changed, 1)

  host.get = async () => { throw new Error('Read failed') }
  const errors = calls.errors
  publish(key, members)
  await preference.flush()
  assert.deepEqual(preference.value, remote)
  assert.equal(calls.errors, errors + 1)

  host.get = read
  publish(key, members)
  await preference.flush()
  assert.deepEqual(preference.value, members)
  assert.deepEqual(writes, [])
  assert.equal(calls.changed, 2)
})

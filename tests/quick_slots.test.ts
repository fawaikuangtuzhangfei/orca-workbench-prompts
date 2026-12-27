import { assert, test } from 'orca/testing'
import { quickSlots } from '../panel/quick-slots.js'

const key = 'quickSlots'
const first = [7, null, 42, null, null, null, null, null, null]

function setup(value: unknown = first) {
  let listener: (event: { key: string }) => void
  const state = { value, writes: 0, errors: 0 }
  function publish(next: unknown) {
    state.value = structuredClone(next)
    listener({ key })
  }
  const host = {
    async keys() {
      return state.value === null ? ['library'] : ['library', key]
    },
    async get(name: string) {
      assert.equal(name, key)
      return structuredClone(state.value)
    },
    async set(name: string, next: unknown) {
      assert.equal(name, key)
      state.writes++
      publish(next)
    },
    onDidChange(fn: typeof listener) {
      listener = fn
      return { dispose() {} }
    }
  }
  const slots = quickSlots(host, () => {}, () => state.errors++)
  return { state, slots, host, publish }
}

test('move, clear and replace preserve other numbers and never write on read', async () => {
  const { state, slots } = setup()
  await slots.load()
  assert.equal(state.writes, 0)
  assert.equal(await slots.assign(7, 8), true)
  assert.deepEqual(slots.value, [null, null, 42, null, null, null, null, null, 7])
  assert.equal(await slots.assign(10, 2, 42), true)
  assert.equal(await slots.assign(10, -1), true)
  assert.deepEqual(slots.value, [null, null, null, null, null, null, null, null, 7])
  assert.deepEqual(state.value, slots.value)
  assert.equal(state.writes, 3)
  assert.equal(state.errors, 0)
})

test('invalid, duplicated or unreadable shortcuts fail closed without overwriting storage', async () => {
  for (const invalid of [42, [], [...first, 1], [42, ...first.slice(1)], ['7', ...first.slice(1)]]) {
    const { state, slots } = setup(invalid)
    await slots.load()
    assert.equal(slots.available, false)
    assert.equal(slots.value.every(id => id === null), true)
    assert.equal(await slots.assign(1, 1), false)
    assert.equal(state.writes, 0)
    assert.equal(state.errors, 1)
  }
  const { state, slots, host } = setup()
  await slots.load()
  host.get = async () => { throw Error() }
  await slots.load()
  assert.equal(slots.available, false)
  assert.equal(state.errors, 1)
  assert.equal(slots.value[0], null)
})

test('late bootstrap reads cannot undo a newer change from another panel', async () => {
  const { host, slots, publish } = setup()
  const get = host.get
  let release!: () => void
  host.get = () => new Promise(resolve => { release = () => resolve(first) })
  const pending = slots.load()
  host.get = get
  const fresh = [11, ...first.slice(1)]
  publish(fresh)
  release()
  await pending
  assert.deepEqual(slots.value, fresh)
  assert.equal(slots.busy, false)
})

test('a change arriving during the preflight read prevents a stale replacement', async () => {
  const { slots, host, state, publish } = setup()
  await slots.load()
  const get = host.get
  host.get = async name => {
    host.get = get
    const stale = await get(name)
    publish([55, ...first.slice(1)])
    return stale
  }
  assert.equal(await slots.assign(12, 0, 7), false)
  assert.equal(state.writes, 0)
  assert.equal(slots.value[0], 55)
})

test('an occupied number requires confirmation for the exact owner, even if the prompt is missing', async () => {
  const { slots, state } = setup()
  await slots.load()
  assert.equal(await slots.assign(12, 0), false)
  assert.equal(await slots.assign(12, 0, 99), false)
  assert.equal(state.writes, 0)
  assert.deepEqual(slots.value, first)
  assert.equal(await slots.assign(12, 0, 7), true)
  assert.equal(state.writes, 1)
  assert.deepEqual(slots.value, [12, ...first.slice(1)])
})

test('an unrelated binding survives a move and a stale source cannot clear its new slot', async () => {
  const { slots, state } = setup()
  await slots.load()
  state.value = [7, 99, ...first.slice(2)]
  assert.equal(await slots.assign(7, 5), true)
  assert.deepEqual(slots.value, [null, 99, 42, null, null, 7, null, null, null])
  state.value = [null, 99, 42, 7, null, null, null, null, null]
  assert.equal(await slots.assign(7, -1), false)
  assert.deepEqual(slots.value, state.value)
  assert.equal(state.writes, 1)
  assert.equal(state.errors, 1)
  assert.equal(await slots.assign(7, -1), true)
  assert.deepEqual(slots.value, [null, 99, ...first.slice(2)])
})

test('an ambiguous blank read cannot replace shortcuts, even on first use', async () => {
  for (const keys of [[], ['library', key]]) {
    const { slots, host, state } = setup(null)
    host.keys = async () => keys
    await slots.load()
    assert.equal(await slots.assign(7, 0), false)
    assert.equal(state.writes, 0)
  }
  const { slots, host, state } = setup()
  await slots.load()
  host.get = async () => null
  host.keys = async () => ['library']
  assert.equal(await slots.assign(12, 0, 7), false)
  assert.equal(state.writes, 0)
  assert.equal(slots.available, false)
})

test('conflicts and failed writes keep known shortcuts and allow retry', async () => {
  const { state, slots, host } = setup()
  await slots.load()
  state.value = [11, ...first.slice(1)]
  assert.equal(await slots.assign(12, 0, 7), false)
  assert.equal(state.writes, 0)
  assert.equal(slots.value[0], 11)
  const set = host.set
  host.set = async () => { throw Error() }
  assert.equal(await slots.assign(12, 0, 11), false)
  assert.equal(slots.value[0], 11)
  assert.equal(state.errors, 2)
  host.set = set
  const write = slots.assign(12, 0, 11)
  assert.equal(slots.busy, true)
  assert.equal(await slots.assign(13, 0, 11), false)
  assert.equal(await write, true)
  assert.equal(slots.value[0], 12)
})

test('an identical assignment and a lost write reply both use the confirmed shortcuts', async () => {
  const { slots, host, state } = setup()
  await slots.load()
  state.value = [7, 12, ...first.slice(2)]
  assert.equal(await slots.assign(12, 1), true)
  assert.equal(state.writes, 0)
  const write = host.set
  host.set = async (name, next) => {
    await write(name, next)
    throw new Error('Reply lost')
  }
  assert.equal(await slots.assign(10, 8), true)
  assert.deepEqual(slots.value, [7, 12, 42, null, null, null, null, null, 10])
  assert.deepEqual(slots.value, state.value)
  assert.equal(state.errors, 0)
  assert.equal(state.writes, 1)
})

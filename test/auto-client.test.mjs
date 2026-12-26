import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: ['src/client/auto-client.ts'], bundle: true, write: false, format: 'esm',
})
const { AutoPredictionClient } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = []
  const client = new AutoPredictionClient({ rpc: {
    call(channel, endpoint, payload, signal) {
      const request = Promise.withResolvers()
      calls.push({ ...request, payload, signal })
      return request.promise
    },
  } })
  const store = client.store('a')
  const unsubscribe = store.subscribe(() => {})
  t.after(() => client.dispose())
  const answer = async (state, cursor = 1, policy = 'mounted') => {
    calls.at(-1).resolve({ ok: true, cursor, policy, value: { state, reply: 'test' } })
    await Promise.resolve()
  }
  return { calls, store, client, answer, unsubscribe }
}

test('unchanged states back off to a cap, pending stays fast, poke restarts immediately', async t => {
  const { calls, store, answer } = fixture(t)
  for (const [state, delays] of [
    ['ready', [3000, 6000, 12000, 24000, 24000]],
    ['none', [1500, 3000, 6000, 12000, 12000]],
    ['pending', [350, 350]],
  ]) {
    for (const ms of delays) {
      await answer(state)
      const count = calls.length
      t.mock.timers.tick(ms - 1)
      assert.equal(calls.length, count)
      t.mock.timers.tick(1)
      assert.equal(calls.length, count + 1)
    }
  }
  await answer('ready')
  const count = calls.length
  store.poke()
  assert.equal(calls.length, count + 1)
})

test('reset, coalesced pokes, late replies and disposal cannot revive a stale poll', async t => {
  const { store, calls, answer, client } = fixture(t)
  store.reset()
  assert.ok(calls[0].signal.aborted)
  store.poke()
  store.poke()
  store.poke()
  assert.equal(calls.length, 2)
  calls[0].resolve({ ok: true, value: { state: 'ready', reply: 'stale' } })
  await Promise.resolve()
  assert.equal(store.getSnapshot().reply, '')
  await answer('none')
  assert.equal(calls.length, 3)
  client.dispose()
  await answer('ready')
  t.mock.timers.tick(60000)
  assert.equal(calls.length, 3)
  assert.equal(store.getSnapshot().reply, '')
})

test('dismissal survives polling and remount but a new cursor can repeat the same reply', async t => {
  const { store, answer, unsubscribe } = fixture(t)
  await answer('ready')
  store.dismiss()
  assert.equal(store.getSnapshot().reply, '')
  unsubscribe()
  store.subscribe(() => {})
  await answer('ready')
  assert.equal(store.getSnapshot().reply, '')
  store.poke()
  await answer('ready', 2)
  assert.equal(store.getSnapshot().reply, 'test')
})

test('focus wakes restricted mode and manual intent applies to one request', async t => {
  const { calls, store, answer } = fixture(t)
  await answer('none', 1, 'active-only')
  assert.equal(store.request(), false)
  store.setFocused(true)
  assert.ok(calls.at(-1).payload.focused)
  await answer('none', 1, 'manual')
  assert.ok(store.request())
  assert.ok(calls.at(-1).payload.manual)
  await answer('pending', 1, 'manual')
  t.mock.timers.tick(350)
  assert.equal(calls.at(-1).payload.manual, false)
})

test('late focus during initial policy discovery triggers a focused read', async t => {
  const { calls, store, answer } = fixture(t)
  store.setFocused(true)
  await answer('none', 1, 'active-only')
  assert.equal(calls.length, 2)
  assert.ok(calls[1].payload.focused)
})

test('switching sessions aborts the old read and refresh wakes only mounted stores', async t => {
  const { client, calls, unsubscribe, answer } = fixture(t)
  unsubscribe()
  const other = client.store('b')
  other.subscribe(() => {})
  assert.equal(calls[0].signal.aborted, true)
  await answer('ready')
  client.refresh()
  assert.deepEqual(calls.map(call => call.payload.sessionId), ['a', 'b', 'b'])
  assert.equal(other.getSnapshot().reply, 'test')
})

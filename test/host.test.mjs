import assert from 'node:assert/strict'
import test from 'node:test'
import { createVolatile, updateVolatile } from '@deepseek-ai/cosmokit'
import { Config, apply, inject, name, settingsOf } from '../index.js'

function fakeContext(llm = {}) {
  const resources = { handlers: [], effects: [], rpcDisposers: 0 }
  const controller = {
    async state() { return { cursor: -1, running: false, active: false } },
    async events() { return { records: [], hasMore: false, cursor: -1 } },
    async projections() { return null },
  }
  const scope = {
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') resources.effects.push(dispose)
    },
    connection: {
      rpc: {
        handle(channel, handler) {
          resources.handlers.push({ channel, handler })
          return async () => { resources.rpcDisposers += 1 }
        },
      },
    },
  }
  const ctx = {
    llm,
    sessionController: controller,
    logger: { warn() {} },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') resources.effects.push(dispose)
    },
    inject(deps, callback) {
      assert.deepEqual(deps, ['connection'])
      callback(scope)
    },
  }
  return { ctx, resources }
}

test('Host registers the automatic prediction RPC without a model-facing tool', () => {
  assert.equal(name, 'next-prompt')
  assert.deepEqual(inject, ['llm', 'sessionController'])
  assert.equal(typeof Config, 'function')
  const { ctx, resources } = fakeContext()
  apply(ctx, {})
  assert.equal(resources.handlers.length, 1)
  assert.equal(resources.handlers[0].channel, '/next-prompt-auto')
})

test('settingsOf follows volatile fields live and clamps edited values', () => {
  let autoPredict = true
  let maxReplyLength = 160
  let maxPredictionTokens = 700
  let predictionTimeoutMs = 20000
  let predictProvider = ''
  let predictModel = ''
  let predictReasoningEffort = ''
  const wrappers = {
    autoPredict: createVolatile(autoPredict),
    maxReplyLength: createVolatile(maxReplyLength),
    maxPredictionTokens: createVolatile(maxPredictionTokens),
    predictionTimeoutMs: createVolatile(predictionTimeoutMs),
    predictProvider: createVolatile(predictProvider),
    predictModel: createVolatile(predictModel),
    predictReasoningEffort: createVolatile(predictReasoningEffort),
  }
  const settings = settingsOf(wrappers)
  assert.equal(settings.autoPredict, true)
  assert.equal(settings.maxReplyLength, 160)
  assert.equal(settings.maxPredictionTokens, 700)
  assert.equal(settings.predictionTimeoutMs, 20000)
  assert.equal(settings.predictProvider, '')
  assert.equal(settings.predictModel, '')
  assert.equal(settings.predictReasoningEffort, '')

  autoPredict = false
  maxReplyLength = 220
  maxPredictionTokens = 900
  predictionTimeoutMs = 45000
  predictProvider = ' openrouter '
  predictModel = ' strong-model '
  predictReasoningEffort = ' high '
  for (const [key, value] of Object.entries({ autoPredict, maxReplyLength, maxPredictionTokens,
    predictionTimeoutMs, predictProvider, predictModel, predictReasoningEffort })) {
    updateVolatile(wrappers[key], createVolatile(value))
  }
  assert.equal(settings.autoPredict, false)
  assert.equal(settings.maxReplyLength, 220)
  assert.equal(settings.maxPredictionTokens, 900)
  assert.equal(settings.predictionTimeoutMs, 45000)
  assert.equal(settings.predictProvider, 'openrouter')
  assert.equal(settings.predictModel, 'strong-model')
  assert.equal(settings.predictReasoningEffort, 'high')

  maxReplyLength = 999
  maxPredictionTokens = 1
  predictionTimeoutMs = 1
  for (const [key, value] of Object.entries({ maxReplyLength, maxPredictionTokens, predictionTimeoutMs })) {
    updateVolatile(wrappers[key], createVolatile(value))
  }
  assert.equal(settings.maxReplyLength, 400)
  assert.equal(settings.maxPredictionTokens, 200)
  assert.equal(settings.predictionTimeoutMs, 2000)
})

test('the RPC exposes configured models and their reasoning efforts to the owner', async () => {
  const llm = {
    async listProviders() { return [{ id: 'p1', name: 'Provider One' }] },
    async listModels(provider) {
      assert.equal(provider, 'p1')
      return [{ id: 'm1', name: 'Model One' }]
    },
    async resolveModelInfo(provider, model, signal) {
      assert.equal(provider, 'p1')
      assert.equal(model, 'm1')
      assert.ok(signal instanceof AbortSignal)
      return {
        name: 'Model One',
        reasoning: {
          efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High', description: 'More reasoning' }],
          defaultEffort: 'low',
        },
      }
    },
  }
  const { ctx, resources } = fakeContext(llm)
  apply(ctx, {})
  const { handler } = resources.handlers[0]
  const owner = { principal: { kind: 'owner' } }
  const signal = new AbortController().signal

  const list = await handler('models', {}, signal, owner)
  assert.deepEqual(list, {
    ok: true,
    value: {
      providers: [{ id: 'p1', name: 'Provider One' }],
      models: [{ provider: 'p1', id: 'm1', name: 'Model One' }],
      errors: [],
    },
  })
  const info = await handler('model-info', { provider: 'p1', model: 'm1' }, signal, owner)
  assert.equal(info.ok, true)
  assert.deepEqual(info.value.efforts, [
    { id: 'low', name: 'Low' },
    { id: 'high', name: 'High', description: 'More reasoning' },
  ])
  assert.equal(info.value.defaultEffort, 'low')

  const foreign = await handler('models', {}, signal, { principal: { kind: 'guest' } })
  assert.equal(foreign.ok, false)
  assert.equal(foreign.error.code, 'next-prompt/forbidden')
  const incomplete = await handler('model-info', { provider: 'p1', model: '  ' }, signal, owner)
  assert.equal(incomplete.ok, false)
  assert.equal(incomplete.error.code, 'next-prompt/bad-request')
})

test('the RPC handler accepts owner reads and rejects invalid or foreign callers', async () => {
  const { ctx, resources } = fakeContext()
  apply(ctx, {})
  const { handler } = resources.handlers[0]
  const owner = { principal: { kind: 'owner' } }
  const signal = new AbortController().signal

  const empty = await handler('get', { sessionId: 'session-empty' }, signal, owner)
  assert.deepEqual(empty, { ok: true, value: { state: 'none', reply: '' } })

  assert.deepEqual(await handler('status', {}, signal, owner), { ok: true, value: 'unknown' })
  assert.equal((await handler('status', {}, signal, { principal: { kind: 'guest' } })).ok, false)
  const detailed = await handler('get', { sessionId: 'session-empty', details: true }, signal, owner)
  assert.equal(detailed.policy, 'mounted')

  const wrongMethod = await handler('set', { sessionId: 'session-empty' }, signal, owner)
  assert.equal(wrongMethod.ok, false)
  assert.equal(wrongMethod.error.code, 'next-prompt/forbidden')

  const foreign = await handler('get', { sessionId: 'session-empty' }, signal, { principal: { kind: 'guest' } })
  assert.equal(foreign.ok, false)
  assert.equal(foreign.error.code, 'next-prompt/forbidden')

  const malformed = await handler('get', { sessionId: '   ' }, signal, owner)
  assert.equal(malformed.ok, false)
  assert.equal(malformed.error.code, 'next-prompt/bad-request')

  const nonString = await handler('get', null, signal, owner)
  assert.equal(nonString.ok, false)
  assert.equal(nonString.error.code, 'next-prompt/bad-request')
})

test('disposing the plugin releases the RPC and predictor effects', () => {
  const { ctx, resources } = fakeContext()
  apply(ctx, {})
  assert.equal(resources.effects.length, 2)
  for (const dispose of resources.effects) dispose()
  assert.equal(resources.rpcDisposers, 1)
})

test('ordinary get methods are never invoked and malformed config fails closed', () => {
  const impostor = { get() { throw new Error('must not call') } }
  const settings = settingsOf({ autoPredict: impostor, predictModel: impostor, autoPredictSessions: 'invalid' })
  assert.equal(settings.autoPredict, false)
  assert.equal(settings.predictModel, '')
  assert.equal(settings.autoPredictSessions, 'manual')
  assert.equal(settingsOf().autoPredictSessions, 'mounted')
})

/** Host half of Next-step suggestions: one automatic predicted user reply and its authenticated RPC. */
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { AutoPredictor } from './src/auto-predictor.mjs'
import {
  NEXT_PROMPT_CHANNEL,
  NEXT_PROMPT_RPC_GET,
  NEXT_PROMPT_RPC_MODEL_INFO,
  NEXT_PROMPT_RPC_MODELS,
  resolvePromptOptions,
} from './src/shared.mjs'

// Share the running Harness' module instances. A second copy of schemastery
// would otherwise bring different schema internals.
const hostAnchor = (() => {
  try {
    if (process.argv[1] !== undefined) return createRequire(process.argv[1])
  } catch {
    // Fall through to the installation anchor.
  }
  try {
    if (process.env.DSH_INSTALL_DIR !== undefined) {
      return createRequire(`${process.env.DSH_INSTALL_DIR}/package.json`)
    }
  } catch {
    // Fall through to normal Node resolution.
  }
  return undefined
})()

async function importRuntime(specifier) {
  if (hostAnchor !== undefined) {
    try {
      return await import(pathToFileURL(hostAnchor.resolve(specifier)).href)
    } catch {
      // Fall back to normal resolution below.
    }
  }
  return await import(specifier)
}

const { default: Schema } = await importRuntime('@deepseek-ai/schemastery')

const { isVolatile } = await importRuntime('@deepseek-ai/cosmokit')

export const name = 'next-prompt'
export const inject = ['llm', 'sessionController']

const DEFAULT_MAX_PREDICTION_TOKENS = 700
const DEFAULT_PREDICTION_TIMEOUT_MS = 20000
const MODEL_LIST_PROVIDER_TIMEOUT_MS = 6000
const MODEL_INFO_TIMEOUT_MS = 10000

/** Profile-owned controls for automatic prediction. */
export const Config = Schema.object({
  autoPredict: Schema.boolean()
    .default(true)
    .volatile()
    .description('Send recent visible conversation text to the selected model for an extra, potentially billable prediction request.'),
  autoPredictSessions: Schema.string()
    .default('mounted')
    .volatile()
    .description('Start predictions for mounted composers, the focused composer only (active-only), or on shortcut (manual).'),
  maxReplyLength: Schema.number()
    .min(40)
    .max(240)
    .step(1)
    .default(160)
    .volatile()
    .description('Maximum length of one predicted reply in characters. Longer text is shortened with an ellipsis.'),
  maxPredictionTokens: Schema.number()
    .min(200)
    .max(2000)
    .step(1)
    .default(DEFAULT_MAX_PREDICTION_TOKENS)
    .volatile()
    .description('Maximum completion tokens, including reasoning, for one automatic prediction call.'),
  predictionTimeoutMs: Schema.number()
    .min(2000)
    .max(120000)
    .step(1)
    .default(DEFAULT_PREDICTION_TIMEOUT_MS)
    .volatile()
    .description('Time budget in milliseconds for one automatic prediction call.'),
  predictProvider: Schema.string()
    .default('')
    .volatile()
    .description('Optional provider route for prediction. Leave both prediction model fields empty to follow the session\'s current model.'),
  predictModel: Schema.string()
    .default('')
    .volatile()
    .description('Optional model id for prediction. Requires predictProvider; empty follows the session\'s current model.'),
  predictReasoningEffort: Schema.string()
    .default('')
    .volatile()
    .description('Optional reasoning effort id for the fixed prediction model. Empty uses the model\'s lowest available effort.'),
})

/** Volatile Config fields may arrive as live `Volatile<T>` wrappers (`.get()`); plain fixtures use raw values. */
function configValue(value) {
  return isVolatile(value) ? value.get() : value
}

/**
 * A live settings view over the loader config. The getters read wrapped
 * volatile fields on every access, so a Settings page write takes effect for
 * the next prediction without restarting the plugin or DSH.
 * @param {any} [config]
 */
export function settingsOf(config = {}) {
  const read = key => configValue(config?.[key])
  return {
    get autoPredict() {
      const value = read('autoPredict')
      return value === undefined || value === true
    },
    get autoPredictSessions() {
      const policy = read('autoPredictSessions')
      if (policy === undefined || policy === 'mounted') return 'mounted'
      return policy === 'active-only' ? policy : 'manual'
    },
    get maxReplyLength() {
      return resolvePromptOptions({ maxReplyLength: read('maxReplyLength') }).maxReplyLength
    },
    get maxPredictionTokens() {
      const value = read('maxPredictionTokens')
      return Number.isFinite(value) ? Math.max(200, Math.min(2000, Math.trunc(value))) : DEFAULT_MAX_PREDICTION_TOKENS
    },
    get predictionTimeoutMs() {
      const value = read('predictionTimeoutMs')
      return Number.isFinite(value) ? Math.max(2000, Math.min(120000, Math.trunc(value))) : DEFAULT_PREDICTION_TIMEOUT_MS
    },
    get predictProvider() {
      const value = read('predictProvider')
      return typeof value === 'string' ? value.trim() : ''
    },
    get predictModel() {
      const value = read('predictModel')
      return typeof value === 'string' ? value.trim() : ''
    },
    get predictReasoningEffort() {
      const value = read('predictReasoningEffort')
      return typeof value === 'string' ? value.trim() : ''
    },
  }
}

/** @param {unknown} payload */
function modelRouteOf(payload) {
  if (payload === null || typeof payload !== 'object') return null
  const provider = payload.provider
  const model = payload.model
  if (typeof provider !== 'string' || typeof model !== 'string') return null
  const normalized = { provider: provider.trim(), model: model.trim() }
  return normalized.provider !== '' && normalized.model !== '' && normalized.provider.length <= 200 && normalized.model.length <= 300
    ? normalized
    : null
}

function withTimeout(promise, ms) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), ms)
    timer.unref?.()
  })
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer))
}

/** List the providers/models currently configured in DSH for the prediction model picker. */
async function listPredictionModels(llm, signal) {
  signal?.throwIfAborted?.()
  const rawProviders = await llm.listProviders()
  const providers = (Array.isArray(rawProviders) ? rawProviders : [])
    .filter(provider => provider !== null && typeof provider === 'object' && typeof provider.id === 'string' && provider.id !== '')
    .map(provider => ({
      id: provider.id,
      name: typeof provider.name === 'string' && provider.name !== '' ? provider.name : provider.id,
    }))
  const models = []
  const errors = []
  await Promise.all(providers.map(async provider => {
    try {
      signal?.throwIfAborted?.()
      const list = await withTimeout(llm.listModels(provider.id), MODEL_LIST_PROVIDER_TIMEOUT_MS)
      if (!Array.isArray(list)) return
      for (const model of list) {
        if (model === null || typeof model !== 'object' || typeof model.id !== 'string' || model.id === '') continue
        models.push({
          provider: provider.id,
          id: model.id,
          name: typeof model.name === 'string' && model.name !== '' ? model.name : model.id,
        })
      }
    } catch (error) {
      if (signal?.aborted) return
      errors.push({ provider: provider.id, message: error instanceof Error ? error.message : String(error) })
    }
  }))
  signal?.throwIfAborted?.()
  return { providers, models, errors }
}

/** Resolve the available reasoning efforts for one selected prediction model. */
async function predictionModelInfo(llm, route, signal) {
  const timeout = AbortSignal.timeout(MODEL_INFO_TIMEOUT_MS)
  const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  const info = await llm.resolveModelInfo(route.provider, route.model, combined)
  const efforts = []
  const rawEfforts = info !== null && typeof info === 'object' && info.reasoning !== null && typeof info.reasoning === 'object'
    ? info.reasoning.efforts
    : []
  for (const effort of Array.isArray(rawEfforts) ? rawEfforts : []) {
    if (effort === null || typeof effort !== 'object' || typeof effort.id !== 'string' || effort.id === '') continue
    efforts.push({
      id: effort.id,
      name: typeof effort.name === 'string' && effort.name !== '' ? effort.name : effort.id,
      ...(typeof effort.description === 'string' && effort.description !== '' ? { description: effort.description } : {}),
    })
  }
  return {
    provider: route.provider,
    model: route.model,
    name: typeof info?.name === 'string' && info.name !== '' ? info.name : route.model,
    efforts,
    defaultEffort: typeof info?.reasoning?.defaultEffort === 'string' ? info.reasoning.defaultEffort : null,
  }
}

/** @param {unknown} payload */
function sessionIdOf(payload) {
  if (payload === null || typeof payload !== 'object') return null
  const value = payload.sessionId
  if (typeof value !== 'string') return null
  const id = value.trim()
  return id.length > 0 && id.length <= 256 ? id : null
}

/**
 * Install the Host half. The predictor lives for the plugin fiber; the RPC
 * channel is owned by the optional connection scope so non-Web hosts still
 * load the plugin without exposing a route.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {Partial<Config>} [config]
 */
export function apply(ctx, config = {}) {
  const settings = settingsOf(config)
  const predictor = new AutoPredictor({
    llm: ctx.llm,
    controller: ctx.sessionController,
    settings,
    logger: ctx.logger,
  })
  ctx.effect(() => () => predictor.dispose(), 'next-prompt: dispose automatic predictions')

  ctx.inject(['connection'], (scope) => {
    scope.effect(() => {
      const dispose = scope.connection.rpc.handle(
        NEXT_PROMPT_CHANNEL,
        async (method, payload, signal, peer) => {
          if (peer.principal.kind !== 'owner') {
            return {
              ok: false,
              error: {
                code: 'next-prompt/forbidden',
                message: 'Next-step predictions require owner access.',
                details: {},
              },
            }
          }
          try {
            if (method === 'status') return { ok: true, value: predictor.lastOutcome }
            if (method === NEXT_PROMPT_RPC_MODELS) {
              return { ok: true, value: await listPredictionModels(ctx.llm, signal) }
            }
            if (method === NEXT_PROMPT_RPC_MODEL_INFO) {
              const route = modelRouteOf(payload)
              if (route === null) {
                return {
                  ok: false,
                  error: { code: 'next-prompt/bad-request', message: 'provider and model are required.', details: {} },
                }
              }
              return { ok: true, value: await predictionModelInfo(ctx.llm, route, signal) }
            }
            if (method !== NEXT_PROMPT_RPC_GET) {
              return {
                ok: false,
                error: {
                  code: 'next-prompt/forbidden',
                  message: 'Unsupported Next-step prediction method.',
                  details: {},
                },
              }
            }
            const sessionId = sessionIdOf(payload)
            if (sessionId === null) {
              return {
                ok: false,
                error: { code: 'next-prompt/bad-request', message: 'sessionId is required.', details: {} },
              }
            }
            const value = await predictor.get(sessionId, signal, payload)
            if (payload?.details !== true) return { ok: true, value }
            return {
              ok: true, value,
              cursor: predictor.entries.get(sessionId)?.cursor,
              policy: settings.autoPredict ? settings.autoPredictSessions : 'off',
            }
          } catch (error) {
            if (signal?.aborted) throw error
            return {
              ok: false,
              error: {
                code: 'next-prompt/failed',
                message: error instanceof Error ? error.message : 'Next-step prediction failed.',
                details: {},
              },
            }
          }
        },
      )
      return () => { void dispose() }
    }, 'next-prompt: prediction RPC')
  })
}

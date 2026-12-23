/** Host half of Next-step suggestions: one automatic predicted user reply and its authenticated RPC. */
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { AutoPredictor } from './src/auto-predictor.mjs'
import {
  NEXT_PROMPT_CHANNEL,
  NEXT_PROMPT_RPC_GET,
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

export const name = 'next-prompt'
export const inject = ['llm', 'sessionController']

const DEFAULT_MAX_PREDICTION_TOKENS = 700
const DEFAULT_PREDICTION_TIMEOUT_MS = 20000

/** Profile-owned controls for automatic prediction. */
export const Config = Schema.object({
  autoPredict: Schema.boolean()
    .default(true)
    .volatile()
    .description('Automatically predict the user\'s next likely reply after each completed turn in every session. Each prediction is an extra model call on the session\'s current model.'),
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
})

/** Volatile Config fields may arrive as live `Volatile<T>` wrappers (`.get()`); plain fixtures use raw values. */
function configValue(value) {
  return value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value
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
      return read('autoPredict') !== false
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
          if (peer.principal.kind !== 'owner' || method !== NEXT_PROMPT_RPC_GET) {
            return {
              ok: false,
              error: {
                code: 'next-prompt/forbidden',
                message: 'Next-step predictions require owner access.',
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
          try {
            const value = await predictor.get(sessionId, signal)
            return { ok: true, value }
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

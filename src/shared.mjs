/**
 * Pure prediction helpers shared by the Host predictor, the browser client and
 * tests. The plugin produces exactly one predicted reply for the composer.
 */

export const NEXT_PROMPT_CHANNEL = '/next-prompt-auto'
export const NEXT_PROMPT_RPC_GET = 'get'
export const NEXT_PROMPT_GHOST_ATTRIBUTE = 'data-dsh-next-prompt-ghost'
export const NEXT_PROMPT_DEFAULT_MAX_REPLY_LENGTH = 160

/**
 * Normalize configured bounds without throwing on bad Loader input.
 * @param {{ autoPredict?: boolean, maxReplyLength?: number }} [options]
 */
export function resolvePromptOptions(options = {}) {
  const maxReplyLength = Number.isFinite(options.maxReplyLength)
    ? Math.max(20, Math.min(400, Math.trunc(options.maxReplyLength)))
    : NEXT_PROMPT_DEFAULT_MAX_REPLY_LENGTH
  return {
    ...(options.autoPredict === undefined ? {} : { autoPredict: options.autoPredict !== false }),
    maxReplyLength,
  }
}

/**
 * One-line, trimmed, bounded suggestion text. Text that exceeds the limit is
 * shortened with an ellipsis instead of being silently mis-split.
 * @param {unknown} value
 * @param {number} maxLength
 */
export function normalizeReply(value, maxLength = NEXT_PROMPT_DEFAULT_MAX_REPLY_LENGTH) {
  if (typeof value !== 'string') return ''
  const limit = Math.max(1, Math.trunc(maxLength))
  const collapsed = value.replace(/\s+/gu, ' ').trim()
  if (collapsed === '') return ''
  if (collapsed.length <= limit) return collapsed
  const head = collapsed.slice(0, limit - 1).trimEnd()
  return head === '' ? collapsed.slice(0, limit) : `${head}…`
}

/**
 * Parse one automatic-prediction completion and return the single predicted
 * reply (or '' when unusable). The preferred shape is `{"reply":"..."}`; for
 * robustness a first entry from `{"replies":[...]}` or a bare array is accepted
 * too. Code fences, a short preamble or a leading think block are tolerated.
 * @param {unknown} text
 * @param {{ maxReplyLength?: number }} [options]
 * @returns {string}
 */
export function parsePredictionText(text, options = {}) {
  if (typeof text !== 'string') return ''
  let value = text.trim()
  const thinkEnd = value.lastIndexOf('</think>')
  if (thinkEnd >= 0) value = value.slice(thinkEnd + '</think>'.length).trim()
  value = value.replace(/^```(?:json)?\s*/iu, '').replace(/\s*```\s*$/u, '').trim()
  let parsed
  try {
    parsed = JSON.parse(value)
  } catch {
    const objectStart = value.indexOf('{')
    const objectEnd = value.lastIndexOf('}')
    const arrayStart = value.indexOf('[')
    const arrayEnd = value.lastIndexOf(']')
    try {
      if (objectStart >= 0 && objectEnd > objectStart) parsed = JSON.parse(value.slice(objectStart, objectEnd + 1))
      else if (arrayStart >= 0 && arrayEnd > arrayStart) parsed = JSON.parse(value.slice(arrayStart, arrayEnd + 1))
    } catch {
      return ''
    }
  }
  let candidate
  if (typeof parsed === 'string') candidate = parsed
  else if (Array.isArray(parsed)) candidate = parsed[0]
  else if (parsed !== null && typeof parsed === 'object') {
    if (typeof parsed.reply === 'string') candidate = parsed.reply
    else if (Array.isArray(parsed.replies)) candidate = parsed.replies[0]
    else if (typeof parsed.replies === 'string') candidate = parsed.replies
  }
  const { maxReplyLength } = resolvePromptOptions(options)
  return normalizeReply(candidate, maxReplyLength)
}

/**
 * Return the prefix-compatible prediction to preview, or null when the draft
 * has diverged or already equals the prediction.
 * @param {string | null | undefined} reply
 * @param {string} draft
 * @returns {{ reply: string, suffix: string } | null}
 */
export function matchCompletion(reply, draft) {
  if (typeof reply !== 'string' || reply.length === 0 || typeof draft !== 'string') return null
  if (draft === '') return { reply, suffix: reply }
  if (reply.length > draft.length && reply.toLowerCase().startsWith(draft.toLowerCase())) {
    return { reply, suffix: reply.slice(draft.length) }
  }
  return null
}

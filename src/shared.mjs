/**
 * Pure prediction helpers shared by the Host predictor, the browser client and
 * tests. The plugin produces exactly one predicted reply for the composer.
 */

export const NEXT_PROMPT_CHANNEL = '/next-prompt-auto'
export const NEXT_PROMPT_RPC_GET = 'get'
export const NEXT_PROMPT_RPC_MODELS = 'models'
export const NEXT_PROMPT_RPC_MODEL_INFO = 'model-info'
export const NEXT_PROMPT_GHOST_ATTRIBUTE = 'data-dsh-next-prompt-ghost'
export const NEXT_PROMPT_DEFAULT_MAX_REPLY_LENGTH = 160

/** Providers registered by the Our Free Model plugin (`our-free-model` and `our-free-model-region`). */
export function isOurFreeModelProvider(provider) {
  if (typeof provider !== 'string') return false
  const id = provider.trim().toLowerCase()
  return id === 'our-free-model' || id.startsWith('our-free-model-')
}

// Pure acknowledgements, thanks, greetings, praise and fillers. These make a
// prediction feel like an autocomplete for "ok"/"好的" instead of a useful
// next step. The list is matched after removing punctuation and whitespace,
// so combinations such as "好的，谢谢！" or "OK, thanks" are rejected too.
const BRIEF_ACKNOWLEDGEMENTS = [
  '好的好的', '好的呀', '好的呢', '好的', '好吧', '好呀', '好滴', '好哒', '好嘞', '好呢', '好',
  '行吧', '行呀', '行', '可以可以的', '可以的', '可以呀', '可以', '没问题', '没问题的',
  '对的', '对', '是的', '是', '没错', '嗯嗯', '嗯', '哦哦', '哦', '噢',
  '收到了', '收到', '明白了', '明白', '知道了', '知道', '了解了', '了解',
  '非常感谢你', '非常感谢', '感谢你', '感谢您', '多谢你', '多谢您', '谢谢你', '谢谢您', '谢谢', '谢了',
  '太感谢了', '感谢', '多谢', '辛苦你了', '辛苦啦', '辛苦了', '辛苦',
  '哈哈哈哈哈', '哈哈哈哈', '哈哈哈', '哈哈', '好主意', '太好了', '不错', '很棒', '厉害', '赞', '牛',
  '晚安', '早上好', '你好', '嗨',
  'thankyouverymuch', 'thanksalot', 'manythanks', 'mypleasure', 'noworries',
  'yourewelcome', 'goodmorning', 'goodnight', 'thankyou', 'thanks', 'thanku', 'thx', 'tysm', 'tyvm',
  'gotit', 'understood', 'noted', 'soundsgood', 'willdo', 'alright', 'allright', 'wonderful', 'awesome',
  'perfect', 'amazing', 'brilliant', 'excellent', 'lovely', 'okay', 'okie', 'okey', 'ok', 'kk', 'k',
  'sure', 'fine', 'great', 'cool', 'nice', 'good', 'yes', 'yep', 'yeah', 'yup', 'no', 'nope', 'nah',
  'lol', 'lmao', 'rofl', 'hello', 'hi', 'hey',
]
const BRIEF_ACKNOWLEDGEMENT_PATTERN = new RegExp(
  `^(?:${[...BRIEF_ACKNOWLEDGEMENTS].sort((a, b) => b.length - a.length).join('|')}){1,4}$`,
  'u',
)

/**
 * Whether a reply contains only a short acknowledgement, courtesy phrase,
 * greeting, praise or filler (optionally repeated and punctuated). Actionable
 * short replies such as "先跑测试" or "用方案二" are not matched.
 * @param {unknown} reply
 * @returns {boolean}
 */
export function isBriefAcknowledgement(reply) {
  if (typeof reply !== 'string') return false
  const compact = reply.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, '')
  if (compact === '') return reply.trim().length > 0
  if (compact.length > 60) return false
  return BRIEF_ACKNOWLEDGEMENT_PATTERN.test(compact)
}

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
  const normalized = normalizeReply(candidate, maxReplyLength)
  return isBriefAcknowledgement(normalized) ? '' : normalized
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

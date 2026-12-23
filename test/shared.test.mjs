import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isBriefAcknowledgement,
  isOurFreeModelProvider,
  matchCompletion,
  normalizeReply,
  parsePredictionText,
  resolvePromptOptions,
} from '../src/shared.mjs'

const options = resolvePromptOptions({ maxReplyLength: 160 })

test('isOurFreeModelProvider identifies both Our Free Model routes only', () => {
  assert.equal(isOurFreeModelProvider('our-free-model'), true)
  assert.equal(isOurFreeModelProvider('our-free-model-region'), true)
  assert.equal(isOurFreeModelProvider(' OUR-FREE-MODEL '), true)
  assert.equal(isOurFreeModelProvider('deepseek'), false)
  assert.equal(isOurFreeModelProvider('my-our-free-model'), false)
  assert.equal(isOurFreeModelProvider('our-free-modelish'), false)
  assert.equal(isOurFreeModelProvider(null), false)
})

test('normalizeReply produces one bounded line', () => {
  assert.equal(normalizeReply('  下一步\n是否要\t继续？  ', 160), '下一步 是否要 继续？')
  assert.equal(normalizeReply(42, 160), '')
  const truncated = normalizeReply('a'.repeat(50), 20)
  assert.equal(truncated.length, 20)
  assert.ok(truncated.endsWith('…'))
})

test('resolvePromptOptions clamps maxReplyLength and ignores non-numeric bounds', () => {
  assert.deepEqual(resolvePromptOptions({ maxReplyLength: 999 }), { maxReplyLength: 400 })
  assert.deepEqual(resolvePromptOptions({ autoPredict: false, maxReplyLength: 1 }), {
    autoPredict: false,
    maxReplyLength: 20,
  })
  assert.deepEqual(resolvePromptOptions({ maxReplyLength: 'x' }), { maxReplyLength: 160 })
  assert.equal('maxSuggestions' in resolvePromptOptions({ maxSuggestions: 3 }), false)
})

test('parsePredictionText returns one reply from plain JSON, fences, preambles, arrays and think tags', () => {
  assert.equal(parsePredictionText('{"reply":"下一步继续？"}', options), '下一步继续？')
  assert.equal(parsePredictionText('{"replies":["下一步继续？","先跑测试？"]}', options), '下一步继续？')
  assert.equal(parsePredictionText('```json\n{"reply":"下一步继续？"}\n```', options), '下一步继续？')
  assert.equal(parsePredictionText('Sure, here is the result:\n{"reply":"继续吗？"}\nThanks', options), '继续吗？')
  assert.equal(parsePredictionText('["继续吗？","先停一下"]', options), '继续吗？')
  assert.equal(parsePredictionText('<think>reasoning</think>{"reply":"下一步？"}', options), '下一步？')
  assert.equal(parsePredictionText('I cannot predict.', options), '')
  assert.equal(parsePredictionText('{"reply":""}', options), '')
  assert.equal(parsePredictionText('{"replies":[]}', options), '')
  assert.equal(parsePredictionText('{"other":["x"]}', options), '')
  assert.equal(parsePredictionText(null, options), '')
})

test('parsePredictionText sanitizes the reply with the same rules as before', () => {
  assert.equal(parsePredictionText('{"reply":"  继续\\n吗？ "}', options), '继续 吗？')
  assert.equal(parsePredictionText(JSON.stringify({ reply: 'a'.repeat(50) }), { maxReplyLength: 20 }).length, 20)
  assert.equal(parsePredictionText('{"reply":42}', options), '')
})

test('brief acknowledgement, thanks, greeting and praise replies are discarded', () => {
  for (const reply of [
    'ok', 'OK!', 'Okay.', 'sure', 'thanks', 'Thank you very much!', 'Got it, thanks!', 'sounds good',
    '好的', '好。', '好的，谢谢！', '嗯嗯', '收到。', '辛苦了', '感谢你', 'No', '👍',
  ]) {
    assert.equal(parsePredictionText(JSON.stringify({ reply }), options), '', reply)
  }
  for (const reply of [
    '好的，先补测试。', '先跑测试。', '用方案二。', '继续', '可以，继续。',
    'OK，那先改 README。', 'Thanks, please update the docs.',
  ]) {
    assert.equal(parsePredictionText(JSON.stringify({ reply }), options), reply, reply)
  }
  assert.equal(isBriefAcknowledgement('好的，谢谢！'), true)
  assert.equal(isBriefAcknowledgement('...'), true)
  assert.equal(isBriefAcknowledgement(''), false)
  assert.equal(isBriefAcknowledgement('好的，先看日志。'), false)
})

test('matchCompletion matches a prefix of the single prediction and refuses unrelated or complete drafts', () => {
  const reply = '下一步是否要修复这些问题？'
  assert.deepEqual(matchCompletion(reply, ''), { reply, suffix: reply })
  assert.deepEqual(matchCompletion(reply, '下一步'), { reply, suffix: '是否要修复这些问题？' })
  assert.equal(matchCompletion(reply, reply), null)
  assert.equal(matchCompletion(reply, '先做别的'), null)
  assert.equal(matchCompletion('', ''), null)
  assert.equal(matchCompletion(null, '下一步'), null)
  assert.deepEqual(matchCompletion('Should I continue?', 'should i'), {
    reply: 'Should I continue?',
    suffix: ' continue?',
  })
})

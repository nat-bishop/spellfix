// Checks of the mod's own logic that no eval covers: where a fix lands in the
// draft (only the appearance of its word it was found at), the cost ledger,
// and how the TypeSafe key command is split into arguments.
//   node eval/check-mod.mjs
import assert from 'node:assert/strict'
import { locate, markOrCapitalOnly, place, withEdits } from '../mod/hooks/core.mjs'
import { addTotals, byDay, checkTotals, dollars, summary } from '../mod/hooks/ledger.mjs'
import { capitals, decide, guessEnd, request, suspects } from '../mod/hooks/cascade.mjs'
import { checkDraft, commandArgv } from '../mod/hooks/pipeline.mjs'

// The key command runs without a shell: a quoted path or item name stays one argument.
assert.deepEqual(commandArgv('op read op://Private/TypeSafe/credential'), ['op', 'read', 'op://Private/TypeSafe/credential'])
assert.deepEqual(commandArgv(`"C:\\Program Files\\Bitwarden\\bw.exe" get password 'TypeSafe key'`), ['C:\\Program Files\\Bitwarden\\bw.exe', 'get', 'password', 'TypeSafe key'])

// A real-word fix changes only the appearance it was found at, even as typing goes on.
{
  const text = 'I want to go to the shop to big'
  const at = text.lastIndexOf('to')
  const [fix] = locate(text, [{ start: at, end: at + 2, right: 'too' }])
  assert.deepEqual(fix, { wrong: 'to', right: 'too', nth: 2 })
  assert.equal(withEdits(text, place(text, [fix])), 'I want to go to the shop too big')
  const more = `${text} to fit`
  assert.equal(withEdits(more, place(more, [fix])), 'I want to go to the shop too big to fit')
}
// A fix whose appearance is gone from the draft lands nowhere.
assert.deepEqual(place('I want to go', [{ wrong: 'to', right: 'too', nth: 3 }]), [])
// Without `nth`, every appearance outside protected text; none on a word to leave alone.
assert.equal(withEdits('`teh` and teh', place('`teh` and teh', [{ wrong: 'teh', right: 'the' }])), '`teh` and the')
assert.deepEqual(place('teh end', [{ wrong: 'teh', right: 'the' }], ['teh']), [])
// The first fix of a word wins (Enter's capital over the fix shown while typing).
assert.equal(withEdits('teh end', place('teh end', [{ wrong: 'teh', right: 'The', nth: 0 }, { wrong: 'teh', right: 'the', nth: 0 }])), 'The end')
// A word inside a longer one is not its appearance.
assert.deepEqual(locate('its itself', [{ start: 0, end: 3, right: "it's" }]), [{ wrong: 'its', right: "it's", nth: 0 }])
assert.equal(markOrCapitalOnly({ wrong: 'hello', right: 'Hello,' }), true)
assert.equal(markOrCapitalOnly({ wrong: 'teh', right: 'the' }), false)

// The ledger: a check's calls counted, priced, and added up by day.
{
  const calls = [
    { step: 'jev', usage: { input_tokens: 1000 }, requests: 1, asked: 6, reused: 4 },
    { step: 'haiku', usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 } },
  ]
  const t = checkTotals('word', calls)
  assert.deepEqual(t.checks, { word: 1, pause: 0, enter: 0 })
  assert.deepEqual(t.jev, { requests: 1, asked: 6, reused: 4, tokens: 1000 })
  assert.equal(t.haiku.cacheRead, 900)
  const d = dollars(t)
  assert.ok(Math.abs(d.jev - 1000 * 0.042e-6) < 1e-12)
  assert.ok(Math.abs(d.haiku - (100 * 0.1e-6 + 20 * 0.5e-6 + 900 * 0.01e-6)) < 1e-12)
  const unused = checkTotals(null, [calls[1]], { unused: true })
  assert.equal(unused.haiku.unused, 1)
  assert.equal(addTotals(t, unused).haiku.calls, 2)
  const days = byDay([
    { day: '2026-12-05', session: 'a', totals: t },
    { day: '2026-12-05', session: 'b', totals: t },
    { day: '2026-12-04', session: 'a', totals: unused },
    { nonsense: true },
  ])
  assert.equal(days.get('2026-12-05').checks.word, 2)
  const s = summary(days, '2026-12-05')
  assert.match(s, /^today\s+2 checks/m)
  assert.match(s, /^last 7 days\s+2 checks .*Haiku .*\(3 calls/m)
  assert.match(s, /^2026-12-04 /m)
}

// Shorthand is written out on Jev's yes alone (one expansion: no pick asked); a
// lone "i" is capitalised mid-typing, but never the word still being typed.
{
  const sp = { correct: () => true, suggest: () => [] }
  const text = 'idk why, can u check ur config pls'
  const sus = suspects(text, sp)
  assert.deepEqual(sus.map(s => [s.word, s.why, s.cands.length]), [['idk', 'shorthand', 1], ['u', 'shorthand', 1], ['ur', 'shorthand', 2], ['pls', 'shorthand', 1]])
  const body = request(text, sus, { model: 'm', typing: true })
  assert.deepEqual(Object.keys(body.questions), ['m0', 'm1', 'm2', 'c2', 'm3'])
  assert.deepEqual(Object.keys(body.questions.c2.criteria), ['your', "you're"])
  // "u" here is judged not shorthand (a variable, say): it stays.
  const answers = { m0: { noul: 0.98 }, m1: { noul: 0.05 }, m2: { noul: 0.97 }, c2: { choice: 'your', confidence: 0.9 }, m3: { noul: 0.99 } }
  const fixes = decide(text, sus, answers, undefined, { typing: true })
  assert.deepEqual(fixes.map(f => `${f.wrong}>${f.right}`), ["idk>I don't know", 'ur>your', 'pls>please'])
  const io = { speller: () => sp, typesafe: async () => ({ answers: {} }), complete: async () => { throw new Error('unused') }, now: () => 0 }
  const typing = await checkDraft('hello there, i think i', io, { typing: true, config: { haikuAlongside: false } })
  assert.equal(typing.fixed, 'hello there, I think i')
  const sent = await checkDraft('hello there, i think so.', io, { typing: false, config: { haikuAlongside: false } })
  assert.equal(sent.fixed, 'Hello there, I think so.')
}

// When Haiku settles a draft that is still being typed, an end mark on its
// last word is dropped (the sentence may go on); on Enter it stands.
{
  const sp = { correct: w => w !== 'qqzz', suggest: () => [] }
  const text = 'the qqzz build surprises me, as'
  const io = {
    speller: () => sp,
    // Jev: sure "qqzz" is wrong, with nothing to offer: the draft goes to Haiku.
    typesafe: async body => ({ answers: Object.fromEntries(Object.keys(body.questions).map(k => [k, k.startsWith('m') ? { noul: body.questions[k].instructions.includes('"qqzz"') ? 0.99 : 0.01 } : { choice: 'keep', confidence: 0.9 }])) }),
    complete: async () => ({ isAnswered: true, text: JSON.stringify({ fixes: [{ n: 2, count: 1, right: 'quiz' }, { n: 6, count: 1, right: 'as.' }] }), ms: 1 }),
    now: () => 0,
  }
  const typing = await checkDraft(text, io, { typing: true })
  assert.equal(typing.by, 'haiku')
  assert.equal(typing.fixed, 'the quiz build surprises me, as')
  const sent = await checkDraft(text, io, { typing: false })
  assert.equal(sent.fixed, 'The quiz build surprises me, as.')
}
// Enter on a draft unchanged since a pause is answered by the pause check's
// Haiku reply (the same request), even one still running: one call, not two,
// and Enter's own rules (the end mark) still apply to it.
{
  let calls = 0
  let release
  const gate = new Promise(r => (release = r))
  const io = {
    complete: async () => {
      calls++
      await gate
      return { isAnswered: true, text: JSON.stringify({ fixes: [{ n: 1, count: 1, right: 'the' }, { n: 4, count: 1, right: 'as.' }] }), ms: 1 }
    },
    now: () => 0,
  }
  const haikuReplies = new Map()
  const text = 'teh build surprises as'
  const pause = checkDraft(text, io, { typing: true, haikuReplies, config: { cascade: false } })
  const enter = checkDraft(text, io, { typing: false, haikuReplies, config: { cascade: false } })
  release()
  assert.equal((await pause).fixed, 'the build surprises as')
  assert.equal((await enter).fixed, 'the build surprises as.')
  assert.equal(calls, 1)
}
// The end mark code puts on a finished message: an instruction is not made a
// question ("Don't touch the config file?"), nor a statement whose subject was
// dropped ("can't reproduce it locally?"); "do"/"have" before an article get none.
for (const [text, mark] of [
  ['can you check the build', '?'], ['is the build broken again', '?'], ['any idea why this fails', '?'], ['when does the cron job run', '?'],
  ["Don't touch the config file", '.'], ['Do NOT commit the env file', '.'], ["can't reproduce it locally", '.'], ['was working yesterday though', '.'],
  ['when I run the tests they hang', '.'], ['could be a race condition', '.'], ['do the migration first', null], ['have a look at the logs', null],
]) assert.equal(guessEnd(text), mark, text)
// A lone "i" is capitalised by code, but a fix to another word ("i" meant "if") stands as it is.
{
  const sp = { correct: () => true, suggest: () => [] }
  const text = "tell me i the build fails and i'm out"
  const at = text.indexOf(' i ') + 1
  const caps = capitals(text, sp, [{ start: at, end: at + 1, right: 'if' }])
  assert.ok(!caps.some(c => c.start === at), 'a fix of "i" to "if" is not capitalised')
  assert.ok(caps.some(c => c.right === "I'm"), 'a lone "i\'m" still is')
}
// Without Jev, a draft's sentences checked at a pause keep their answers: Enter
// after more typing asks only about the new sentence, with the one before it
// for context, and the earlier fix still stands.
{
  const prompts = []
  const io = {
    complete: async r => {
      prompts.push(r.prompt)
      const fixes = r.prompt.includes('<message>\nteh') ? [{ n: 1, count: 1, right: 'the' }] : null
      return { isAnswered: true, text: JSON.stringify({ fixes }), ms: 1 }
    },
    now: () => 0,
  }
  const cache = new Map()
  await checkDraft('teh tests fail. Then run', io, { typing: true, cache, config: { cascade: false } })
  const enter = await checkDraft('teh tests fail. Then run the build.', io, { typing: false, cache, config: { cascade: false } })
  assert.equal(prompts.length, 2)
  assert.ok(prompts[1].includes('<message>\nThen run the build.\n</message>') && prompts[1].includes('<before>\nteh tests fail. '), 'Enter asks about the new sentence alone')
  assert.equal(enter.fixed, 'the tests fail. Then run the build.')
}
console.log('mod checks pass')

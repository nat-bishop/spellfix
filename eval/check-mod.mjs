// Checks of the mod's own logic that no eval covers: where a fix lands in the
// draft (only the appearance of its word it was found at), the cost ledger, the
// marks and capitals code adds, and what a draft's later checks reuse.
//   node eval/check-mod.mjs
import assert from 'node:assert/strict'
import { locate, markOrCapitalOnly, place, withEdits } from '../mod/hooks/core.mjs'
import { addTotals, byDay, checkTotals, dollars, summary } from '../mod/hooks/ledger.mjs'
import { capitals, guessEnd } from '../mod/hooks/marks.mjs'
import { checkDraft } from '../mod/hooks/pipeline.mjs'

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

// The ledger: a check's calls counted, priced, and added up by day, with the
// counts of versions before 0.6.0 (which had more kinds) left out.
{
  const calls = [{ usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 } }, {}]
  const t = checkTotals('pause', calls)
  assert.deepEqual(t.checks, { pause: 1, enter: 0 })
  assert.deepEqual(t.haiku, { calls: 1, input: 100, cacheWrite: 0, cacheRead: 900, output: 20 })
  assert.ok(Math.abs(dollars(t) - (100 * 0.1e-6 + 20 * 0.5e-6 + 900 * 0.01e-6)) < 1e-12)
  const old = { checks: { word: 5, pause: 1, enter: 0 }, jev: { requests: 3, tokens: 900 }, haiku: { calls: 1, unused: 1, input: 10 } }
  assert.deepEqual(addTotals(undefined, old), { checks: { pause: 1, enter: 0 }, haiku: { calls: 1, input: 10, cacheWrite: 0, cacheRead: 0, output: 0 } })
  const days = byDay([
    { day: '2026-12-05', session: 'a', totals: t },
    { day: '2026-12-05', session: 'b', totals: t },
    { day: '2026-12-04', session: 'a', totals: checkTotals('enter', calls) },
    { nonsense: true },
  ])
  assert.equal(days.get('2026-12-05').checks.pause, 2)
  const s = summary(days, '2026-12-05')
  assert.match(s, /^today\s+2 checks/m)
  assert.match(s, /^last 7 days\s+3 checks .*\(3 calls/m)
  assert.match(s, /^2026-12-04 /m)
  assert.match(s, /2 pause checks, 1 on Enter/)
}

// A lone "i" is capitalised mid-typing, but never the word still being typed;
// a sentence start only once the message is finished.
{
  const io = { speller: () => ({ correct: () => true, suggest: () => [] }), complete: async () => ({ isAnswered: true, text: '{"fixes":null}', ms: 1 }), now: () => 0 }
  assert.equal((await checkDraft('hello there, i think i', io, { typing: true })).fixed, 'hello there, I think i')
  assert.equal((await checkDraft('hello there, i think so.', io, { typing: false })).fixed, 'Hello there, I think so.')
}

// In a draft still being typed, an end mark on its last word is dropped (the
// sentence may go on); on Enter it stands.
{
  const io = {
    speller: () => ({ correct: w => w !== 'qqzz', suggest: () => [] }),
    complete: async () => ({ isAnswered: true, text: JSON.stringify({ fixes: [{ n: 2, count: 1, right: 'quiz' }, { n: 6, count: 1, right: 'as.' }] }), ms: 1 }),
    now: () => 0,
  }
  const text = 'the qqzz build surprises me, as'
  assert.equal((await checkDraft(text, io, { typing: true })).fixed, 'the quiz build surprises me, as')
  assert.equal((await checkDraft(text, io, { typing: false })).fixed, 'The quiz build surprises me, as.')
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
  const pause = checkDraft(text, io, { typing: true, haikuReplies })
  const enter = checkDraft(text, io, { typing: false, haikuReplies })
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
// A draft's sentences checked at a pause keep their answers: Enter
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
  await checkDraft('teh tests fail. Then run', io, { typing: true, cache })
  const enter = await checkDraft('teh tests fail. Then run the build.', io, { typing: false, cache })
  assert.equal(prompts.length, 2)
  assert.ok(prompts[1].includes('<message>\nThen run the build.\n</message>') && prompts[1].includes('<before>\nteh tests fail. '), 'Enter asks about the new sentence alone')
  assert.equal(enter.fixed, 'the tests fail. Then run the build.')
}
console.log('mod checks pass')

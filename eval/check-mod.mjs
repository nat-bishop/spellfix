// Checks of the mod's own logic that no eval covers: where a fix lands in the
// draft (only the appearance of its word it was found at), the cost ledger, the
// marks and capitals code adds, and what a draft's later checks reuse.
//   node eval/check-mod.mjs
import assert from 'node:assert/strict'
import { locate, markOrCapitalOnly, place, withEdits } from '../mod/hooks/core.mjs'
import { addTotals, byDay, checkTotals, dollars, summary } from '../mod/hooks/ledger.mjs'
import { capitals, guessEnd } from '../mod/hooks/marks.mjs'
import { draftChecks } from '../mod/hooks/draft.mjs'
import { CONFIG, checkDraft, checkMessage } from '../mod/hooks/pipeline.mjs'
import { typedDraft } from '../mod/hooks/typed.mjs'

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
// Text wrapped at a fixed width keeps its line starts; a new paragraph is a new sentence.
{
  const sp = { correct: () => true, suggest: () => [] }
  const text = 'Use the commands\nbelow: ask first.\nthen finish\n\nthanks'
  assert.deepEqual(capitals(text, sp).map(x => x.right), ['Then', 'Thanks'])
  const caps = t => capitals(t, sp).map(x => x.right)
  assert.deepEqual(caps('Edit it. tools.json is next. see lib/x... in time'), ['See'], 'a file name, and "..."')
  assert.deepEqual(caps('Read a[i].b, i++, (i + 1), x=i and i = 0 here'), [], 'an index in code')
  assert.deepEqual(caps('Well (i think), i, too, say "i" if i\'ve time. i do'), ['I', 'I', 'I', 'I', "I've"], 'a sentence start first, then the lone ones')
  assert.deepEqual(caps('Say what i think, so i\'m sure'), ['I', "I'm"])
  const block = '\n\n```\nrun it\n```\n\n'
  assert.deepEqual(caps('Reproduce it with' + block + 'and compare'), [], 'a sentence going on after a code block')
  assert.deepEqual(caps('It fails:' + block + 'what is wrong'), ['What'])
  assert.deepEqual(caps(block.trimStart() + 'what is wrong'), ['What'])
}
// Which characters were typed, from the edits Claude Code reports.
{
  /** A box: `put` is one edit (over the last `cut` characters), `type` one per key. */
  const box = () => {
    const d = typedDraft()
    let text = ''
    const put = (inputText, cut = 0, at = text.length) => {
      const before = text
      text = before.slice(0, at - cut) + inputText + before.slice(at)
      d.edit({ text: before, start: at - cut, end: at, inputText }, text)
    }
    return { put, type: s => [...s].forEach(k => put(k)), set: t => ((text = t), d.change(t)), mask: (t = text) => d.maskOf(t) }
  }
  const all = s => 't'.repeat(s.length)
  const none = s => '.'.repeat(s.length)
  let b = box()
  b.type('two typed ver'), b.put('y v'), b.type('ery quickly')
  assert.equal(b.mask(), all('two typed very very quickly'), 'keys folded into one edit while busy are typed')
  b = box()
  b.put('three pasted teh short')
  assert.equal(b.mask(), none('three pasted teh short'))
  b = box()
  for (const s of ['five wr', 'itten b', 'y a pro', 'gram']) b.put(s)
  assert.equal(b.mask(), none('five written by a program'), 'text a program writes in small pieces')
  b = box()
  b.type('cut and put back'), b.put('', 16), b.put('cut and put back')
  assert.equal(b.mask(), all('cut and put back'), 'a cut put back is still typed')
  b = box()
  b.put('a pasted line here'), b.put('', 18), b.put('a pasted line here')
  assert.equal(b.mask(), none('a pasted line here'), 'and a cut paste is still a paste')
  b = box()
  b.type('fix teh bug'), b.set(''), b.type('next')
  assert.equal(b.mask('fix teh bug'), all('fix teh bug'), 'the prompt sent, after the box is emptied')
  b.set(''), b.set('fix teh bug')
  assert.equal(b.mask(), all('fix teh bug'), 'and when it is recalled')
  b.set('an older prompt from the history')
  assert.equal(b.mask(), none('an older prompt from the history'))
  b = box()
  b.type('open src/ma'), b.set('open src/main.ts '), b.type('now')
  assert.equal(b.mask(), all('open src/ma') + none('in.ts ') + all('now'), 'a completion is not typed')
  b = box()
  b.type('  see teh '), b.put('[Pasted text #1 +9 lines]'), b.type(' ok  '), b.set('')
  assert.equal(b.mask('see teh PASTE ok'), all('see teh') + none(' PASTE ') + all('ok'), 'a long paste written out, ends trimmed')
  assert.equal(b.mask('see teh other message'), none('see teh other message'), 'another text is not this draft')
}
// What is not typed is never asked about when a sentence is wholly it, and never changed when it is part of one.
{
  const prompts = []
  const io = {
    speller: () => ({ correct: () => true, suggest: () => [] }),
    complete: async r => {
      prompts.push(r.prompt)
      return { isAnswered: true, text: JSON.stringify({ fixes: [...r.prompt.matchAll(/^(\d+) teh$/gm)].map(m => ({ n: +m[1], count: 1, right: 'the' })) }), ms: 1 }
    },
    now: () => 0,
  }
  const text = 'fix teh bug.\nteh log says no.\nsee teh end'
  const keep = [[text.indexOf('teh log'), text.indexOf('see')]]
  assert.equal((await checkDraft(text, io, { keep })).fixed, 'Fix the bug.\nteh log says no.\nSee the end.')
  assert.ok(prompts.every(p => !/<message>[^]*teh log[^]*<\/message>/.test(p)), 'the kept line is not asked about')
  prompts.length = 0
  assert.equal((await checkDraft(text, io, { keep: [[0, text.length]] })).fixed, text)
  assert.equal(prompts.length, 0)
  // Empty lines do not cut a message into more pieces, and are not asked about alone.
  prompts.length = 0
  await checkDraft('one thing here\n\nanother thing there\n\nand a third', io)
  assert.equal(prompts.length, 1)
  prompts.length = 0
  await checkDraft('fix teh bug\n\n<pasted_content id="1">\nteh log\n</pasted_content id="1">\n\n', io)
  assert.equal(prompts.length, 1)
  // A long block of code, cut into pieces, is still code in each of them.
  const code = '```\n' + 'teh line of output here\n'.repeat(30) + '```\nfix teh bug'
  assert.equal((await checkDraft(code, io)).fixed, code.replace(/fix teh bug$/, 'fix the bug.'))
  // Fenced code and quoted lines are never changed, so not asked about.
  prompts.length = 0
  const quoted = 'see teh log\n> teh quoted line\n```\nteh code\n```\nthen teh end'
  assert.equal((await checkDraft(quoted, io)).fixed, 'See the log\n> teh quoted line\n```\nteh code\n```\nthen the end.')
  assert.ok(prompts.every(p => !/^\d+ (quoted|code)$/m.test(p)), 'code and quoted lines are not asked about')
  assert.ok(prompts.length > 0)
}
// A chat's message is fixed when a person wrote it, and left as it came when
// software did, or when that cannot be told.
{
  const chat = writer => checkMessage('fix teh bug', {
    complete: async r => ({ isAnswered: writer !== null || !/who wrote/.test(r.system[0].text), ms: 1, text: /who wrote/.test(r.system[0].text) ? writer : '{"fixes":[{"n":2,"count":1,"right":"the"}]}' }),
    now: () => 0,
  })
  assert.equal((await chat('{"writer":"person"}')).fixed, 'fix the bug.')
  for (const writer of ['{"writer":"software"}', 'no idea', null]) assert.equal((await chat(writer)).fixed, 'fix teh bug')
  assert.equal((await chat('{"writer":"software"}')).calls.length, 2, 'both calls are counted')
}
// What the row shows across a draft's checks, and what Enter sends (draft.mjs).
{
  const d = await import('../mod/hooks/draft.mjs')
  const early = [{ wrong: 'its', right: "it's" }, { wrong: 'teh', right: 'the' }]
  const text = 'its fine, teh build passed'
  // A fix on what was not typed is never shown, nor one turned down.
  assert.deepEqual(d.stillStanding(text, early, { keep: [[0, 4]] }).map(f => f.wrong), ['teh'])
  assert.deepEqual(d.stillStanding(text, early, { ignored: f => f.wrong === 'teh' }).map(f => f.wrong), ['its'])
  assert.equal(d.fixedWith(text, early), "it's fine, the build passed")
}

// A pause's check and Enter's ask about the same pieces: Enter on a draft
// unchanged since a pause asks nothing; after more typing, only the last piece.
{
  const asked = []
  const io = { complete: async r => { asked.push(r.prompt); return { isAnswered: true, ms: 1, text: '{"fixes":null}' } }, now: () => 0 }
  const para = n => `Paragraph ${n} says what the service does when the queue backs up and how the retry budget is spent across workers.\n\n`
  const draft = [1, 2, 3, 4, 5, 6].map(para).join('')
  const haikuReplies = new Map()
  await checkDraft(draft + 'And the last one is still being', io, { typing: true, haikuReplies })
  const first = asked.length
  assert.ok(first > 1, 'a long draft goes in pieces')
  await checkDraft(draft + 'And the last one is still being', io, { haikuReplies })
  assert.equal(asked.length, first, 'Enter on the draft as paused asks nothing')
  await checkDraft(draft + 'And the last one is still being typed now.', io, { haikuReplies })
  assert.equal(asked.length, first + 1, 'more typing asks about the last piece alone')
}

// A long draft (over pieceUpTo): a pause asks about its end in small pieces, and
// asks again only once enough more was typed; Enter asks about the end whole.
{
  const asked = []
  const io = { complete: async r => { asked.push(r.prompt); return { isAnswered: true, ms: 1, text: '{"fixes":null}' } }, now: () => 0 }
  const check = (text, o) => checkDraft(text, io, o)
  const para = n => `Paragraph ${n} says what the service does when the queue backs up and how the retry budget is spent across all the workers.\n\n`
  const draft = Array.from({ length: 20 }, (_, i) => para(i + 1)).join('')
  assert.ok(draft.length > CONFIG.pieceUpTo)
  const checks = draftChecks()
  const longest = () => Math.max(...asked.map(p => /<message>\n([^]*)\n<\/message>/.exec(p)[1].length))
  assert.equal((await checks.pause(check, draft, [])).skipped, false)
  assert.ok(longest() < 1000, 'a pause asks about the end in small pieces')
  const n = asked.length
  assert.equal((await checks.pause(check, draft + 'And one more thing. ', [])).skipped, true, 'a pause soon after asks nothing')
  assert.equal(asked.length, n)
  const more = draft + 'And one more thing. '.repeat(Math.ceil(CONFIG.pauseGrowth / 20))
  assert.equal((await checks.pause(check, more, [])).skipped, false, 'a pause once enough more was typed asks')
  asked.length = 0
  await checks.enter(check, more, [])
  assert.ok(longest() > CONFIG.tailChars * 1.3, 'Enter asks about the end whole, as core cuts it')
}

// A long draft while typing: when the growing last piece is cut in two, its
// first half, all of it in the piece asked at the last pause, is not asked
// again; it keeps that reply's fixes, at the right words. Enter asks its own.
{
  const asked = []
  const io = {
    complete: async r => {
      asked.push(r.prompt)
      const words = [...r.prompt.matchAll(/^(\d+) (\S+)$/gm)]
      return { isAnswered: true, ms: 1, text: JSON.stringify({ fixes: words.filter(m => m[2] === 'teh').map(m => ({ n: +m[1], count: 1, right: 'the' })) }) }
    },
    now: () => 0,
  }
  const haikuReplies = new Map()
  const para = n => `Paragraph ${n} says what the service does when the queue backs up and how the retry budget is spent across all the workers.\n\n`
  const draft = Array.from({ length: 20 }, (_, i) => para(i + 1)).join('')
  // The growing last piece (7 sentences with a typo), asked whole at a pause,
  // then cut in two by more typing: its first 6 sentences, and the 7th with
  // what was typed after.
  const first = draft + 'Then teh queue drains. It drains slowly. '.repeat(7)
  const r1 = await checkDraft(first, io, { typing: true, haikuReplies })
  const n = asked.length
  const second = first + 'And the workers wait on it. '.repeat(2)
  const r2 = await checkDraft(second, io, { typing: true, haikuReplies })
  const asks = asked.slice(n)
  assert.equal(asks.length, 1, 'the first half of the cut piece is not asked again')
  assert.equal(asks[0].match(/^\d+ teh$/gm).length, 1, 'the second half is')
  const fixedIn = r => r.edits.filter(e => e.right === 'the').map(e => e.start)
  assert.deepEqual(fixedIn(r2), fixedIn(r1), 'its fixes stay at the same words')
  assert.equal(fixedIn(r1).length, 7)
  // Enter asks about its own pieces, and finds the same.
  const sent = await checkDraft(second, io, { haikuReplies })
  assert.deepEqual(fixedIn(sent), fixedIn(r1))
}

console.log('mod checks pass')

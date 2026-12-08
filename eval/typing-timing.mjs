// How soon a typo's fix shows while typing, under two ways of checking: after
// a pause (the mod today: a check 0.7 s after typing stops) and at every
// finished word (Jev at once at each space or mark after a word, Haiku not
// alongside; the pause check stays). Each typing sequence's final text is
// typed at a steady speed, pausing where the recorded drafts paused; every
// check is a real pipeline call through the eval's transport and TypeSafe, and
// its real duration sets when its result shows. A required fix counts as shown
// once a check whose result holds it has finished.
// REUSE=1: Jev's answers are kept across the checks of each draft (pipeline jevAnswers).
//   TYPESAFE_API_KEY=... (or SPELLFIX_TYPESAFE_ENV=<env file>) [REUSE=1] node eval/typing-timing.mjs [ms per char, default 150]
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { modelServer } from './model-server.mjs'
import { typesafeCall, typesafeKey } from './typesafe.mjs'
import { checkDraft } from '../mod/hooks/pipeline.mjs'
import { speller } from '../mod/hooks/speller.mjs'

const CHAR_MS = Number(process.argv[2] ?? 150)
const PAUSE_GAP_MS = 2000 // a recorded pause lasts this long
const PAUSE_MS = 700 // the mod's wait after typing stops

if (!typesafeKey) throw new Error('no TypeSafe key: set TYPESAFE_API_KEY or SPELLFIX_TYPESAFE_ENV')
const models = modelServer(fileURLToPath(new URL('./transport', import.meta.url)))
const io = { complete: q => models.complete(q), speller, typesafe: typesafeCall }

/** One real check of `text` mid-typing; its time and the fixes it shows. */
async function check(text, alongside, jevAnswers) {
  const t = Date.now()
  const r = await checkDraft(text, io, { typing: true, config: { haikuAlongside: alongside }, ...(jevAnswers ? { jevAnswers } : {}) })
  r.background?.catch(() => {})
  const jev = r.calls.filter(c => c.step === 'jev')
  return { ms: Date.now() - t, fixes: r.answered ? r.fixes : [], haiku: r.calls.filter(c => c.step === 'haiku').length, jevTokens: jev.reduce((n, c) => n + (c.usage?.input_tokens ?? 0), 0) }
}

const sequences = JSON.parse(fs.readFileSync(new URL('./typing.json', import.meta.url), 'utf8'))
const results = { pause: [], word: [] }
const cost = { pause: { checks: 0, haiku: 0, jevTokens: 0 }, word: { checks: 0, haiku: 0, jevTokens: 0 } }
const REUSE = process.env.REUSE === '1'
for (const s of sequences) {
  const text = s.final.text
  const answers = REUSE ? new Map() : undefined
  const pauses = new Set(s.snapshots.map(p => p.text.replace(/\s+$/, '')).filter(p => text.startsWith(p)).map(p => p.length))
  // When each character is typed.
  const at = []
  let clock = 0
  for (let i = 1; i <= text.length; i++) {
    clock += CHAR_MS
    at[i] = clock
    if (pauses.has(i)) clock += PAUSE_GAP_MS
  }
  // Pause checking: a check of the draft at each pause, 0.7 s after it starts.
  const pauseChecks = []
  for (const end of [...pauses].sort((a, b) => a - b)) {
    const c = await check(text.slice(0, end), true, answers)
    pauseChecks.push({ end, ready: at[end] + PAUSE_MS + c.ms, fixes: c.fixes })
    cost.pause.checks++
    cost.pause.haiku += c.haiku
    cost.pause.jevTokens += c.jevTokens
  }
  // Word checking: Jev at each finished word (a space or mark right after a letter), plus the pause checks.
  const wordChecks = [...pauseChecks]
  for (let i = 1; i < text.length; i++) {
    if (!/[\p{L}']/u.test(text[i - 1]) || !/[\s.,;:!?]/.test(text[i])) continue
    const c = await check(text.slice(0, i + 1), false, answers)
    wordChecks.push({ end: i + 1, ready: at[i + 1] + c.ms, fixes: c.fixes })
    cost.word.checks++
    cost.word.haiku += c.haiku
    cost.word.jevTokens += c.jevTokens
  }
  // For each required fix: from the moment its word was finished to the first result that shows it.
  for (const [wrong, right] of s.final.fixes) {
    const pos = text.indexOf(wrong)
    if (pos < 0) continue
    const done = pos + wrong.length + 1 // the character after the word
    const rights = [].concat(right)
    for (const [mode, checks] of [['pause', pauseChecks], ['word', wordChecks]]) {
      const hit = checks.filter(c => c.end >= done && c.fixes.some(f => f.wrong.includes(wrong) && rights.some(r => f.right.includes(r)))).sort((a, b) => a.ready - b.ready)[0]
      results[mode].push(hit ? (hit.ready - at[Math.min(done, text.length)]) / 1000 : null)
    }
  }
}
await models.stop()
const q = (a, p) => a[Math.min(a.length - 1, Math.floor(p * a.length))]
for (const mode of ['pause', 'word']) {
  const shown = results[mode].filter(x => x !== null).sort((a, b) => a - b)
  console.log(`${mode.padEnd(5)}: ${shown.length} of ${results[mode].length} typos shown before Enter; after finishing the word, median ${q(shown, 0.5)?.toFixed(2)} s, slowest 10% ${q(shown, 0.9)?.toFixed(2)} s; ${cost[mode].checks} checks (${cost[mode].haiku} Haiku calls, ${cost[mode].jevTokens} Jev tokens) over ${sequences.length} sequences${REUSE ? ', answers reused within each draft' : ''}`)
}

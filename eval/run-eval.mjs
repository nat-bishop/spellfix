// Measures the check the mod runs on a set of labelled cases. Each case goes
// through the mod's own checkDraft (mod.mjs loads the mod's modules), its calls
// reach Haiku through one `claude -p` session that loads the transport mod
// (transport/, model-server.mjs), and grade.mjs scores the text it would send.
//
//   node eval/run-eval.mjs --set 2 [--mode pause|enter] [--reps 1] [--concurrency 4]
//                          [--config '{"pieceChars":null}'] [--only t01,t02] [--out DIR]
//
// --set     2, 3, 4, 5 or typing (the files in SETS), or the path of a cases file.
// --mode    pause (the default, as the mod checks): a draft is checked at its
//           pauses as it is typed, then on Enter. enter: once, on Enter.
// --config  settings of pipeline CONFIG to measure instead of the shipped ones.
// --out     where results.jsonl, errors.jsonl and traces/ go (default
//           eval/results/<set>-<mode>). A run goes on past the rows already
//           there, so a case that failed runs again.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { grade, intact } from './grade.mjs'
import { core, draft, ledger, pipeline, typed } from './mod.mjs'
import { modelServer } from './model-server.mjs'

const EVAL_DIR = path.dirname(fileURLToPath(import.meta.url))
const SETS = { 2: 'cases2.jsonl', 3: 'cases3.jsonl', 4: 'cases4.jsonl', 5: 'cases5.jsonl', typing: 'typing.json' }

const fail = message => {
  console.error(message)
  process.exit(2)
}
const { values: args } = parseArgs({
  options: {
    set: { type: 'string', default: '2' },
    mode: { type: 'string', default: 'pause' },
    reps: { type: 'string', default: '1' },
    concurrency: { type: 'string', default: '4' },
    config: { type: 'string' },
    only: { type: 'string' },
    out: { type: 'string' },
  },
})
const file = SETS[args.set] ? path.join(EVAL_DIR, SETS[args.set]) : fs.existsSync(args.set) ? path.resolve(args.set) : null
if (!file) fail(`--set takes ${Object.keys(SETS).join(', ')} or a cases file, not "${args.set}"`)
if (args.mode !== 'pause' && args.mode !== 'enter') fail(`--mode takes pause or enter, not "${args.mode}"`)
const reps = Number(args.reps)
const concurrency = Number(args.concurrency)
if (!(Number.isInteger(reps) && reps > 0 && Number.isInteger(concurrency) && concurrency > 0)) fail('--reps and --concurrency take whole numbers above 0')
if (args.config) Object.assign(pipeline.CONFIG, JSON.parse(args.config))
const out = path.resolve(args.out ?? path.join(EVAL_DIR, 'results', `${path.basename(args.set, path.extname(args.set))}-${args.mode}`))

/** The set's cases. A typing sequence has `snapshots` (the draft at each pause) and `final`; a message built part by part has `parts`. */
function loadCases() {
  const text = fs.readFileSync(file, 'utf8')
  const all = file.endsWith('.json') ? JSON.parse(text) : text.trim().split('\n').map(l => JSON.parse(l))
  const only = args.only && new Set(args.only.split(','))
  return all.filter(c => !only || only.has(c.id)).map(c => (c.parts ? { ...c, ...arrive(c) } : c))
}

/**
 * The message case `c` sends, put in the box part by part as Claude Code reports
 * it ("typed" a key at a time, "pasted" at once, "program" a few characters at a
 * time, "long paste" as its placeholder), and `keep`, what the mod's own record
 * says was not typed. A chat message (`route: 'chat'`) has no such record.
 */
function arrive(c) {
  const record = typed.typedDraft()
  let box = ''
  let text = ''
  let n = 0
  const put = s => record.edit({ text: box, start: box.length, end: box.length, inputText: s }, (box += s))
  const parts = c.parts.map(([how, s]) => {
    if (how !== 'long paste') {
      text += s
      ;(how === 'typed' ? [...s] : how === 'program' ? s.match(/[^]{1,7}/g) : [s]).forEach(put)
      return [how, s]
    }
    put(`[Pasted text #${++n} +${s.split('\n').length - 1} lines]`)
    const wrapped = `<pasted_content id="${n}">\n${s}\n</pasted_content id="${n}">`
    text += wrapped
    return [how, wrapped]
  })
  record.change('')
  return { text, given: parts.filter(([how]) => how !== 'typed').map(([, s]) => s), keep: c.route === 'chat' ? [] : typed.given(record.maskOf(text)) }
}

// A stalled transport session is replaced and its calls sent again; each replacement is printed.
const models = modelServer(path.join(EVAL_DIR, 'transport'), { log: m => console.error(`  [transport] ${m}`) })
const io = { complete: request => models.complete(request) }

/**
 * One check, as the mod makes it. A Haiku call that timed out sends the prompt
 * as typed and is scored; any other unanswered call fails the case.
 */
async function checkOnce(text, opts) {
  const transcript = []
  // The two reasons the mod does not check a message at all.
  const skipped = !core.isCheckable(text) ? 'isCheckable is false' : opts.keep?.length === 1 && opts.keep[0][0] === 0 && opts.keep[0][1] === text.length ? 'nothing in it was typed' : null
  if (skipped) {
    transcript.push({ role: 'user', content: text }, { role: 'assistant', content: `(not checked: ${skipped})` })
    return { output: text, answered: true, edits: [], transcript, calls: [], ms: 0, timedOut: 0 }
  }
  const r = await (opts.chat ? pipeline.checkMessage : pipeline.checkDraft)(text, io, opts)
  for (const { request, reply } of r.calls) {
    if (!transcript.some(t => t.role === 'system')) transcript.push({ role: 'system', content: request.system })
    transcript.push({ role: 'user', content: request.prompt })
    if (!reply.isAnswered && reply.reason !== 'aborted') throw new Error(`no answer: ${reply.reason} ${reply.status ?? ''} ${JSON.stringify(reply.error ?? '')}`.slice(0, 300))
    transcript.push({ role: 'assistant', content: reply.isAnswered ? reply.text : `(timed out after ${reply.ms}ms: sent as typed)` })
  }
  transcript.push({ role: 'tool_result', content: `Fixes: ${core.describe(r.fixes) || 'none'}\n\nSent:\n${r.fixed}` })
  return { output: r.fixed, answered: r.answered, edits: r.answered ? r.edits : [], transcript, calls: r.calls, ms: r.ms, timedOut: r.calls.some(c => !c.reply.isAnswered) ? 1 : 0 }
}

/** Where a person typing `text` would stop for a moment, as the typing set's sequences do: after most sentences, and partway through some. */
function pausesOf(text) {
  const at = []
  let n = 0
  for (const m of text.matchAll(/[^.?!\n]+(?:[.?!]+|\n+|$)\s*/g)) {
    const end = m.index + m[0].length
    const words = [...m[0].matchAll(/\S+\s+/g)]
    // Partway through every third sentence of eight words or more.
    if (words.length >= 8 && n % 3 === 1) {
      const w = words[Math.floor(words.length * 0.6)]
      at.push(m.index + w.index + w[0].length)
    }
    // After three sentences in five.
    if (end < text.trimEnd().length && n % 5 < 3) at.push(end)
    n++
  }
  return at
}

/** The draft at a pause: `c`'s text cut at `end`, with what was not typed in it. */
const draftAt = (c, end) => ({ text: c.text.slice(0, end), keep: (c.keep ?? []).filter(([a]) => a < end).map(([a, b]) => [a, Math.min(b, end)]) })

/** A draft typed with checks at its pauses, then Enter, as the mod runs them (draft.ts): the text each pause's row would send, and the text Enter sends. */
async function typedWithPauses(pauses, final) {
  const checks = draft.draftChecks()
  // A pause that asks nothing has no check.
  const NONE = { transcript: [], calls: [], ms: 0, timedOut: 0 }
  const recorded = got => async (text, o) => {
    const s = await checkOnce(text, o)
    got.push(s)
    return s.answered ? s : undefined
  }
  const steps = []
  let shown = []
  for (const d of pauses) {
    const got = []
    // The row: the latest answer; with none, what it showed still stands.
    ;({ fixes: shown } = await checks.pause(recorded(got), d.text, shown, { keep: d.keep }))
    steps.push({ ...(got[0] ?? NONE), output: draft.fixedWith(d.text, shown, { keep: d.keep }) })
  }
  const got = []
  const opts = { keep: final.keep }
  // Enter sends its own check's fixes; with no answer, the row's that still stand.
  const { fixes } = await checks.enter(recorded(got), final.text, shown, opts)
  const enter = { ...(got[0] ?? NONE), output: draft.fixedWith(final.text, fixes, opts) }
  const all = [...steps, enter]
  return {
    outputs: steps.map(x => x.output),
    output: enter.output,
    transcript: [...steps.flatMap((x, i) => [{ role: 'user', content: `--- pause ${i + 1} ---` }, ...x.transcript]), { role: 'user', content: '--- Enter ---' }, ...enter.transcript],
    calls: all.flatMap(x => x.calls),
    pauseMs: steps.length ? steps.reduce((n, x) => n + x.ms, 0) / steps.length : undefined,
    enterMs: enter.ms,
    timedOut: all.reduce((n, x) => n + x.timedOut, 0),
  }
}

/** One check of `text`, as on Enter with nothing checked before, or (`typing`) mid-typing. */
async function once(text, opts) {
  const s = await checkOnce(text, opts)
  return { outputs: [], output: s.output, transcript: s.transcript, calls: s.calls, enterMs: opts.typing ? undefined : s.ms, timedOut: s.timedOut }
}

function runCase(c) {
  if (c.snapshots) {
    if (args.mode === 'enter') return once(c.final.text, { typing: false })
    return typedWithPauses(c.snapshots.map(s => ({ text: s.text, keep: [] })), { text: c.final.text, keep: [] })
  }
  // A chat's message has no pauses, and an unfinished draft is a pause itself.
  if (args.mode === 'pause' && c.route !== 'chat' && !c.partial) return typedWithPauses(pausesOf(c.text).map(end => draftAt(c, end)), { text: c.text, keep: c.keep ?? [] })
  return once(c.text, { typing: Boolean(c.partial), keep: c.keep, chat: c.route === 'chat' })
}

/** The case's grade: of the text sent, and for a typing sequence of what its row showed at each pause (`pause_*`). */
function gradeCase(c, run) {
  if (c.snapshots) {
    const per = run.outputs.map((o, i) => grade(c.snapshots[i], o))
    const total = k => per.reduce((n, g) => n + g[k], 0)
    const pauses = per.length ? { pause_exact: total('exact') / per.length, pause_found: total('found'), pause_missed: total('missed'), pause_false_edits: total('false_edits') } : {}
    return { ...grade(c.final, run.output), ...pauses }
  }
  if (c.parts) {
    // What the person did not type arrives letter for letter; a message that needs nothing is sent as it came.
    const g = grade(c, run.output)
    const kept = intact(c.given, run.output)
    const asSent = run.output === c.text ? 1 : 0
    return { ...g, exact: c.kind === 'same' ? asSent : g.exact && kept, given_intact: kept, as_sent: asSent }
  }
  return grade(c, run.output)
}

const readRows = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [])
const resultsPath = path.join(out, 'results.jsonl')
const errorsPath = path.join(out, 'errors.jsonl')
fs.mkdirSync(path.join(out, 'traces'), { recursive: true })
fs.writeFileSync(errorsPath, '')
const done = new Set(readRows(resultsPath).map(r => `${r.id}\0${r.rep}`))
const cases = loadCases()
const tasks = cases.flatMap(c => Array.from({ length: reps }, (_, rep) => ({ c, rep }))).filter(({ c, rep }) => !done.has(`${c.id}\0${rep}`))
console.error(`${tasks.length} of ${cases.length * reps} to run -> ${out}`)

let next = 0
let ok = 0
let failed = 0
async function worker() {
  while (next < tasks.length) {
    const { c, rep } = tasks[next++]
    try {
      const run = await runCase(c)
      const row = {
        id: c.id, rep, set: args.set, mode: args.mode, ...(args.config ? { config: JSON.parse(args.config) } : {}),
        tags: c.snapshots ? (c.tags ?? ['typing']) : [c.category, c.kind],
        grade: gradeCase(c, run),
        enter_s: run.enterMs === undefined ? undefined : run.enterMs / 1000,
        pause_s: run.pauseMs === undefined ? undefined : run.pauseMs / 1000,
        calls: run.calls.length,
        cost_usd: ledger.dollars(ledger.checkTotals('enter', run.calls)),
        timed_out: run.timedOut,
        output: run.output,
      }
      fs.appendFileSync(resultsPath, JSON.stringify(row) + '\n')
      fs.writeFileSync(path.join(out, 'traces', `${String(c.id).replace(/[^\w.-]/g, '_')}_rep${rep}.json`), JSON.stringify(run.transcript, null, 2))
      ok++
    } catch (err) {
      failed++
      fs.appendFileSync(errorsPath, JSON.stringify({ id: c.id, rep, error: String(err?.message ?? err) }) + '\n')
      console.error(`  ${c.id} rep ${rep} failed: ${err?.message ?? err}`)
    }
  }
}
const progress = () => console.error(`${ok + failed}/${tasks.length} done (${failed} failed)`)
const tick = setInterval(progress, 30_000)
await Promise.all(Array.from({ length: concurrency }, worker))
clearInterval(tick)
progress()
await models.stop()
process.exit(failed ? 1 : 0)

// Writes _state.json for the second eval's two flows: spellfix-2 (the cases, a
// train/test split stratified by category and kind) and spellfix-2-typing (the
// typing sequences, no split: too few to hold out, so its numbers are directional).
import fs from 'node:fs'
const root = new URL('../.claude/hillclimb/', import.meta.url)
const rows = fs.readFileSync(new URL('cases2.jsonl', import.meta.url), 'utf8').trim().split('\n').map(l => JSON.parse(l))
let s = 20261205
const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const strata = {}
for (const r of rows) (strata[`${r.category}/${r.kind}`] ??= []).push(r.id)
const train = [], test = []
for (const ids of Object.values(strata)) {
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]] }
  ids.forEach((id, i) => (i % 2 ? test : train).push(id))
}
const harness = ['eval/run-eval.mjs', 'eval/grade.mjs', 'eval/transport/hooks/register.ts', 'eval/transport/.claude-plugin/plugin.json']
const perf = [
  { id: 'latency_s', label: 'Check s', unit: 's' },
  { id: 'haiku_calls', label: 'Haiku calls' },
  { id: 'jev_tokens', label: 'Jev tokens' },
  { id: 'screened', label: 'Screened' },
  { id: 'reused', label: 'Reused' },
  { id: 'timed_out', label: 'Timed out' },
]
const write = (name, state) => {
  const dir = new URL(`${name}/`, root)
  fs.mkdirSync(dir, { recursive: true })
  const path = new URL('_state.json', dir)
  if (fs.existsSync(path)) { console.log(`${name}: _state.json exists, left alone`); return }
  fs.writeFileSync(path, JSON.stringify(state, null, 2) + '\n')
  console.log(`${name}: written`)
}
write('spellfix-2', {
  reps: 3, goal: { target: 'exact', direction: 'higher', hold: ['false_edits', 'latency_s'] }, approve_each_round: false,
  train_ids: train.sort(), test_ids: test.sort(),
  harness_paths: [...harness, 'eval/cases2.jsonl'],
  metrics: [
    { id: 'exact', label: 'Exact', kind: 'binary' },
    { id: 'no_false_edit', label: 'No wrong edit', kind: 'binary' },
    { id: 'found', label: 'Fixed', kind: 'float', scale: 8 },
    { id: 'missed', label: 'Missed', kind: 'float', scale: 8, better: 'lower' },
    { id: 'false_edits', label: 'Wrong edits', kind: 'float', scale: 8, better: 'lower' },
    { id: 'partial_touched', label: 'Partial hit', kind: 'binary', better: 'lower' },
  ],
  perf_fields: perf,
})
write('spellfix-2-typing', {
  reps: 3, goal: { target: 'pause_exact', direction: 'higher', hold: ['latency_s'] }, approve_each_round: false,
  train_ids: [], test_ids: [],
  harness_paths: [...harness, 'eval/typing.json'],
  metrics: [
    { id: 'pause_exact', label: 'Pause exact', kind: 'float', scale: 1 },
    { id: 'sent_exact', label: 'Sent exact', kind: 'binary' },
    { id: 'found', label: 'Fixed', kind: 'float', scale: 10 },
    { id: 'missed', label: 'Missed', kind: 'float', scale: 10, better: 'lower' },
    { id: 'false_edits', label: 'Wrong edits', kind: 'float', scale: 10, better: 'lower' },
    { id: 'partial_touched', label: 'Partial hits', kind: 'float', scale: 5, better: 'lower' },
  ],
  perf_fields: perf,
})
console.log(`split: ${train.length} train, ${test.length} test`)

// Writes the arrivals flows' _state.json: spellfix-5, and spellfix-5-real when
// there is a real5.jsonl (real messages, never published).
import fs from 'node:fs'
const root = new URL('../.claude/hillclimb/', import.meta.url)
for (const [name, file] of [['spellfix-5', 'cases5.jsonl'], ['spellfix-5-real', 'real5.jsonl']]) {
  if (!fs.existsSync(new URL(file, import.meta.url))) continue
  const ids = fs.readFileSync(new URL(file, import.meta.url), 'utf8').trim().split('\n').map(l => JSON.parse(l).id)
  fs.mkdirSync(new URL(`${name}/`, root), { recursive: true })
  fs.writeFileSync(new URL(`${name}/_state.json`, root), JSON.stringify({
    reps: 1, goal: { target: 'exact', direction: 'higher', hold: ['given_intact'] }, approve_each_round: false, train_ids: [], test_ids: ids,
    harness_paths: ['eval/run-eval.mjs', 'eval/grade.mjs', 'eval/transport/hooks/register.ts', 'eval/transport/.claude-plugin/plugin.json', 'eval/model-server.mjs', `eval/${file}`],
    metrics: [{ id: 'exact', label: 'Exact', kind: 'binary' }, { id: 'given_intact', label: 'Not typed, untouched', kind: 'binary' }, { id: 'as_sent', label: 'Sent as it came', kind: 'binary' },
      { id: 'found', label: 'Fixed', kind: 'float', scale: 8 }, { id: 'missed', label: 'Missed', kind: 'float', scale: 8, better: 'lower' }, { id: 'false_edits', label: 'Wrong edits', kind: 'float', scale: 8, better: 'lower' }],
    perf_fields: [{ id: 'latency_s', label: 'Check s', unit: 's' }, { id: 'haiku_calls', label: 'Haiku calls' }, { id: 'cost_usd', label: 'Cost', unit: '$' }],
  }, null, 2) + '\n')
}

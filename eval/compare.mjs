// Eval runs side by side (run-eval.mjs's --out folders): per run, its cases,
// those sent exactly right, wrong changes per 100 cases, the share of required
// fixes made, the wait on Enter (median and slowest tenth), Haiku calls and
// dollars per case, and the cases that failed. A typing run adds how often the
// row was exactly right at a pause; set 5 how often what was not typed arrived
// letter for letter.
//   node eval/compare.mjs eval/results/2-pause [eval/results/2-enter ...]
import fs from 'node:fs'
import path from 'node:path'

const readRows = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [])
const pct = x => (Number.isFinite(x) ? `${(100 * x).toFixed(1)}%` : '')
const quantile = (xs, p) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b)
  return s.length ? `${s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2)}s` : ''
}

const table = [['run', 'cases', 'exact', 'wrong/100', 'fixed', 'Enter p50', 'p90', 'calls', '$/1,000', 'failed', 'row exact', 'given intact']]
for (const dir of process.argv.slice(2)) {
  const rows = readRows(path.join(dir, 'results.jsonl'))
  const sum = k => rows.reduce((n, r) => n + (r.grade[k] ?? 0), 0)
  const mean = k => rows.reduce((n, r) => n + (r[k] ?? 0), 0) / rows.length
  const some = k => rows.filter(r => r.grade[k] !== undefined)
  const typing = some('pause_exact')
  const arrivals = some('given_intact')
  table.push([
    dir,
    rows.length,
    pct(sum('exact') / rows.length),
    ((100 * sum('false_edits')) / rows.length).toFixed(1),
    pct(sum('found') / (sum('found') + sum('missed'))),
    quantile(rows.map(r => r.enter_s), 0.5),
    quantile(rows.map(r => r.enter_s), 0.9),
    mean('calls').toFixed(1),
    (1000 * mean('cost_usd')).toFixed(3),
    readRows(path.join(dir, 'errors.jsonl')).length,
    typing.length ? pct(typing.reduce((n, r) => n + r.grade.pause_exact, 0) / typing.length) : '',
    arrivals.length ? pct(arrivals.reduce((n, r) => n + r.grade.given_intact, 0) / arrivals.length) : '',
  ])
}
const used = table[0].map((_, i) => table.slice(1).some(r => r[i] !== ''))
const width = table[0].map((_, i) => Math.max(...table.map(r => String(r[i]).length)))
for (const r of table) console.log(r.filter((_, i) => used[i]).map((c, i) => String(c).padEnd(width.filter((_, j) => used[j])[i])).join('  '))

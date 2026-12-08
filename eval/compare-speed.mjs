// Compares variants of the speed hillclimb flows: accuracy as a paired
// difference over cases (95% interval), and the wait at the median and the
// slowest 10%, with cost and how often Jev settled a draft alone.
//   node eval/compare-speed.mjs <flow dir> <base variant> <variant...>
import fs from 'node:fs'
import path from 'node:path'
const [flow, base, ...variants] = process.argv.slice(2)
const st = JSON.parse(fs.readFileSync(path.join(flow, '_state.json'), 'utf8'))
const key = st.goal.hold[0]
const test = new Set(st.test_ids)
const load = v => fs.readFileSync(path.join(flow, v, 'results.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))] }
const splits = st.test_ids.length && st.train_ids.length ? ['test', 'train'] : ['all']
const rows = []
for (const v of [base, ...variants]) {
  const rs = load(v)
  for (const split of splits) {
    const x = rs.filter(r => split === 'all' || test.has(r.prompt_id) === (split === 'test'))
    const mean = f => x.reduce((n, r) => n + f(r), 0) / x.length
    let delta = ''
    if (v !== base) {
      const b = new Map()
      for (const r of load(base)) (b.get(r.prompt_id) ?? b.set(r.prompt_id, []).get(r.prompt_id)).push(r.grade[key])
      const per = {}
      for (const r of x) (per[r.prompt_id] ??= []).push(r.grade[key])
      const d = Object.entries(per).filter(([id]) => b.has(id)).map(([id, a]) => a.reduce((s, y) => s + y, 0) / a.length - b.get(id).reduce((s, y) => s + y, 0) / b.get(id).length)
      const m = d.reduce((s, y) => s + y, 0) / d.length
      const sd = Math.sqrt(d.reduce((s, y) => s + (y - m) ** 2, 0) / (d.length - 1))
      delta = `${m >= 0 ? '+' : ''}${(100 * m).toFixed(1)} ±${(100 * 1.96 * sd / Math.sqrt(d.length)).toFixed(1)}`
    }
    const lat = x.map(r => r.latency_s)
    rows.push([v, split, x.length, `${(100 * mean(r => r.grade[key])).toFixed(1)}%`, delta, (100 * mean(r => r.grade.false_edits)).toFixed(1),
      q(lat, 0.5).toFixed(2), q(lat, 0.9).toFixed(2), `${(100 * mean(r => r.jev_alone ?? 0)).toFixed(0)}%`, `$${(1000 * mean(r => r.cost_usd ?? 0)).toFixed(3)}`])
  }
}
const head = ['variant', 'split', 'n', key, `Δ vs ${base}`, 'wrong/100', 'p50 s', 'p90 s', 'Jev alone', '$/1k']
const w = head.map((h, i) => Math.max(h.length, ...rows.map(r => String(r[i]).length)))
for (const r of [head, ...rows]) console.log(r.map((c, i) => String(c).padEnd(w[i])).join('  '))

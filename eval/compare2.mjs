// Compares variants of a second-eval flow from their results.jsonl, per split.
// node eval/compare2.mjs <flow dir> [variant ...]   (default: every variant on disk)
// Recall: required fixes made / required. Precision: required fixes made / all
// changes made (wrong edits count against it). Clean kept: clean cases sent
// unchanged. Cost: each row at its model's price (PRICES), Jev at $0.042 per M input.
import fs from 'node:fs'
import path from 'node:path'

const [flowArg, ...want] = process.argv.slice(2)
const flow = path.resolve(flowArg ?? '.claude/hillclimb/spellfix-2')
const state = JSON.parse(fs.readFileSync(path.join(flow, '_state.json'), 'utf8'))
const variants = want.length ? want : fs.readdirSync(flow).filter(d => /^(baseline|v\d+)$/.test(d)).sort((a, b) => (a === 'baseline' ? -1 : b === 'baseline' ? 1 : +a.slice(1) - +b.slice(1)))
const test = new Set(state.test_ids ?? [])
const train = new Set(state.train_ids ?? [])
const typing = Boolean(state.metrics?.some(m => m.id === 'pause_exact'))

const load = v => {
  const f = path.join(flow, v, 'results.jsonl')
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.status === 'ok' || !r.status) : []
}
const pct = x => (Number.isFinite(x) ? `${(100 * x).toFixed(1)}%` : '—')
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN }
// $ per M tokens (input, output), by the model the row was served by.
const PRICES = { 'claude-haiku-5-5': [0.1, 0.5], 'claude-sonnet-5-5': [2, 10], 'claude-opus-5-5': [4, 20], 'claude-fable-5-2': [8, 40] }
const cost = r => {
  const [i, o] = PRICES[r.model] ?? PRICES['claude-haiku-5-5']
  return ((r.usage?.input_tokens ?? 0) * i + (r.usage?.output_tokens ?? 0) * o + (r.jev_tokens ?? 0) * 0.042) / 1e6
}

// Paired per-case difference against baseline, mean ± 1.96·sd/√n over cases.
function paired(rows, base, key) {
  const mean = rs => { const m = {}; for (const r of rs) (m[r.prompt_id] ??= []).push(r.grade[key]); return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length])) }
  const a = mean(rows), b = mean(base)
  const d = Object.keys(a).filter(k => k in b).map(k => a[k] - b[k])
  if (d.length < 2) return ''
  const m = d.reduce((x, y) => x + y, 0) / d.length
  const sd = Math.sqrt(d.reduce((x, y) => x + (y - m) ** 2, 0) / (d.length - 1))
  return `${m >= 0 ? '+' : ''}${(100 * m).toFixed(1)} ±${(196 * sd / Math.sqrt(d.length)).toFixed(1)}`
}

const head = typing
  ? ['variant', 'n', 'pause exact', 'Δ base', 'sent exact', 'recall', 'precision', 'partial hits', 'haiku calls/seq', 'in tok/seq', 'p50 s', 'p95 s', '$/1k seq']
  : ['variant', 'split', 'n', 'exact', 'Δ base (95% CI)', 'recall', 'precision', 'clean kept', 'partial hit', 'screened', 'p50 s', 'p95 s', '$/1k', 'errors']
const out = [head]
const base = load('baseline')
for (const v of variants) {
  const all = load(v)
  if (!all.length) continue
  const errs = fs.existsSync(path.join(flow, v, 'errors.jsonl')) ? fs.readFileSync(path.join(flow, v, 'errors.jsonl'), 'utf8').trim().split('\n').filter(Boolean).length : 0
  const splits = typing ? [['all', () => true]] : [['test', r => test.has(r.prompt_id)], ['train', r => train.has(r.prompt_id)]]
  for (const [name, inSplit] of splits) {
    const rows = all.filter(inSplit)
    if (!rows.length) continue
    const sum = k => rows.reduce((n, r) => n + (r.grade[k] ?? 0), 0)
    const found = sum('found'), missed = sum('missed'), wrong = sum('false_edits')
    const lat = rows.map(r => r.latency_s)
    const baseRows = base.filter(inSplit)
    if (typing) {
      out.push([v, rows.length, pct(sum('pause_exact') / rows.length), v === 'baseline' ? '' : paired(rows, baseRows, 'pause_exact'), pct(sum('sent_exact') / rows.length),
        pct(found / (found + missed)), pct(found / (found + wrong)), (sum('partial_touched') / rows.length).toFixed(2),
        (rows.reduce((n, r) => n + r.haiku_calls, 0) / rows.length).toFixed(1), Math.round(rows.reduce((n, r) => n + (r.usage?.input_tokens ?? 0), 0) / rows.length),
        q(lat, 0.5).toFixed(2), q(lat, 0.95).toFixed(2), (1000 * rows.reduce((n, r) => n + cost(r), 0) / rows.length).toFixed(3)])
    } else {
      const clean = rows.filter(r => r.tags?.[1] === 'clean')
      const partial = rows.filter(r => r.tags?.[0] === 'unfinished')
      out.push([v, name, rows.length, pct(sum('exact') / rows.length), v === 'baseline' ? '' : paired(rows, baseRows, 'exact'),
        pct(found / (found + missed)), pct(found / (found + wrong)), pct(clean.filter(r => r.grade.false_edits === 0).length / clean.length),
        pct(partial.reduce((n, r) => n + r.grade.partial_touched, 0) / partial.length), pct(rows.reduce((n, r) => n + (r.screened ?? 0), 0) / rows.length),
        q(lat, 0.5).toFixed(2), q(lat, 0.95).toFixed(2), (1000 * rows.reduce((n, r) => n + cost(r), 0) / rows.length).toFixed(3), name === 'test' ? errs : ''])
    }
  }
}
const w = head.map((_, i) => Math.max(...out.map(r => String(r[i]).length)))
for (const r of out) console.log(r.map((c, i) => String(c).padEnd(w[i])).join('  '))

if (!typing) {
  // Exact by category, test and train together, for reading where a variant wins or loses.
  const cats = [...new Set(base.map(r => r.tags[0]))]
  console.log('\nexact by category (both splits):')
  console.log(['variant', ...cats].map(c => c.padEnd(10)).join(''))
  for (const v of variants) {
    const rows = load(v)
    if (!rows.length) continue
    console.log([v, ...cats.map(c => { const rs = rows.filter(r => r.tags[0] === c); return pct(rs.reduce((n, r) => n + r.grade.exact, 0) / rs.length) })].map(c => String(c).padEnd(10)).join(''))
  }
}

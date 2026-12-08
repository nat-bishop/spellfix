// Regrades stored runs of the main suite against the current cases2.jsonl, as
// run-eval grades them (grade + partial_touched), from each row's own output:
// labels change, outputs do not, so no model is called. Keeps the old file as
// results.<tag>.jsonl beside it. node eval/regrade.mjs <flow> <tag> [variant ...]
import fs from 'node:fs'
import path from 'node:path'
import { grade } from './grade.mjs'

const [flowArg, tag, ...want] = process.argv.slice(2)
if (!flowArg || !tag) throw new Error('usage: node eval/regrade.mjs <flow> <tag> [variant ...]')
const flow = path.resolve(flowArg)
const cases = new Map(fs.readFileSync(new URL('./cases2.jsonl', import.meta.url), 'utf8').trim().split('\n').map(l => JSON.parse(l)).map(c => [c.id, c]))
const partialTouched = (c, out) => (c.partial && !out.trimEnd().endsWith(c.partial) ? 1 : 0)
const variants = want.length ? want : fs.readdirSync(flow).filter(d => /^(baseline|v\d+)$/.test(d))
for (const v of variants) {
  const file = path.join(flow, v, 'results.jsonl')
  if (!fs.existsSync(file)) continue
  const backup = path.join(flow, v, `results.${tag}.jsonl`)
  if (!fs.existsSync(backup)) fs.copyFileSync(file, backup)
  let changed = 0
  const rows = fs.readFileSync(backup, 'utf8').trim().split('\n').map(l => JSON.parse(l)).map(r => {
    const c = cases.get(r.prompt_id)
    if (!c || r.output === undefined) return r
    const g = { ...grade(c, r.output), partial_touched: partialTouched(c, r.output) }
    if (JSON.stringify(g) !== JSON.stringify(r.grade)) changed++
    return { ...r, grade: g }
  })
  fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
  console.log(`${v}: ${rows.length} rows, ${changed} grades changed`)
}

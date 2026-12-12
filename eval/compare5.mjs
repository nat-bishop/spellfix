// Reads an arrivals flow: exact by category, and (made-up cases only) what went wrong.
//   node eval/compare5.mjs <flow> [variant ...]
import fs from 'node:fs'
import path from 'node:path'
const [flow, ...want] = process.argv.slice(2)
const variants = want.length ? want : fs.readdirSync(flow).filter(d => /^(baseline|v\d+)$/.test(d))
for (const v of variants) {
  const rows = fs.readFileSync(path.join(flow, v, 'results.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => !r.status || r.status === 'ok')
  console.log(`\n${v}: ${rows.length} rows, ${rows.filter(r => !r.haiku_calls).length} without a call to Haiku, $${rows.reduce((n, r) => n + r.cost_usd, 0).toFixed(4)}`)
  for (const [k, rs] of Object.entries(Object.groupBy(rows, r => r.tags[0]))) {
    const sum = f => rs.reduce((n, r) => n + (r.grade[f] ?? 0), 0)
    console.log(`  ${k.padEnd(14)} exact ${sum('exact')}/${rs.length}  given intact ${sum('given_intact')}/${rs.length}  sent as it came ${sum('as_sent')}  fixed ${sum('found')}  missed ${sum('missed')}  wrong ${sum('false_edits')}`)
  }
}

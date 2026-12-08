// Pushes known answers through the grader: the oracle must score 100%, the
// unchanged prompt must find nothing, and a careless "fix everything" must
// make false edits. Run: node check-grader.mjs
import fs from 'node:fs'

import { grade, oracle } from './grade.mjs'

const cases = fs.readFileSync(new URL('cases.jsonl', import.meta.url), 'utf8').trim().split('\n').map(l => JSON.parse(l))
const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0)
const report = (name, outs) => {
  const g = cases.map((c, i) => grade(c, outs[i]))
  const typo = g.filter((_, i) => cases[i].fixes.length)
  const clean = g.filter((_, i) => !cases[i].fixes.length)
  console.log(
    `${name.padEnd(22)} exact ${(sum(g, 'exact') / g.length * 100).toFixed(0)}%  ` +
      `found ${sum(g, 'found')}/${sum(g, 'found') + sum(g, 'missed')}  false edits ${sum(g, 'false_edits')}  ` +
      `typo-case exact ${sum(typo, 'exact')}/${typo.length}  clean-case exact ${sum(clean, 'exact')}/${clean.length}`,
  )
  return g
}

const o = report('oracle', cases.map(oracle))
const bad = cases.filter((c, i) => !o[i].exact)
if (bad.length) console.log('  oracle failures:', bad.map(c => c.id).join(', '))
report('unchanged (null)', cases.map(c => c.text))
report('uppercase everything', cases.map(c => c.text.toUpperCase()))
report('oracle + I/i swap', cases.map(c => oracle(c).replace(/\bI\b/g, 'i')))
report('oracle + 1 extra edit', cases.map(c => oracle(c).replace(/\bthe\b/, 'teh')))

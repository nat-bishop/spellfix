// Sets pipeline.VARIANT (a variant's changes to the shipped settings) and records
// the change in its flow dir:
//   node eval/variant.mjs <flow dir> <vN> '<json of CONFIG overrides>' '<one-line why>'
// Writes <flow>/<vN>/change.md, change.patch (against the shipped settings) and
// pipeline.mjs (the snapshot). Restore with: node eval/variant.mjs --reset
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const file = new URL('../mod/hooks/pipeline.mjs', import.meta.url)
const src = fs.readFileSync(file, 'utf8')
const line = /^export const VARIANT = .*$/m
const withVariant = overrides => src.replace(line, `export const VARIANT = ${JSON.stringify(overrides).replace(/"/g, "'")}`)
if (!line.test(src)) throw new Error('pipeline.mjs has no `export const VARIANT = ...` line')
if (process.argv[2] === '--reset') {
  fs.writeFileSync(file, withVariant({}))
  console.log('pipeline VARIANT reset: the shipped settings')
  process.exit(0)
}
const [flow, variant, json, why] = process.argv.slice(2)
const overrides = JSON.parse(json)
const before = withVariant({})
const after = withVariant(overrides)
fs.writeFileSync(file, after)
const dir = path.join(flow, variant)
fs.mkdirSync(dir, { recursive: true })
const tmp = path.join(dir, 'pipeline.before.mjs')
fs.writeFileSync(tmp, before)
let patch = ''
// git diff --no-index exits 1 when the files differ; the diff is its stdout.
try { execFileSync('git', ['diff', '--no-index', '--no-color', tmp, fileURLToPath(file)], { encoding: 'utf8' }) } catch (e) { patch = e.stdout ?? '' }
const named = patch
  .replace(/^diff --git .*$/m, 'diff --git a/mod/hooks/pipeline.mjs b/mod/hooks/pipeline.mjs')
  .replace(/^--- .*$/m, '--- a/mod/hooks/pipeline.mjs')
  .replace(/^\+\+\+ .*$/m, '+++ b/mod/hooks/pipeline.mjs')
fs.writeFileSync(path.join(dir, 'change.patch'), named)
fs.rmSync(tmp)
fs.writeFileSync(path.join(dir, 'pipeline.mjs'), after)
fs.writeFileSync(path.join(dir, 'change.md'), `# ${variant}: ${why}\n\n${why}\n\npipeline.CONFIG: ${JSON.stringify(overrides)}\n`)
console.log(`${variant}: CONFIG ${JSON.stringify(overrides)}`)

import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptDecoration, Register, RenderChildren } from 'claude-code'

import type { Stage, Suggestion, View } from '../types'

import { addToMemory, bare, describe, distinct, EFFORT, isCheckable, locate, markOrCapitalOnly, MEMORY_TEMPLATE, MODEL, parseMemory, place as placed, withEdits } from './core.mjs'
import type { Edit, Fix, Memory } from './core.mjs'
import { checkDraft, commandArgv, jevRequest, TYPESAFE_URL, typesafeKeyIn } from './pipeline.mjs'
import { speller } from './speller.mjs'
import { suspects } from './cascade.mjs'
import { addTotals, byDay, checkTotals, dollars, summary, usd } from './ledger.mjs'
import type { CheckKind, DayFile, Totals } from './ledger.mjs'
import type { Call, JevReply } from './pipeline.mjs'

// How long Enter's check waits for Haiku when Jev cannot settle the draft.
const ENTER_HAIKU_MS = 1000
// How long typing must pause before the draft is checked.
const PAUSE_MS = 700
// The log of fixes and answers keeps its newest lines, at most this many and this many characters.
const LOG_LINES = 2000
const LOG_CHARS = 1_000_000
// Tab puts this line under the prompt; the person's note for the checker follows it.
const NOTE_SEP = '\n✎ note for the checker: '
const FRAMES = [...'⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏']
// The keys while fixes show; the keys of the row start this far from its right end, whatever they say.
const FIX_KEYS = '⏎ send fixed · tab note · esc ignore'
const KEYS_WIDTH = FIX_KEYS.length

/** What differs between a typo and its fix: the letters both share before and after, and the changed ones of each. */
function letterDiff(wrong: string, right: string) {
  let p = 0
  while (p < wrong.length && p < right.length && wrong[p] === right[p]) p++
  let s = 0
  while (s < wrong.length - p && s < right.length - p && wrong[wrong.length - 1 - s] === right[right.length - 1 - s]) s++
  return { before: wrong.slice(0, p), wrong: wrong.slice(p, wrong.length - s), right: right.slice(p, right.length - s), after: wrong.slice(wrong.length - s) }
}

// When the row above the prompt shows (the manifest's `row` field): always,
// only when it has fixes or a message, or never (the box's marks and Enter's
// toast alone).
const ROWS = ['always', 'fixes', 'never'] as const
type Row = (typeof ROWS)[number]
const isRow = (v: unknown): v is Row => (ROWS as readonly unknown[]).includes(v)
let row: Row = 'always'
// The TypeSafe key, or a command that prints it, from the manifest's
// `typesafe_api_key` and `typesafe_key_command` fields, if set.
let configKey: string | undefined
let keyCommand: string | undefined
type Stats = {
  checked: number
  flagged: number
  used: number
  kept: number
  edited: number
  noted: number
  ms: number
  cost: number
}
const NO_STATS: Stats = { checked: 0, flagged: 0, used: 0, kept: 0, edited: 0, noted: 0, ms: 0, cost: 0 }

/** A finished check of one draft: the text it would send and where each change sits. */
type Checked = { text: string; fixed: string; fixes: Fix[]; edits: Edit[]; ms: number; by?: 'jev' | 'haiku' }
type MemoryFile = { path: string; raw: string; memory: Memory }

// The one source of what the row above the prompt shows, and of what Enter does.
const IDLE: View = { text: '', stage: 'idle', fixes: [], note: null, sendWhenDone: false, frame: 0 }
const view = atom({ plugin: 'spellfix', key: 'view' } as const, IDLE)
const setView = ($: EngineInterface, change: Partial<View>) => update($, view, v => ({ ...v, ...change }))
const settled: readonly Stage[] = ['clean', 'fixes', 'ignored', 'failed']

// Fixes the person ignored (Esc) this session: not offered again, never saved.
const denied = new Set<string>()
const pair = (f: Suggestion) => `${f.wrong.toLowerCase()}\u0000${f.right.toLowerCase()}`

/**
 * The fixes already shown that still stand in `text`: their word is still
 * where it was, they were not ignored, and a mark they add was not typed since.
 */
function stillStanding(text: string, fixes: readonly Suggestion[], leaveAlone: readonly string[] = []) {
  // A mark the fix adds (ticket -> ticket.) may have been typed since; a capital alone (i -> I) stands while its word does.
  const addsMark = (f: Suggestion) => markOrCapitalOnly(f) && f.right.toLowerCase() !== f.wrong.toLowerCase()
  const kept = fixes.filter(f => !denied.has(pair(f)) && !(addsMark(f) && text.includes(f.right)))
  // An end mark alone (run -> run.) stands only while its word still ends the draft.
  const endMark = (f: Suggestion) => markOrCapitalOnly(f) && /[.?!]$/.test(f.right) && !/[.?!]$/.test(f.wrong)
  const lastEnd = text.trimEnd().length
  return [...new Set(placed(text, kept, leaveAlone).filter(e => !endMark(e.fix) || e.end === lastEnd).map(e => e.fix))]
}

// The module's own state: a reload starts it over, which costs one check.
let pause: ReturnType<EngineInterface['clock']['after']> | undefined
let spinner: ReturnType<EngineInterface['clock']['every']> | undefined
let last: { key: string; result: Checked | undefined } | undefined
const running = new Map<string, Promise<Checked | undefined>>()
// Whether a turn runs, as the row last heard: Esc then stops the turn, as ever.
let isWorking = false
// When the person last changed the draft, for the timing in the log.
let lastEditAt = 0
// Jev's answers for the draft being written, reused by its later checks; a new draft starts it over.
let draftAnswers = new Map<string, unknown>()
// Whether the box is in shell mode ("!"), where nothing is checked.
let shellMode = false
// A draft that is plainly a shell command line, whatever the box's mode: a
// command first, with shell syntax after it (&&, a pipe, a flag, ~/, ./ or $).
const SHELL_START = /^\s*(cd|git|gh|npm|npx|pnpm|yarn|bun|node|deno|python3?|pip|uv|cargo|docker|kubectl|curl|wget|ls|cat|grep|rg|sed|awk|echo|rm|mv|cp|mkdir|chmod|ssh|scp|tar|claude)\s/
const looksLikeShell = (text: string) => SHELL_START.test(text) && /&&|\|\||\s\|\s|;\s|\s--?[a-zA-Z]|~\/|\.\/|\$[A-Za-z({]/.test(text)

const isOn = async ($: EngineInterface) => (await $.store.get('mode')) !== 'off'
// The /spellfix verbs, as its usage line and the command's hint list them.
const VERBS = ['on', 'off', `row <${ROWS.join('|')}>`, 'allow <word>', 'forget <word>', 'note <text>', 'jev <env file>', 'memory', 'cost']

/** A hook's failure, in the debug log. */
const logFailure = ($: EngineInterface, what: string) => (err: unknown) => $.ui.log(`spellfix: ${what} failed: ${String(err)}`, { to: 'debug' })

// Bookkeeping (the counts, the cost ledger, the log) runs after what the person waits on, in order.
let books: Promise<unknown> = Promise.resolve()
function later($: EngineInterface, what: string, work: () => Promise<unknown>) {
  books = books.then(work).catch(logFailure($, what))
}

// How the row looks at each stage: its sign and the sign's colour, a message, and the keys at its end.
// While a check runs the sign is the spinner.
type Look = { sign: string; color?: 'success' | 'warning' | 'suggestion'; say?: string; keys?: string }
const LOOK: Record<Stage, Look> = {
  idle: { sign: '·' },
  waiting: { sign: '·' },
  checking: { sign: '·' },
  clean: { sign: '✓', color: 'success' },
  fixes: { sign: '●', color: 'warning', keys: FIX_KEYS },
  noting: { sign: '✎', color: 'suggestion', say: 'write a note for the checker in the box', keys: '⏎ check again · esc cancel' },
  failed: { sign: '!', color: 'warning', say: 'the checker did not answer', keys: '⏎ sends as typed' },
  ignored: { sign: '·', say: 'fixes ignored', keys: '⏎ sends as typed' },
}

/** What the row shows for `v`, besides the fixes it lists: its look, its message (`say`) and its keys. */
function rowWords(v: View) {
  const look = LOOK[v.stage]
  return { look, say: v.stage === 'checking' && v.sendWhenDone ? 'sends when checked' : (look.say ?? ''), keys: look.keys ?? '' }
}

/** Whether the person sees the row for `v`: always, never, or (`fixes`) while it has words or a note to show. */
function rowShows(v: View) {
  if (row !== 'fixes') return row === 'always'
  const { say, keys } = rowWords(v)
  return Boolean(keys || say || v.note)
}

async function readStats($: EngineInterface): Promise<Stats> {
  const saved = await $.store.get('stats')
  return { ...NO_STATS, ...(saved && typeof saved === 'object' ? (saved as Partial<Stats>) : {}) }
}

async function bump($: EngineInterface, change: Partial<Stats>) {
  const stats = await readStats($)
  for (const [key, value] of Object.entries(change) as [keyof Stats, number][]) stats[key] += value
  await $.store.set('stats', stats)
}

async function folder($: EngineInterface) {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.'
  return `${home.replace(/\\/g, '/')}/.claude/spellfix`
}

/** Settings every profile shares (settings.json in the shared folder): where the TypeSafe key is. */
async function sharedSettings($: EngineInterface): Promise<{ typesafeEnv?: string }> {
  const path = `${await folder($)}/settings.json`
  try {
    return (await $.fs.exists(path)) ? (JSON.parse(await $.fs.read(path)) as { typesafeEnv?: string }) : {}
  } catch {
    return {}
  }
}

async function readMemory($: EngineInterface): Promise<MemoryFile> {
  const path = `${await folder($)}/memory.md`
  const raw = (await $.fs.exists(path)) ? await $.fs.read(path) : ''
  return { path, raw, memory: parseMemory(raw) }
}

async function remember($: EngineInterface, section: 'Leave alone' | 'Notes', line: string) {
  const file = await readMemory($)
  await $.fs.write(file.path, addToMemory(file.raw, section, line))
}

async function forget($: EngineInterface, word: string) {
  const file = await readMemory($)
  const drop = `- ${word.trim().toLowerCase()}`
  await $.fs.write(file.path, file.raw.split(/\r?\n/).filter(l => l.trim().toLowerCase() !== drop).join('\n'))
}

/** Appends one line to the local log of checks and answers, the newest LOG_LINES and LOG_CHARS kept. */
async function log($: EngineInterface, entry: Record<string, unknown>) {
  const path = `${await folder($)}/log.jsonl`
  const lines = (await $.fs.exists(path)) ? (await $.fs.read(path)).split('\n').filter(Boolean) : []
  lines.push(JSON.stringify({ at: new Date(await $.clock.now()).toISOString(), ...entry }))
  const kept = lines.slice(-LOG_LINES)
  let size = kept.reduce((n, l) => n + l.length + 1, 0)
  while (size > LOG_CHARS && kept.length > 1) size -= kept.shift()!.length + 1
  await $.fs.write(path, kept.join('\n') + '\n')
}

/**
 * Checks `text` through the shared pipeline (the one the eval measures);
 * undefined when no model answered. Every change goes through applyFixes, so
 * protected spans and the words to leave alone are never changed.
 */
async function check($: EngineInterface, text: string, memory: Memory, typing: boolean, alongside = true): Promise<Checked | undefined> {
  const typesafe = await typesafeIo($)
  const io = {
    complete: (request: Parameters<EngineInterface['model']['complete']>[0]) => $.model.complete(request),
    now: () => $.clock.now(),
    wait: (ms: number) => new Promise<void>(done => void $.clock.after(ms, () => done())),
    speller,
    typesafe,
  }
  if (draftAnswers.size > 5000) draftAnswers = new Map()
  // Enter waits at most ENTER_HAIKU_MS for Haiku on a word Jev cannot fix: the fixes already shown are sent all the same.
  const result = await checkDraft(text, io, { memory, typing, config: { haikuAlongside: alongside }, jevAnswers: draftAnswers, ...(typing ? {} : { haikuWaitMs: ENTER_HAIKU_MS }) })
  const kind: CheckKind = !typing ? 'enter' : alongside ? 'pause' : 'word'
  later($, 'cost ledger', () => record($, kind, result.calls))
  // Haiku started alongside a check Jev settled: its answer goes unused, its cost is paid.
  void result.background?.then(b => later($, 'cost ledger', () => record($, null, b.calls, true))).catch(() => {})
  if (!result.answered) {
    const reasons = result.calls.map(c => (c.reply?.isAnswered ? 'ok' : (c.reply?.reason ?? c.error))).join(', ')
    $.ui.log(`spellfix: no answer (${reasons}) after ${result.ms}ms`, { to: 'debug' })
    return undefined
  }
  const d = dollars(checkTotals(kind, result.calls))
  later($, 'counts', () => bump($, { checked: 1, ms: result.ms, cost: d.jev + d.haiku }))
  return { text, fixed: result.fixed, fixes: result.fixes, edits: result.edits, ms: result.ms, by: result.by }
}

// What this session's checks cost today, written to its own day file
// (costs/<day>.<session>.json in the shared folder) a few seconds after a
// check and when the session ends. Each session writes only its own file.
let ledger: { day: string; path: string; totals: Totals; flush?: ReturnType<EngineInterface['clock']['after']> } | undefined
const FLUSH_MS = 5000

function localDay(ms: number) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Adds one check's calls (or, `kind` null, calls made outside a check's own count) to today's totals. */
async function record($: EngineInterface, kind: CheckKind | null, calls: readonly Call[], unused = false) {
  const more = checkTotals(kind, calls, { unused })
  const day = localDay(await $.clock.now())
  if (ledger?.day !== day) {
    if (ledger) await flushLedger($)
    const path = `${await folder($)}/costs/${day}.${await $.session.id()}.json`
    // After a reload the day file already holds this session's counts.
    let totals = addTotals(undefined, undefined)
    try {
      if (await $.fs.exists(path)) totals = addTotals(undefined, (JSON.parse(await $.fs.read(path)) as Partial<DayFile>).totals)
    } catch {}
    ledger = { day, path, totals }
  }
  ledger.totals = addTotals(ledger.totals, more)
  ledger.flush ??= $.clock.after(FLUSH_MS, () => void flushLedger($).catch(() => {}))
  if (kind !== null) return
  const d = dollars(more)
  await bump($, { cost: d.jev + d.haiku })
}

async function flushLedger($: EngineInterface) {
  if (!ledger) return
  ledger.flush?.cancel()
  ledger.flush = undefined
  const file: DayFile = { day: ledger.day, session: await $.session.id(), totals: ledger.totals }
  await $.fs.write(ledger.path, JSON.stringify(file))
}

/** `/spellfix cost`: every session's day files of the last 30 days, added up. */
async function costSummary($: EngineInterface) {
  await flushLedger($)
  const dir = `${await folder($)}/costs`
  const today = localDay(await $.clock.now())
  const since = localDay((await $.clock.now()) - 30 * 864e5)
  const files: Partial<DayFile>[] = []
  if (await $.fs.exists(dir)) {
    for (const entry of await $.fs.list(dir)) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.json') || entry.name.slice(0, 10) < since) continue
      try {
        files.push(JSON.parse(await $.fs.read(`${dir}/${entry.name}`)) as Partial<DayFile>)
      } catch {}
    }
  }
  return `Spelling check cost (every session and profile, from ${dir}):\n\n${summary(byDay(files), today)}`
}

// The TypeSafe key, for the Jev cascade, from the first of: the plugin's
// `typesafe_api_key` field, the command its `typesafe_key_command` field names
// (a password manager's, say), TYPESAFE_API_KEY, or the env file `/spellfix jev
// <file>` named (kept for this profile and in the shared settings, so every
// profile finds it). Looked up once a load, however many ask at once; never
// shown or logged. Without a key, Haiku checks every draft; `problem` says why
// the key command gave none (the key then comes from the next place, if any).
type FoundKey = { key: string | null; from?: string; problem?: string }
let typesafeKey: Promise<FoundKey> | undefined
// The lookup's answer once it has settled: a check never waits on a key command
// (a password manager asking to be unlocked) for more than KEY_WAIT_MS.
let foundKey: FoundKey | undefined
const KEY_WAIT_MS = 200
const readTypesafeKey = ($: EngineInterface) => (typesafeKey ??= findTypesafeKey($).then(f => (foundKey = f)))
async function findTypesafeKey($: EngineInterface): Promise<FoundKey> {
  if (configKey) return { key: configKey, from: 'the plugin setting' }
  const { key: commandKey, problem } = keyCommand ? await runKeyCommand($, keyCommand) : {}
  if (commandKey) return { key: commandKey, from: 'the key command' }
  const env = (await $.env.get('TYPESAFE_API_KEY'))?.trim()
  if (env) return { key: env, from: 'TYPESAFE_API_KEY', problem }
  for (const file of [await $.store.get('typesafeEnv'), (await sharedSettings($)).typesafeEnv]) {
    const key = typeof file === 'string' && (await $.fs.exists(file)) ? typesafeKeyIn(await $.fs.read(file)) : null
    if (key) return { key, from: file as string, problem }
  }
  return { key: null, problem }
}

/** Runs the key command, without a shell: the first line it prints is the key. What it prints is never shown or logged. */
async function runKeyCommand($: EngineInterface, command: string): Promise<{ key?: string; problem?: string }> {
  try {
    // A minute: long enough to unlock a password manager.
    const { exitCode, stdout, stderr } = await $.process.run(commandArgv(command), { timeoutMs: 60_000 })
    const key = stdout.split(/\r?\n/).map(l => l.trim()).find(Boolean)
    if (exitCode === 0 && key) return { key }
    const why = stderr.trim().split(/\r?\n/)[0]?.slice(0, 160)
    return { problem: `the key command ${exitCode === 0 ? 'printed nothing' : `exited ${exitCode}`}${why ? ` (${why})` : ''}` }
  } catch (err) {
    return { problem: `the key command did not run (${String(err).slice(0, 160)})` }
  }
}

// How Jev's requests are going. A key TypeSafe refuses (401, 403: wrong or
// revoked) turns Jev off for the session, with one toast; any other failure (a
// timeout, the network, no credit left, an overloaded service, a page that is
// not TypeSafe's) skips Jev for JEV_RETRY_MS. Either way Haiku checks alone
// meanwhile, so a check never waits on a service that is not answering. The
// failure is kept in the session's state, so a reload (a setting changed)
// keeps it, and names the key by a fingerprint, never the key.
const failure = atom({ plugin: 'spellfix', key: 'jevFailure' } as const, null as { key: string; status: 'down' | 'refused'; at: number; detail: string } | null)
// Jev's last answer this load, for /spellfix.
let lastAnswer: { at: number; ms: number } | undefined
// Jev answers in about a tenth of a second; past this, the check goes on without it.
const JEV_TIMEOUT_MS = 2000
const JEV_RETRY_MS = 60_000

/** A short fingerprint of a key: session state names a key without holding it. */
function fingerprint(key: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0
  return h.toString(36)
}

/** Jev's standing failure for `key`, if any. */
async function failureFor($: EngineInterface, key: string) {
  const f = await read($, failure)
  return f?.key === fingerprint(key) ? f : null
}

/** Starts Jev over (`/spellfix jev`): the key looked up again, any failure forgotten. */
async function resetJev($: EngineInterface) {
  typesafeKey = undefined
  foundKey = undefined
  lastAnswer = undefined
  await update($, failure, () => null)
}

/** Records a failed request. A refusal stands; overlapping refusals toast once. */
async function jevFailed($: EngineInterface, key: string, status: 'down' | 'refused', detail: string, at: number) {
  let refusedNow = false
  await update($, failure, f => {
    if (f?.key === fingerprint(key) && f.status === 'refused') return f
    refusedNow = status === 'refused'
    return { key: fingerprint(key), status, at, detail }
  })
  $.ui.log(`spellfix: Jev ${status} (${detail}); Haiku checks alone`, { to: 'debug' })
  if (refusedNow) $.ui.toast(`Spelling: TypeSafe refused the key (${detail}), so Haiku checks alone. /spellfix says more.`)
}

/** The TypeSafe request function for the checks, or undefined when Jev is off: no key, a refused key, or a failure within the last minute. */
async function typesafeIo($: EngineInterface) {
  const waited = new Promise<undefined>(resolve => $.clock.after(KEY_WAIT_MS, () => resolve(undefined)))
  const key = (foundKey ?? (await Promise.race([readTypesafeKey($), waited])))?.key
  if (!key) return undefined
  const before = await failureFor($, key)
  if (before && (before.status === 'refused' || (await $.clock.now()) - before.at < JEV_RETRY_MS)) return undefined
  return async (body: unknown): Promise<JevReply & { ms: number }> => {
    const startedAt = await $.clock.now()
    const fail = async (status: 'down' | 'refused', detail: string): Promise<never> => {
      await jevFailed($, key, status, detail, startedAt)
      throw new Error(`TypeSafe: ${detail}`)
    }
    const res = await $.http
      .fetch(TYPESAFE_URL, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), timeoutMs: JEV_TIMEOUT_MS })
      .catch((err: unknown) => fail('down', String(err)))
    if (!res.ok) return fail([401, 403].includes(res.status) ? 'refused' : 'down', `HTTP ${res.status}`)
    let reply: JevReply
    try {
      reply = JSON.parse(res.text) as JevReply
    } catch {
      return fail('down', 'a reply that is not JSON')
    }
    const ms = (await $.clock.now()) - startedAt
    lastAnswer = { at: startedAt, ms }
    // Answering again after a failure: the failure is forgotten.
    if (before) await update($, failure, f => (f?.key === fingerprint(key) && f.status === 'down' ? null : f))
    return { ...reply, ms }
  }
}

/** `/spellfix jev`: one small Jev request (about 150 tokens), so the status that follows says whether the key works. */
async function probeJev($: EngineInterface) {
  const io = await typesafeIo($)
  if (!io) return
  const reply = await io(jevRequest('ok', { screen: true, words: [] }))
  later($, 'cost ledger', () => record($, null, [{ step: 'jev', model: reply.model, ms: reply.ms, usage: reply.usage, requests: 1, asked: 1, reused: 0 }]))
}

const keyOf = (file: MemoryFile, text: string, note: string | null, typing: boolean) =>
  [file.raw, note ?? '', typing ? 'typing' : 'final', text].join('\u0000')

/**
 * The check of `text`, with the person's `note` for this message: the last one,
 * one under way, or a new one. `typing`: a draft still being typed (no end mark,
 * the unfinished last word left alone), as at a pause; Enter's check is not.
 */
function checkOnce($: EngineInterface, file: MemoryFile, text: string, note: string | null, typing = false, alongside = true) {
  const memory = note ? { ...file.memory, notes: [...file.memory.notes, `About this message, from the user: ${note}`] } : file.memory
  const key = keyOf(file, text, note, typing)
  if (last?.key === key) return Promise.resolve(last.result)
  const under = running.get(key)
  if (under) return under
  const started = check($, text, memory, typing, alongside).then(result => {
    last = { key, result }
    return result
  })
  running.set(key, started)
  void started.finally(() => running.delete(key))
  return started
}

/** The fixes of `result` the person has not ignored, as they land in `text`. */
function shownFixes(text: string, result: Checked, leaveAlone: readonly string[]): Suggestion[] {
  const offered = locate(text, result.edits).filter(f => !denied.has(pair(f)))
  return placed(text, offered, leaveAlone).map(e => e.fix)
}

/** `fresh` fixes, then the `earlier` ones still standing that fix a word `fresh` leaves alone, in draft order. */
function merged(text: string, fresh: readonly Suggestion[], earlier: readonly Suggestion[], leaveAlone: readonly string[]) {
  return [...new Set(placed(text, [...fresh, ...stillStanding(text, earlier, leaveAlone)], leaveAlone).map(e => e.fix))]
}

/** Turns the row's spinner while the row for `v` shows. */
function startSpinner($: EngineInterface, v: View) {
  if (rowShows(v)) spinner ??= $.clock.every(120, () => void update($, view, w => ({ ...w, frame: w.frame + 1 })))
}
function stopSpinner() {
  spinner?.cancel()
  spinner = undefined
}

/**
 * Checks `text` now, with the spinner in the row. When it settles the row says
 * what it found; if Enter is waiting on it and there is nothing to show, the
 * prompt is sent.
 */
async function runCheck($: EngineInterface, text: string, alongside = true) {
  pause?.cancel()
  pause = undefined
  const note = (await read($, view)).note
  // The spinner only for a check that takes a while: most answer in under a
  // tenth of a second. Fixes already shown stay, with the spinner beside them.
  const slow = $.clock.after(150, () => {
    void update($, view, (v): View => (v.stage === 'fixes' ? { ...v, busy: true } : { ...v, text, stage: 'checking' }))
      .then(v => startSpinner($, v))
      .catch(logFailure($, 'spinner'))
  })
  const file = await readMemory($)
  const startedAt = await $.clock.now()
  const cached = last?.key === keyOf(file, text, note, true)
  let result: Checked | undefined
  try {
    result = await checkOnce($, file, text, note, true, alongside)
  } finally {
    slow.cancel()
    if (!running.size && spinner) {
      stopSpinner()
      await setView($, { busy: false })
    }
  }
  const doneAt = await $.clock.now()
  // Where the wait goes: the check itself, and the time since the last keystroke (pause checks only).
  const entry = { kind: 'check', chars: text.length, ms: result?.ms ?? null, wallMs: doneAt - startedAt, sinceEditMs: doneAt - lastEditAt, by: result?.by ?? 'haiku', cached, answered: Boolean(result) }
  if (alongside) later($, 'log', () => log($, entry))
  // The draft moved on: its own check follows.
  if ((await $.prompt.read()).text !== text) return
  // Fixes found earlier stay while their word is still there, as typed: a
  // later check, with more of the sentence to go on, only adds to them.
  const shown = (await read($, view)).fixes
  const fixes = merged(text, result ? shownFixes(text, result, file.memory.leaveAlone) : [], shown, file.memory.leaveAlone)
  const stage: Stage = fixes.length ? 'fixes' : !result ? 'failed' : 'clean'
  await setView($, { text, stage, fixes, busy: false })
  await repaint($)
  if (stage === 'fixes') later($, 'counts', () => bump($, { flagged: 1 }))
}

/** Checks the draft once typing has paused, so the answer is ready before Enter. */
function checkWhenPaused($: EngineInterface, text: string) {
  pause?.cancel()
  pause = $.clock.after(PAUSE_MS, () => {
    void (async () => {
      if ((await $.prompt.read()).text === text) await runCheck($, text)
    })().catch(logFailure($, 'check while typing'))
  })
}

// In the box, nothing is inserted, so the draft never moves: each typo found
// is highlighted where it stands (dimmer while a newer check is due), and the
// note line is dim.
async function decorationsFor($: EngineInterface, text: string): Promise<PromptDecoration[]> {
  const v = await read($, view)
  if (v.stage === 'noting') {
    const at = text.indexOf(NOTE_SEP)
    return at < 0 ? [] : [{ start: at, end: text.length, color: 'suggestion', italic: true }]
  }
  if (!v.fixes.length || v.stage === 'ignored') return []
  const bg = v.stage === 'fixes' ? 'diffRemovedWord' : 'diffRemovedDimmed'
  return placed(text, v.fixes).map(ed => ({ start: ed.start, end: ed.end, backgroundColor: bg }))
}

/** Paints the box. All paint goes through $.prompt.paint, which replaces the mod's earlier paint, so marks never stack. */
async function repaint($: EngineInterface) {
  try {
    const { text } = await $.prompt.read()
    await $.prompt.paint({ text, decorations: await decorationsFor($, text) })
  } catch (err) {
    $.ui.log(`spellfix: paint failed: ${String(err)}`, { to: 'debug' })
  }
}

/**
 * What Claude reads beside a prompt sent with a note, and only then: what was
 * corrected, the note, and how to record it in the checker's memory.
 */
async function noteContext($: EngineInterface, fixes: readonly Suggestion[], note: string) {
  const path = `${await folder($)}/memory.md`
  return [
    fixes.length
      ? `The user's spelling checker corrected the message above before it was sent: ${describe(fixes)}.`
      : `The user's spelling checker found nothing to correct in the message above.`,
    `The user left this note for the checker: ${note}`,
    `If the note says how a word or name should be treated from now on, record it in ${path}: a word never to change as "- word" under "## Leave alone", any other guidance for the checker as "- ..." under "## Notes" (create the file with both headings if it is missing). Mention the spelling check only if it matters.`,
  ].join('\n')
}

/** What `/spellfix` says of Jev: where the key came from and how its requests are going, never the key. */
async function jevText($: EngineInterface) {
  const { key, from, problem } = await readTypesafeKey($)
  if (!key)
    return `Jev: off, ${problem ?? 'no TypeSafe key'}, so Haiku checks every draft. Give the key, or a command that prints it, at install or in /plugin; or set TYPESAFE_API_KEY; or use /spellfix jev <env file>.`
  const [f, now] = await Promise.all([failureFor($, key), $.clock.now()])
  const ago = (at: number) => `${Math.round((now - at) / 1000)}s ago`
  const how =
    f?.status === 'refused'
      ? `the key was refused (${f.detail}): Haiku checks alone until the key changes`
      : f
        ? `not answering (${f.detail}, ${ago(f.at)}): Haiku checks alone, Jev is tried again a minute after`
        : lastAnswer
          ? `answering (last request ${lastAnswer.ms}ms, ${ago(lastAnswer.at)})`
          : 'not asked yet'
  return `Jev: key from ${from}${problem ? ` (${problem})` : ''}; ${how}.`
}

async function statusText($: EngineInterface) {
  const [on, stats, file, jev] = await Promise.all([isOn($), readStats($), readMemory($), jevText($)])
  const avg = stats.checked ? Math.round(stats.ms / stats.checked) : 0
  const { leaveAlone, notes } = file.memory
  return [
    `Spelling check: ${on ? 'on' : 'off'} (Haiku ${MODEL}, effort ${EFFORT}); checks the draft as you type and on Enter.`,
    `Row above the prompt: ${row} (/spellfix row ${ROWS.join(' | ')}, or /config).`,
    jev,
    `Checked ${stats.checked}, flagged ${stats.flagged}: sent fixed ${stats.used}, ignored ${stats.kept}, with a note ${stats.noted}.`,
    `Average check ${avg}ms, total cost ${usd(stats.cost)} in this profile (/spellfix cost: every profile, by day).`,
    `Memory ${file.path}: ${leaveAlone.length} words left alone, ${notes.length} notes.`,
    `Usage: /spellfix ${VERBS.join(' | ')}`,
  ].join('\n')
}

/** `/spellfix row <mode>`: the plugin's own `row` field, as /config would change it (the module reloads with it). */
async function setRow($: EngineInterface, want: string) {
  if (!isRow(want)) return `The row is ${ROWS.join(', ')}, not "${want}".`
  const field = (await $.config.list()).find(r => /^spellfix(@[^.]+)?\.row$/.test(r.key))
  if (!field) return 'The row setting is not in /config in this session (is the plugin installed with its manifest?).'
  const { deny } = await $.config.set({ key: field.key, value: want })
  return deny ? `The row stays ${row}: ${deny}` : `Row above the prompt: ${want}.`
}

export const register: Register = (on, options) => {
  row = isRow(options.row) ? options.row : 'always'
  configKey = (typeof options.typesafe_api_key === 'string' && options.typesafe_api_key.trim()) || undefined
  keyCommand = (typeof options.typesafe_key_command === 'string' && options.typesafe_key_command.trim()) || undefined
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'spellfix',
      description: 'Spelling check: on or off; when the row shows; allow or forget a word; add a note; show memory or what it costs',
      argumentHint: `[${VERBS.join('|')}]`,
    })
    // An earlier version kept its progress in the status line.
    $.ui.status(undefined)
    // The dictionary and its word index are built a moment after start, not
    // during the first check (together over 100 ms on this thread).
    $.clock.after(1500, () => {
      suspects('warm up the speler with an unnown wordd qwertyuiopz', speller())
    })
    // The key is looked up now, so a key command (a password manager waiting to
    // be unlocked) runs at start, not during the first check.
    const found = isOn($).then(checking => (checking ? readTypesafeKey($) : undefined))
    found.catch(logFailure($, 'TypeSafe key'))
    // Without a key Haiku checks alone: the first session says once how to add
    // one, and a key command that failed says so in each session.
    $.clock.after(2500, () => {
      void (async () => {
        const f = await found
        if (!f || f.key) return
        if (f.problem) return $.ui.toast(`Spelling: ${f.problem}, so Haiku checks alone. /spellfix says more.`)
        if (await $.store.get('keyHintShown')) return
        await $.store.set('keyHintShown', true)
        $.ui.toast('Spelling check is on, using Claude Haiku. A TypeSafe key makes it faster and cheaper: /spellfix says how.')
      })().catch(logFailure($, 'key hint'))
    })
    // Words kept before the memory file existed move into it, once.
    const old = await $.store.get('allowed')
    if (Array.isArray(old) && old.length) {
      for (const word of old) if (typeof word === 'string') await remember($, 'Leave alone', word)
      await $.store.set('allowed', [])
    }
    return next(e)
  })

  // The day's counts are written before the session goes.
  on('session.end', async ($, e, next) => {
    await flushLedger($).catch(() => {})
    return next(e)
  })

  on('command.run', { command: 'spellfix' }, async ($, e) => {
    const [verb = '', ...rest] = e.args.trim().split(/\s+/)
    const words = rest.filter(Boolean)
    if (verb === 'on') {
      await $.store.set('mode', 'on')
    } else if (verb === 'off') {
      await $.store.set('mode', 'off')
    } else if (verb === 'allow' && words.length) {
      for (const word of words) await remember($, 'Leave alone', word)
    } else if (verb === 'forget' && words.length) {
      for (const word of words) await forget($, word)
    } else if (verb === 'note' && words.length) {
      await remember($, 'Notes', words.join(' '))
    } else if (verb === 'jev' && words.length) {
      // Where the TypeSafe key is: an env file holding TYPESAFE_API_KEY, kept
      // for every profile. The key itself is never shown or copied, and nothing
      // is kept unless the file is there and holds the key (a key typed here
      // in place of a path is not saved).
      const file = words.join(' ')
      if (!(await $.fs.exists(file))) return { text: `No file at that path, so nothing was saved. /spellfix jev takes the path of an env file holding TYPESAFE_API_KEY=..., not the key itself.` }
      if (!typesafeKeyIn(await $.fs.read(file))) return { text: `${file} has no TYPESAFE_API_KEY line, so nothing was saved.` }
      await $.store.set('typesafeEnv', file)
      await $.fs.write(`${await folder($)}/settings.json`, JSON.stringify({ ...(await sharedSettings($)), typesafeEnv: file }, null, 2))
      await resetJev($)
      await probeJev($).catch(() => {})
    } else if (verb === 'row') {
      return { text: await setRow($, words[0] ?? '') }
    } else if (verb === 'cost') {
      return { text: await costSummary($) }
    } else if (verb === 'memory') {
      const file = await readMemory($)
      return { text: `${file.path}\n\n${file.raw || MEMORY_TEMPLATE}` }
    } else if (verb !== '' && verb !== 'status') {
      return { text: `Unknown: ${verb}.\n${await statusText($)}` }
    }
    return { text: await statusText($) }
  })

  // One row above the prompt (as the `row` setting says: always there while the
  // check is on, only when it has fixes or a message, or never), laid out the
  // same in every state so nothing in it moves: a one-character sign (· not
  // checked yet, a spinner, ✓ clean, ● fixes), the word "spelling", what the
  // check found (the changed letters of each typo on red, of its fix on green),
  // and the keys, always starting at the same column.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    isWorking = e.props.isWorking
    if (e.props.hasSurvey || !(await isOn($))) return next(e)
    const v = await read($, view)
    if (!rowShows(v)) return next(e)
    const { look, say, keys } = rowWords(v)
    const { Text } = $.ui.resolve(e)
    const width = Math.max(40, e.props.bodyColumns - 1)
    const spinning = v.stage === 'checking' || (v.stage === 'fixes' && v.busy)
    const sign = spinning ? (FRAMES[v.frame % FRAMES.length] ?? '·') : look.sign
    const signColor = spinning ? 'suggestion' : look.color
    const lead = `${sign} spelling${v.note ? ' ✎' : '  '}  `
    const room = width - lead.length - KEYS_WIDTH - 2
    let middle: RenderChildren[] = []
    let used = 0
    if (v.stage === 'fixes') {
      // The same fix at several places shows once; as many as fit before the keys.
      const unique = distinct(v.fixes)
      for (const [i, f] of unique.entries()) {
        const size = f.wrong.length + f.right.length + 1 + (i ? 2 : 0)
        if (middle.length && used + size + 8 > room) {
          const more = `  +${unique.length - i} more`
          middle.push(<Text dimColor>{more}</Text>)
          used += more.length
          break
        }
        const d = letterDiff(f.wrong, f.right)
        middle.push(
          <Text key={`f${i}`}>
            {i ? '  ' : ''}
            <Text dimColor>{d.before}</Text>
            <Text backgroundColor="diffRemovedWord">{d.wrong}</Text>
            <Text dimColor>{d.after}</Text>
            <Text dimColor>→</Text>
            {d.before}
            <Text backgroundColor="diffAddedWord">{d.right}</Text>
            {d.after}
          </Text>,
        )
        used += size
      }
    } else {
      middle = say ? [<Text dimColor>{say}</Text>] : []
      used = say.length
    }
    const gap = ' '.repeat(Math.max(2, width - KEYS_WIDTH - lead.length - used))
    return (
      <Text wrap="truncate-end">
        <Text color={signColor} dimColor={!signColor}>
          {sign}
        </Text>
        <Text dimColor>{lead.slice(sign.length)}</Text>
        {middle}
        <Text dimColor>{gap + keys}</Text>
      </Text>
    )
  })

  // Keys at the prompt. Enter sends with the fixes the row shows, or, when the
  // check of this draft has not settled, checks it first. Tab, while fixes are
  // shown, opens a note for the checker; Esc ignores the fixes, or leaves the
  // note. Keys bound to something else (completing a path, a newline, stopping
  // a turn) do that.
  on('ui.key', { component: 'Prompt', key: ['return', 'tab', 'escape'] }, async ($, e, next) => {
    if (e.ctrl || e.meta || e.shift) return next(e)
    if (e.action?.startsWith('autocomplete:') || (e.key === 'return' && e.action !== 'chat:submit')) return next(e)
    const fail = logFailure($, e.key)
    const v = await read($, view)
    if (e.key === 'return') {
      if (v.stage === 'noting') {
        void checkWithNote($).catch(fail)
        return {}
      }
      // Enter always sends the person's own prompt; a check not yet settled finishes as it goes (prompt.submit).
      return next(e)
    }
    if (e.key === 'tab') {
      // With no row there is nowhere to show the note's keys: Tab stays Tab.
      if (v.stage !== 'fixes' || !rowShows(v)) return next(e)
      void startNote($).catch(fail)
      return {}
    }
    if (v.stage === 'noting') {
      void leaveNote($).catch(fail)
      return {}
    }
    if (v.stage === 'fixes' && !isWorking) {
      for (const f of v.fixes) denied.add(pair(f))
      await setView($, { stage: 'ignored' })
      void repaint($)
      later($, 'Esc', async () => {
        await bump($, { kept: 1 })
        await log($, { text: v.text, fixes: v.fixes, answer: 'ignored' })
      })
      return {}
    }
    return next(e)
  })

  // The hook only lets the edit land: a keystroke's hook has 50 ms, and a check
  // running on the same thread can take that. What follows the edit runs after.
  on('prompt.edit', async ($, e, next) => {
    const box = await next(e)
    // A "!" typed into the empty box that leaves it empty switched it to shell
    // mode, where nothing is checked; Backspace in the empty box leaves it.
    if (e.text === '' && box.text === '') shellMode = e.inputText === '!' || (shellMode && e.inputText !== '')
    $.clock.after(0, () => void afterEdit($, box.text).catch(logFailure($, 'edit')))
    return box
  })

  // The engine emptying the box (a shell command run, a prompt sent) ends shell mode.
  on('prompt.change', async ($, e, next) => {
    if (e.text === '') (shellMode = false), (draftAnswers = new Map())
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta || e.origin.kind !== 'composer') return next(e)
    const v = await read($, view)
    pause?.cancel()
    if (!isCheckable(e.text) || looksLikeShell(e.text) || !(await isOn($))) {
      await update($, view, () => IDLE)
      return next(e)
    }
    const context = async (fixes: readonly Suggestion[]) => (v.note ? [...(e.context ?? []), await noteContext($, fixes, v.note)] : e.context)
    // Fixes turned down (Esc): sent as typed, end mark included.
    if (v.text === e.text && (v.stage === 'ignored' || v.stage === 'failed')) {
      await update($, view, () => IDLE)
      // With no row, nothing said the check failed: the toast does.
      if (v.stage === 'failed' && !rowShows(v)) $.ui.toast('Spelling: no answer from the checker, sent as typed')
      later($, 'log', () => log($, { text: e.text, answer: `${v.stage}, sent as typed` }))
      return next({ ...e, context: await context([]) })
    }
    // Enter's check: the message is finished, so unlike the checks at pauses it
    // settles the end mark and the last word (Jev answers in about a tenth of a
    // second). The row's spinner shows while it runs; a fix the row did not
    // show, other than an end mark, is named in a toast.
    const file = await readMemory($)
    // The fixes the row showed are sent as shown: Enter is "send fixed".
    const shown = v.stage === 'fixes' ? stillStanding(e.text, v.fixes, file.memory.leaveAlone) : []
    startSpinner($, await setView($, { text: e.text, stage: 'checking', sendWhenDone: true }))
    let result: Checked | undefined
    try {
      result = await checkOnce($, file, e.text, v.text === e.text ? v.note : null, false)
    } finally {
      stopSpinner()
      await update($, view, () => IDLE)
    }
    if (!result && !shown.length) {
      $.ui.toast('Spelling: no answer from the checker in time, sent as typed')
      later($, 'log', () => log($, { text: e.text, answer: 'no answer' }))
      return next({ ...e, context: await context([]) })
    }
    // Enter's own fixes first (its fix of a word wins, such as a capital on top), then those shown.
    const edits = placed(e.text, merged(e.text, result ? shownFixes(e.text, result, file.memory.leaveAlone) : [], shown, file.memory.leaveAlone), file.memory.leaveAlone)
    const fixes = edits.map(ed => ({ wrong: e.text.slice(ed.start, ed.end), right: ed.right }))
    if (!fixes.length) {
      later($, 'log', () => log($, { text: e.text, answer: 'clean' }))
      return next({ ...e, context: await context([]) })
    }
    // Only a capital or a mark after the word (an end mark, a comma): applied on Enter without a toast.
    // Fixes no row showed were not seen before Enter: the toast names each.
    const seen = rowShows(v) ? shown : []
    const unseen = fixes.filter(f => !seen.some(s => s.wrong === f.wrong && (s.right === f.right || bare(f.right) === bare(s.right))) && !markOrCapitalOnly(f))
    if (unseen.length) $.ui.toast(`Spelling fixed: ${describe(unseen)}`)
    later($, 'Enter', async () => {
      await bump($, { used: 1, ...(shown.length ? {} : { flagged: 1 }), ...(v.note ? { noted: 1 } : {}) })
      await log($, { text: e.text, fixes, answer: shown.length ? 'sent fixed' : 'sent fixed on Enter', ...(v.note ? { note: v.note } : {}) })
    })
    return next({ ...e, text: withEdits(e.text, edits), context: await context(fixes) })
  })
}

/**
 * After an edit landed: the row's state follows the draft (fixes whose word is
 * still in it stay shown), a check is due once typing pauses, and the
 * box is repainted. A later edit's run supersedes this one's.
 */
async function afterEdit($: EngineInterface, text: string) {
  lastEditAt = await $.clock.now()
  if ((await $.prompt.read()).text !== text) return
  const v = await read($, view)
  if (v.stage === 'noting') {
    if (text.includes(NOTE_SEP)) return repaint($)
    // The note line was taken out: a plain draft again.
    await setView($, { stage: 'idle' })
  } else if (text === v.text) return repaint($)
  const checkable = isCheckable(text) && !shellMode && !looksLikeShell(text) && (await isOn($))
  // Fixes already found stay shown as typing goes on, while their word is still there.
  const kept = checkable ? stillStanding(text, v.fixes) : []
  await setView($, {
    text,
    // A clean draft stays marked clean while typing goes on (each finished word is checked at once).
    stage: !checkable ? 'idle' : kept.length ? 'fixes' : v.stage === 'clean' ? 'clean' : 'waiting',
    fixes: kept,
    note: text.trim() ? v.note : null,
    sendWhenDone: false,
  })
  if (checkable) {
    // A word just finished (a space or mark after a letter): Jev checks it at
    // once, with no Haiku alongside; the check after a pause still follows.
    if (/[\p{L}'][\s.,;:!?]$/u.test(text)) void runCheck($, text, false).catch(logFailure($, 'word check'))
    checkWhenPaused($, text)
  } else pause?.cancel()
  await repaint($)
}

/** Tab while fixes are shown: a line for the note goes under the prompt. */
async function startNote($: EngineInterface) {
  const v = await read($, view)
  await setView($, { stage: 'noting' })
  await $.prompt.fill({ text: v.text + NOTE_SEP + (v.note ?? '') })
  await repaint($)
}

/** Esc while writing a note: the note line goes, the fixes come back. */
async function leaveNote($: EngineInterface) {
  const v = await read($, view)
  await setView($, { stage: 'fixes' })
  await $.prompt.fill({ text: v.text })
  await repaint($)
}

/** Enter on a note: the note line goes, and the prompt is checked again with the note. */
async function checkWithNote($: EngineInterface) {
  const v = await read($, view)
  const { text } = await $.prompt.read()
  const at = text.indexOf(NOTE_SEP)
  const prompt = at >= 0 ? text.slice(0, at) : v.text
  const note = at >= 0 ? text.slice(at + NOTE_SEP.length).trim() : ''
  await setView($, { text: prompt, stage: 'checking', note: note || v.note })
  await $.prompt.fill({ text: prompt })
  await runCheck($, prompt)
}

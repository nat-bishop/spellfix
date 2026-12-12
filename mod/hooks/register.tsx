import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptDecoration, Register, RenderChildren } from 'claude-code'

import type { Stage, Suggestion, View } from '../types'

import { addToMemory, bare, describe, distinct, EFFORT, isCheckable, markOrCapitalOnly, MEMORY_TEMPLATE, MODEL, parseMemory, place, withEdits } from './core.mjs'
import type { Edit, Fix, Memory } from './core.mjs'
import { checkDraft, checkMessage } from './pipeline.mjs'
import { draftChecks, stillStanding as standing } from './draft.mjs'
import type { DraftCheck, DraftOpts } from './draft.mjs'
import { speller } from './speller.mjs'
import { addTotals, byDay, checkTotals, dollars, emptyTotals, summary, usd } from './ledger.mjs'
import type { CheckKind, DayFile, Totals } from './ledger.mjs'
import type { Call } from './pipeline.mjs'
import { given, typedDraft } from './typed.mjs'

// How long typing must pause before the draft is checked.
const PAUSE_MS = 700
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
// When the draft is checked (the manifest's `checks` field): whenever typing
// pauses and on Enter, or on Enter only (cheaper; Enter waits on the check).
const CHECKS = ['pauses', 'enter'] as const
type Checks = (typeof CHECKS)[number]
const isChecks = (v: unknown): v is Checks => (CHECKS as readonly unknown[]).includes(v)
let checksAt: Checks = 'pauses'
type Stats = {
  checked: number
  flagged: number
  used: number
  kept: number
  noted: number
  ms: number
  cost: number
}
const NO_STATS: Stats = { checked: 0, flagged: 0, used: 0, kept: 0, noted: 0, ms: 0, cost: 0 }

/** A finished check of one draft: the text it would send and where each change sits. */
type Checked = { text: string; fixed: string; fixes: Fix[]; edits: Edit[]; ms: number }
type MemoryFile = { path: string; raw: string; memory: Memory }

// The one source of what the row above the prompt shows, and of what Enter does.
const IDLE: View = { text: '', stage: 'idle', fixes: [], note: null, sendWhenDone: false, frame: 0 }
const view = atom({ plugin: 'spellfix', key: 'view' } as const, IDLE)
const setView = ($: EngineInterface, change: Partial<View>) => update($, view, v => ({ ...v, ...change }))

// Which characters of the draft were typed. Only those are checked: a paste, a
// program writing into the terminal, dictation or a recalled prompt is left as it came.
const drafts = typedDraft()
const hasTyped = (text: string) => drafts.maskOf(text).includes('t')
/** Where `fixes` land in `text`: never on what was not typed, nor on a word to leave alone. */
const placed = <F extends Suggestion>(text: string, fixes: readonly F[], leaveAlone: readonly string[] = []) => place(text, fixes, leaveAlone, given(drafts.maskOf(text)))

// Fixes the person ignored (Esc) this session: not offered again, never saved.
const denied = new Set<string>()
const pair = (f: Suggestion) => `${f.wrong.toLowerCase()}\u0000${f.right.toLowerCase()}`

/** draft.mjs's options for `text`: what was not typed, the memory's words, the fixes ignored. */
const draftOpts = (text: string, leaveAlone: readonly string[] = []): DraftOpts => ({ keep: given(drafts.maskOf(text)), leaveAlone, ignored: f => denied.has(pair(f)) })
/** The fixes already shown that still stand in `text` (draft.mjs). */
const stillStanding = (text: string, fixes: readonly Suggestion[], leaveAlone: readonly string[] = []) => standing(text, fixes, draftOpts(text, leaveAlone))

// The module's own state: a reload starts it over, which costs one check.
let pause: ReturnType<EngineInterface['clock']['after']> | undefined
let spinner: ReturnType<EngineInterface['clock']['every']> | undefined
// The draft's checks at pauses and on Enter (draft.mjs, as the eval runs them).
const checks = draftChecks()
// Whether a turn runs, as the row last heard: Esc then stops the turn, as ever.
let isWorking = false
// Whether the box is in shell mode ("!"), where nothing is checked.
let shellMode = false
// A draft that is plainly a shell command line, whatever the box's mode: a
// command first, with shell syntax after it (&&, a pipe, a flag, ~/, ./ or $).
const SHELL_START = /^\s*(cd|git|gh|npm|npx|pnpm|yarn|bun|node|deno|python3?|pip|uv|cargo|docker|kubectl|curl|wget|ls|cat|grep|rg|sed|awk|echo|rm|mv|cp|mkdir|chmod|ssh|scp|tar|claude)\s/
const looksLikeShell = (text: string) => SHELL_START.test(text) && /&&|\|\||\s\|\s|;\s|\s--?[a-zA-Z]|~\/|\.\/|\$[A-Za-z({]/.test(text)

const isOn = async ($: EngineInterface) => (await $.store.get('mode')) !== 'off'
// The /spellfix verbs, as its usage line and the command's hint list them.
const VERBS = ['on', 'off', `checks <${CHECKS.join('|')}>`, `row <${ROWS.join('|')}>`, 'allow <word>', 'forget <word>', 'note <text>', 'memory', 'cost']

/** A hook's failure, in the debug log. */
const logFailure = ($: EngineInterface, what: string) => (err: unknown) => $.ui.log(`spellfix: ${what} failed: ${String(err)}`, { to: 'debug' })

// Bookkeeping (the counts, the cost ledger) runs after what the person waits on, in order.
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

/**
 * Checks `text` through the shared pipeline (the one the eval measures);
 * undefined when Haiku did not answer. Every change goes through applyFixes, so
 * protected spans and the words to leave alone are never changed, nor is `keep`
 * (what was not typed). `run`: checkDraft, or checkMessage for a chat's message.
 */
async function check($: EngineInterface, text: string, opts: Omit<Parameters<DraftCheck<Checked>>[1], 'haikuReplies'> & { haikuReplies?: Map<string, unknown> }, run = checkDraft): Promise<Checked | undefined> {
  const io = {
    complete: (request: Parameters<EngineInterface['model']['complete']>[0]) => $.model.complete(request),
    now: () => $.clock.now(),
    speller,
  }
  const result = await run(text, io, opts)
  const kind: CheckKind = opts.typing ? 'pause' : 'enter'
  later($, 'cost ledger', () => record($, kind, result.calls))
  if (!result.answered) {
    const reasons = result.calls.map(c => (c.reply?.isAnswered ? 'ok' : c.reply?.reason)).join(', ')
    $.ui.log(`spellfix: no answer (${reasons}) after ${result.ms}ms`, { to: 'debug' })
    return undefined
  }
  later($, 'counts', () => bump($, { checked: 1, ms: result.ms, cost: dollars(checkTotals(kind, result.calls)) }))
  return { text, fixed: result.fixed, fixes: result.fixes, edits: result.edits, ms: result.ms }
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

/** Adds one check's calls to today's totals. */
async function record($: EngineInterface, kind: CheckKind, calls: readonly Call[]) {
  const day = localDay(await $.clock.now())
  if (ledger?.day !== day) {
    if (ledger) await flushLedger($)
    const path = `${await folder($)}/costs/${day}.${await $.session.id()}.json`
    // After a reload the day file already holds this session's counts.
    let totals = emptyTotals()
    try {
      if (await $.fs.exists(path)) totals = addTotals(undefined, (JSON.parse(await $.fs.read(path)) as Partial<DayFile>).totals)
    } catch {}
    ledger = { day, path, totals }
  }
  ledger.totals = addTotals(ledger.totals, checkTotals(kind, calls))
  ledger.flush ??= $.clock.after(FLUSH_MS, () => void flushLedger($).catch(() => {}))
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

/** The options of a draft's check: what was not typed, the memory with the person's `note` for this message, the fixes ignored. */
const checkOpts = (file: MemoryFile, text: string, note: string | null) => ({
  ...draftOpts(text, file.memory.leaveAlone),
  memory: note ? { ...file.memory, notes: [...file.memory.notes, `About this message, from the user: ${note}`] } : file.memory,
})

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
async function runCheck($: EngineInterface, text: string) {
  pause?.cancel()
  pause = undefined
  const note = (await read($, view)).note
  // The spinner only for a check that asks Haiku (about half a second), not one
  // answered from earlier checks. Fixes already shown stay, with the spinner beside them.
  const slow = $.clock.after(150, () => {
    void update($, view, (v): View => (v.stage === 'fixes' ? { ...v, busy: true } : { ...v, text, stage: 'checking' }))
      .then(v => startSpinner($, v))
      .catch(logFailure($, 'spinner'))
  })
  const file = await readMemory($)
  let checked: Awaited<ReturnType<typeof checks.pause<Checked>>>
  try {
    // The row is the latest check's answer; with none, what it showed still stands.
    checked = await checks.pause((t, o) => check($, t, o), text, (await read($, view)).fixes, checkOpts(file, text, note))
  } finally {
    slow.cancel()
    if (!checks.running && spinner) {
      stopSpinner()
      await setView($, { busy: false })
    }
  }
  // The draft moved on: its own check follows. A pause that asked nothing
  // leaves the row as typing left it (the fixes that still stand).
  if (checked.skipped || (await $.prompt.read()).text !== text) return
  const { result, fixes } = checked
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
    logFailure($, 'paint')(err)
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

async function statusText($: EngineInterface) {
  const [on, stats, file] = await Promise.all([isOn($), readStats($), readMemory($)])
  const avg = stats.checked ? Math.round(stats.ms / stats.checked) : 0
  const { leaveAlone, notes } = file.memory
  return [
    `Spelling check: ${on ? 'on' : 'off'} (Haiku ${MODEL}, effort ${EFFORT}).`,
    `${OPTIONS.checks.say(checksAt)} (/spellfix checks ${CHECKS.join(' | ')}, or /config).`,
    `${OPTIONS.row.say(row)} (/spellfix row ${ROWS.join(' | ')}, or /config).`,
    `Checked ${stats.checked}, flagged ${stats.flagged}: sent fixed ${stats.used}, ignored ${stats.kept}, with a note ${stats.noted}.`,
    `Average check ${avg}ms, total cost ${usd(stats.cost)} in this profile (/spellfix cost: every profile, by day).`,
    `Memory ${file.path}: ${leaveAlone.length} words left alone, ${notes.length} notes.`,
    `Usage: /spellfix ${VERBS.join(' | ')}`,
  ].join('\n')
}

// The plugin's own fields /spellfix sets: their values, and how each reads.
const OPTIONS = {
  checks: { values: CHECKS, now: () => checksAt, say: (v: string) => (v === 'enter' ? 'Checks the draft on Enter only' : 'Checks the draft when you pause and on Enter') },
  row: { values: ROWS, now: () => row, say: (v: string) => `Row above the prompt: ${v}` },
}

/** `/spellfix <name> <value>`: the plugin's own field, as /config would change it (the module reloads with it). */
async function setOption($: EngineInterface, name: keyof typeof OPTIONS, want: string) {
  const { values, now, say } = OPTIONS[name]
  if (!(values as readonly string[]).includes(want)) return `/spellfix ${name} takes ${values.join(', ')}, not "${want}".`
  const field = (await $.config.list()).find(r => new RegExp(`^spellfix(@[^.]+)?\\.${name}$`).test(r.key))
  if (!field) return `The ${name} setting is not in /config in this session (is the plugin installed with its manifest?).`
  const { deny } = await $.config.set({ key: field.key, value: want })
  return deny ? `${say(now())}, still: ${deny}` : `${say(want)}.`
}

export const register: Register = (on, options) => {
  row = isRow(options.row) ? options.row : 'always'
  checksAt = isChecks(options.checks) ? options.checks : 'pauses'
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'spellfix',
      description: 'Spelling check: on or off; at pauses or on Enter only; when the row shows; allow or forget a word; add a note; show memory or what it costs',
      argumentHint: `[${VERBS.join('|')}]`,
    })
    // An earlier version kept its progress in the status line.
    $.ui.status(undefined)
    // The dictionary is built a moment after start, not during the first check
    // (about a tenth of a second on this thread).
    $.clock.after(1500, () => void speller())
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
    } else if (verb === 'row' || verb === 'checks') {
      return { text: await setOption($, verb, words[0] ?? '') }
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
      later($, 'Esc', () => bump($, { kept: 1 }))
      return {}
    }
    return next(e)
  })

  // The hook only lets the edit land: a keystroke's hook has 50 ms, and a check
  // running on the same thread can take that. What follows the edit runs after.
  on('prompt.edit', async ($, e, next) => {
    const box = await next(e)
    drafts.edit(e, box.text)
    // A "!" typed into the empty box that leaves it empty switched it to shell
    // mode, where nothing is checked; Backspace in the empty box leaves it.
    if (e.text === '' && box.text === '') shellMode = e.inputText === '!' || (shellMode && e.inputText !== '')
    $.clock.after(0, () => void afterEdit($, box.text).catch(logFailure($, 'edit')))
    return box
  })

  // Every change of the box that is no edit of the person's. The engine emptying
  // it (a shell command run, a prompt sent) ends shell mode; what the draft's
  // checks found stays until the prompt it became is checked, which comes after.
  on('prompt.change', async ($, e, next) => {
    drafts.change(e.text)
    if (e.text === '') shellMode = false
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta) return next(e)
    if (e.origin.kind === 'sdk' && (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) === ORCA_CHAT) return next({ ...e, text: await fixedChatMessage($, e.text) })
    if (e.origin.kind !== 'composer') return next(e)
    const v = await read($, view)
    pause?.cancel()
    if (!isCheckable(e.text) || looksLikeShell(e.text) || !hasTyped(e.text) || !(await isOn($))) {
      await update($, view, () => IDLE)
      return next(e)
    }
    const context = async (fixes: readonly Suggestion[]) => (v.note ? [...(e.context ?? []), await noteContext($, fixes, v.note)] : e.context)
    // Fixes turned down (Esc): sent as typed, end mark included.
    if (v.text === e.text && (v.stage === 'ignored' || v.stage === 'failed')) {
      await update($, view, () => IDLE)
      // With no row, nothing said the check failed: the toast does.
      if (v.stage === 'failed' && !rowShows(v)) $.ui.toast('Spelling: no answer from the checker, sent as typed')
      return next({ ...e, context: await context([]) })
    }
    // Enter's check: the message is finished, so unlike the checks at pauses it
    // settles the end mark and the last word. The row's spinner shows while it
    // runs; a fix the row did not show, other than an end mark, is named in a toast.
    const file = await readMemory($)
    // The fixes the row showed are sent as shown: Enter is "send fixed".
    const shown = v.stage === 'fixes' ? stillStanding(e.text, v.fixes, file.memory.leaveAlone) : []
    startSpinner($, await setView($, { text: e.text, stage: 'checking', sendWhenDone: true }))
    let checked: Awaited<ReturnType<typeof checks.enter<Checked>>>
    try {
      // Enter's answer for the text sent; with none, the fixes the row showed.
      checked = await checks.enter((t, o) => check($, t, o), e.text, shown, checkOpts(file, e.text, v.text === e.text ? v.note : null))
    } finally {
      stopSpinner()
      await update($, view, () => IDLE)
    }
    if (!checked.result && !shown.length) {
      $.ui.toast('Spelling: no answer from the checker in time, sent as typed')
      return next({ ...e, context: await context([]) })
    }
    const edits = placed(e.text, checked.fixes, file.memory.leaveAlone)
    const fixes = edits.map(ed => ({ wrong: e.text.slice(ed.start, ed.end), right: ed.right }))
    if (!fixes.length) {
      return next({ ...e, context: await context([]) })
    }
    // Only a capital or a mark after the word (an end mark, a comma): applied on Enter without a toast.
    // Fixes no row showed were not seen before Enter: the toast names each.
    const seen = rowShows(v) ? shown : []
    const unseen = fixes.filter(f => !seen.some(s => s.wrong === f.wrong && (s.right === f.right || bare(f.right) === bare(s.right))) && !markOrCapitalOnly(f))
    if (unseen.length) $.ui.toast(`Spelling fixed: ${describe(unseen)}`)
    later($, 'Enter', () => bump($, { used: 1, ...(shown.length ? {} : { flagged: 1 }), ...(v.note ? { noted: 1 } : {}) }))
    return next({ ...e, text: withEdits(e.text, edits), context: await context(fixes) })
  })
}

// How Claude Code names itself in a session run by Orca's chat view. The chat
// has its own message box, so a message is seen only once it is sent: no marks
// in the box, no row. Other programs' messages (claude -p, an SDK script) are not checked.
const ORCA_CHAT = 'orca'

/** A message sent in Orca's chat, its typos fixed; as it came when no person wrote it, the check is off, or Haiku does not answer. */
async function fixedChatMessage($: EngineInterface, text: string) {
  if (!isCheckable(text) || looksLikeShell(text) || !(await isOn($))) return text
  const { memory } = await readMemory($)
  const result = await check($, text, { typing: false, keep: [], memory }, checkMessage)
  if (!result?.fixes.length) return text
  later($, 'chat', () => bump($, { used: 1, flagged: 1 }))
  return result.fixed
}

/**
 * After an edit landed: the row's state follows the draft (fixes whose word is
 * still in it stay shown), a check is due once typing pauses, and the
 * box is repainted. A later edit's run supersedes this one's.
 */
async function afterEdit($: EngineInterface, text: string) {
  if ((await $.prompt.read()).text !== text) return
  const v = await read($, view)
  if (v.stage === 'noting') {
    if (text.includes(NOTE_SEP)) return repaint($)
    // The note line was taken out: a plain draft again.
    await setView($, { stage: 'idle' })
  } else if (text === v.text) return repaint($)
  const checkable = isCheckable(text) && !shellMode && !looksLikeShell(text) && hasTyped(text) && (await isOn($))
  // Fixes already found stay shown as typing goes on, while their word is still there.
  const kept = checkable ? stillStanding(text, v.fixes) : []
  await setView($, {
    text,
    // A clean draft stays marked clean while typing goes on, until the pause check.
    stage: !checkable ? 'idle' : kept.length ? 'fixes' : v.stage === 'clean' ? 'clean' : 'waiting',
    fixes: kept,
    note: text.trim() ? v.note : null,
    sendWhenDone: false,
  })
  if (checkable && checksAt === 'pauses') checkWhenPaused($, text)
  else pause?.cancel()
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

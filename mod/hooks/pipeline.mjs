// One check of a draft, every approach behind CONFIG. The mod and the eval both
// call checkDraft, each with its own way to reach the models (`io`), so the eval
// measures exactly what the mod runs. No IO here beyond `io`.
import {
  applyFixes,
  EFFORT,
  MAX_TOKENS,
  MODEL,
  parseFixes,
  promptFor,
  SCHEMA,
  splitForCheck,
  systemFor,
  THINKING,
  TIMEOUT_MS,
  withEdits,
} from './core.mjs'
import { capitals, endOf, guessEnd } from './marks.mjs'

// The settings the mod ships with.
const SHIPPED = {
  // Sentences checked earlier in the draft keep their answers (opts.cache), and
  // only the rest is asked about: Enter after typing on waits on the new
  // sentences alone (round 17: the slowest tenth of those waits 1.1 s -> 0.6 s,
  // accuracy held).
  incremental: true,
  // A draft is checked in pieces of about this many characters, cut where a
  // paragraph, line or sentence ends, asked at once: Haiku thinks it over far
  // more often on a longer piece (round 17: the slowest tenth of checks 1.6 s ->
  // 1.3 s, accuracy held). null: core's (900).
  pieceChars: 250,
  // Drafts longer than this keep core's pieces: each piece is another chance of
  // a wrong change, which piles up on a very long draft. null: no limit.
  pieceUpTo: 2000,
  // While typing, leave an unfinished last word alone (Haiku completed it:
  // "scri" -> "script" while the person was still typing).
  ignorePartial: true,
  // The checking model, its effort and time limit; null: core's.
  model: null,
  effort: null,
  timeoutMs: null,
  // Haiku's reply to a request made word for word before in the same draft
  // (`opts.haikuReplies`): a pause's check, then Enter's on the unchanged
  // draft, is answered by it, or joins it while it runs.
  reuseHaiku: true,
  // Haiku is asked to answer at once. Haiku 5.5 thinks unless told not to, and
  // Claude Code (2.1.341) leaves `thinking: false` out of the request; the
  // answers it thinks about take three times as long.
  haste: false,
  // The end mark of a finished message is code's (marks guessEnd)
  // and Haiku's instructions leave end marks out: Haiku left the full stop off
  // most messages that needed one, and judging end marks made it think longer.
  endByCode: true,
  // Capitals at sentence starts and a lone "i" are code's too (marks capitals).
  capitals: true,
}
// An eval variant's changes to SHIPPED, written by eval/variant.mjs; empty in a release.
export const VARIANT = {}
export const CONFIG = { ...SHIPPED, ...VARIANT }

/** [start, end) of an unfinished last word: one typing has not moved past yet. */
function partialSpan(text) {
  if (/[\s.,;:!?)\]}"'’]$/.test(text)) return null
  const m = /\S+$/.exec(text)
  return m ? [m.index, m.index + m[0].length] : null
}

/** `text` in sentences, each with what follows it up to the next one. */
function sentences(text) {
  return text.match(/[^.!?\n]*(?:[.!?]+|\n+|$)[ \t]*/g)?.filter(Boolean) ?? [text]
}

/** `x` (anything with a start and an end) moved `by` characters. */
const moved = (x, by) => ({ ...x, start: x.start + by, end: x.end + by })

const HASTE = 'Answer straight away, without thinking it over: the person is waiting to send their message.'

const withBefore = (prompt, before) =>
  before
    ? `<before>\n${before}\n</before>\nThe text in <before> comes just before the message and was already checked: use it only to understand the message, and fix nothing in it.\n${prompt}`
    : prompt

/**
 * Checks `text`. `io.complete(request)` is a $.model.complete; `io.speller()` the
 * dictionary capitals need. `opts`: `memory` (parseMemory's), `config` (CONFIG by
 * default), `typing` (the draft is mid-typing), and two Maps kept between the
 * checks of one draft: `cache` (for `incremental`) and `haikuReplies` (for
 * `reuseHaiku`). Answers the changes and every call made, or `answered: false`
 * when Haiku did not answer.
 */
export async function checkDraft(text, io, opts = {}) {
  const config = { ...CONFIG, ...opts.config }
  const result = await checkHaiku(text, io, opts)
  if (!config.capitals || !io.speller || !result.answered) return result
  // Capitals by code, on top of the checker's own fixes (a capital on a fixed
  // word capitalises its fix): a lone "i" in every check, so it shows as a fix
  // while typing (never on the unfinished last word); a capital at a sentence
  // start only in a finished message.
  const edits = result.edits.map(e => ({ ...e, wrong: text.slice(e.start, e.end) }))
  const unfinished = opts.typing ? partialSpan(text) : null
  const shownNow = c => !opts.typing || (/^i('(m|ve|d|ll))?$/.test(c.wrong) && !(unfinished && c.end > unfinished[0]))
  const caps = capitals(text, io.speller(), edits).filter(c => shownNow(c) && !edits.some(e => e.start < c.end && e.end > c.start && !(e.start === c.start && e.end === c.end)))
  if (!caps.length) return result
  const merged = [...edits.filter(e => !caps.some(c => c.start === e.start && c.end === e.end)), ...caps].sort((a, b) => a.start - b.start)
  return { ...result, fixed: withEdits(text, merged), edits: merged.map(({ start, end, right }) => ({ start, end, right })), fixes: merged.map(({ wrong, right }) => ({ wrong, right })) }
}

/** Haiku's check of `text`, before capitals. */
async function checkHaiku(text, io, opts = {}) {
  const config = { ...CONFIG, ...opts.config }
  const memory = opts.memory ?? { leaveAlone: [], notes: [] }
  const calls = []
  const now = async () => (io.now ? await io.now() : Date.now())
  const style = { endRule: !config.endByCode }
  const system = config.haste ? `${systemFor(memory, style)}\n\n${HASTE}` : systemFor(memory, style)
  const ask = async (piece, before) => {
    const request = {
      model: config.model ?? MODEL,
      effort: config.effort ?? EFFORT,
      thinking: THINKING,
      // The instructions are the same on every call: cached, with the identity block before them.
      system: [{ text: system, cache: true }],
      prompt: withBefore(promptFor(piece), before),
      schema: SCHEMA,
      maxTokens: MAX_TOKENS,
      timeoutMs: config.timeoutMs ?? TIMEOUT_MS,
    }
    const known = config.reuseHaiku ? opts.haikuReplies : null
    const key = known && JSON.stringify([request.model, request.effort, system, request.prompt])
    const earlier = key && known.get(key)
    if (earlier) {
      // No call made: the wait is only for what is left of the earlier one.
      const askedAt = await now()
      const reply = await earlier
      return { ...reply, ms: (await now()) - askedAt }
    }
    const pending = io.complete(request)
    if (key) {
      known.set(key, pending)
      void pending.then(r => r.isAnswered || known.delete(key), () => known.delete(key))
    }
    const reply = await pending
    calls.push({ model: reply.model ?? config.model ?? MODEL, ms: reply.ms, usage: reply.usage, request, reply })
    return reply
  }

  // The pieces of text to send, each { start, end }; `follows` marks one
  // straight after text checked earlier in this draft (incremental).
  const size = config.pieceChars && !(config.pieceUpTo && text.length > config.pieceUpTo) ? config.pieceChars : undefined
  const piecesOf = (start, end) => {
    let at = start
    return splitForCheck(text.slice(start, end), size).map((p, i) => ({ start: at, end: (at += p.length), follows: i === 0 && start > 0 }))
  }
  const units = []
  for (let at = 0, i = 0, all = sentences(text); i < all.length; at += all[i].length, i++) units.push({ start: at, end: at + all[i].length })
  // A sentence's key: its text without trailing space, and what the user told the checker.
  const cacheKey = u => `${memory.leaveAlone.join(',')}\u0000${memory.notes.join('\n')}\u0000${text.slice(u.start, u.end).trimEnd()}`
  let reused = 0
  const cached = []
  let groups
  if (config.incremental) {
    // Sentences checked earlier in this draft keep their changes (opts.cache);
    // each run of the others is cut into pieces as a whole draft is.
    opts.cache ??= new Map()
    const runs = []
    let run = null
    for (const u of units) {
      const hit = opts.cache.get(cacheKey(u))
      if (!hit) {
        if (run) run.end = u.end
        else runs.push((run = { ...u }))
        continue
      }
      reused++
      cached.push(...hit.map(e => moved(e, u.start)))
      run = null
    }
    groups = runs.flatMap(r => piecesOf(r.start, r.end))
  } else groups = piecesOf(0, text.length)

  const startedAt = await now()
  const replies = await Promise.all(
    groups.map(g => ask(text.slice(g.start, g.end), g.follows ? sentences(text.slice(0, g.start)).slice(-2).join('') : '')),
  )
  const ended = await now()
  // Pieces are asked at once: the check takes as long as its slowest.
  const ms = Math.max(0, ...replies.map(r => r.ms ?? ended - startedAt))

  const edits = [...cached]
  groups.forEach((g, i) => {
    const reply = replies[i]
    const found = reply.isAnswered ? applyFixes(text.slice(g.start, g.end), parseFixes(reply.text), memory.leaveAlone).edits : []
    edits.push(...found.map(e => moved(e, g.start)))
    if (!config.incremental || !reply.isAnswered) return
    // Each whole sentence of an answered piece keeps its changes for the draft's next check.
    for (const u of units.filter(u => u.start >= g.start && u.end <= g.end)) {
      opts.cache.set(cacheKey(u), edits.filter(e => e.start >= u.start && e.end <= u.end).map(e => moved(e, -u.start)))
    }
  })
  if (groups.length && !replies.some(r => r.isAnswered)) return { text, fixed: text, fixes: [], edits: [], calls, ms, answered: false }

  // Mid-typing, a change to the unfinished last word is not shown.
  const partial = opts.typing && config.ignorePartial ? partialSpan(text) : null
  // Mid-typing the draft is not finished either: no end mark goes on its last
  // word (Haiku added "as." to "... surprises me, as", and the sentence went on).
  const lastEnd = text.trimEnd().length
  const addsEnd = e => opts.typing && e.end === lastEnd && /[.?!]$/.test(e.right) && !/[.?!]$/.test(text.slice(e.start, e.end))
  const kept = edits
    .filter(e => !partial || e.end <= partial[0] || e.start >= partial[1])
    .map(e => (addsEnd(e) ? { ...e, right: e.right.replace(/[.?!]+$/, '') } : e))
    .filter(e => e.right !== text.slice(e.start, e.end))
    .sort((a, b) => a.start - b.start)
  // endByCode: a finished message that stops without a mark gets code's, not Haiku's.
  if (config.endByCode && !opts.typing && !/[.?!]$/.test(text.trimEnd())) {
    const last = kept.find(e => e.end === lastEnd)
    if (last) last.right = last.right.replace(/[.?!]+$/, '')
    const mark = guessEnd(text)
    const at = mark && endOf(text)
    if (at) {
      if (last) last.right += mark
      else kept.push({ start: at.start, end: at.end, right: at.word + mark })
    }
    for (let i = kept.length - 1; i >= 0; i--) if (kept[i].right === text.slice(kept[i].start, kept[i].end)) kept.splice(i, 1)
    kept.sort((a, b) => a.start - b.start)
  }
  const fixes = kept.map(e => ({ wrong: text.slice(e.start, e.end), right: e.right }))
  return { text, fixed: withEdits(text, kept), fixes, edits: kept, calls, ms, answered: true, reusedSentences: reused }
}

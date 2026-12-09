// One check of a draft, every approach behind CONFIG. The mod and the eval both
// call checkDraft, each with its own way to reach the models (`io`), so the eval
// measures exactly what the mod runs. No IO here beyond `io`.
import {
  applyFixes,
  EFFORT,
  MAX_TOKENS,
  MODEL,
  overlapsAny,
  parseFixes,
  promptFor,
  protectedRanges,
  SCHEMA,
  splitForCheck,
  systemFor,
  THINKING,
  TIMEOUT_MS,
  withEdits,
} from './core.mjs'
import { capitals as jevCapitals, decide as jevDecide, endOf, guessEnd, request as jevCascadeRequest, spots as jevSpots, suspects as jevSuspects, THRESHOLDS } from './cascade.mjs'

// The settings the mod ships with.
const SHIPPED = {
  // 'jev': ask Jev first whether the draft has any mistake; Haiku only when it says yes.
  screener: 'none',
  screenAt: 0.5,
  // 'jev' | 'dictionary': flag words before Haiku and name them in its prompt.
  hints: 'none',
  hintAt: 0.5,
  // Haiku alone keeps the answers for sentences checked earlier in the draft
  // (opts.cache) and asks only about the rest: Enter after typing on waits on
  // the new sentences alone (round 17: the slowest tenth of those waits 1.1 s ->
  // 0.6 s, accuracy held). Alongside Jev, off.
  incremental: true,
  // Haiku alone checks a draft in pieces of about this many characters, cut where
  // a paragraph, line or sentence ends, asked at once: Haiku thinks it over far
  // more often on a longer piece (round 17: the slowest tenth of checks 1.6 s ->
  // 1.3 s, accuracy held). null: core's (900). Alongside Jev, core's.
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
  // Jev first (cascade.mjs), Haiku's answer used only when Jev is unsure;
  // needs io.speller and io.typesafe, else Haiku alone. `haikuAlongside`: Haiku
  // starts with Jev (a handed-over draft waits for the slower of the two) or
  // only once Jev is unsure (cheaper, slower).
  cascade: true,
  haikuAlongside: true,
  // Haiku's reply to a request made word for word before in the same draft
  // (`opts.haikuReplies`): a pause's check, then Enter's on the unchanged
  // draft, is answered by it, or joins it while it runs.
  reuseHaiku: true,
  // Haiku is asked to answer at once: Haiku 5.5 thinks before about a third
  // of its answers whatever `thinking` says, and those take three times as long.
  haste: false,
  // The end mark of a finished message Haiku checks is code's (cascade guessEnd)
  // and Haiku's instructions leave end marks out: Haiku left the full stop off
  // most messages that needed one, and judging end marks made it think longer.
  endByCode: true,
  marks: true,
  capitals: true,
}
// An eval variant's changes to SHIPPED, written by eval/variant.mjs; empty in a release.
export const VARIANT = {}
export const CONFIG = { ...SHIPPED, ...VARIANT }

export const JEV_MODEL = 'jev-1.14.0'
export const TYPESAFE_URL = 'https://api.typesafe.ai/v1/systemone'

/** The TypeSafe key an env file's text holds (`TYPESAFE_API_KEY=...`, quoted or not, `export` or not), or null. */
export function typesafeKeyIn(envText) {
  return /^\s*(?:export\s+)?TYPESAFE_API_KEY\s*=\s*["']?([^"'\s#]+)/m.exec(envText)?.[1] ?? null
}

/** A command line as the arguments it is run with (no shell): split at spaces outside "..." or '...'. */
export function commandArgv(command) {
  return [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(m => m[1] ?? m[2] ?? m[3])
}
// The longest piece of a draft one Jev request carries (one request holds at most ~100k tokens).
const JEV_CHUNK_CHARS = 3000

const MISTAKES =
  'a misspelled word, a contraction missing its apostrophe (dont, isnt, im, its for it is), ' +
  'a real word that is clearly the wrong word in its sentence (to late, i this, ny code), ' +
  'or a stray capital or misplaced space inside a word (THe, isNat)'
const NOT_MISTAKES =
  'Code, identifiers, file names, paths, URLs, commands, flags, ticket numbers, names of products, tools and projects, ' +
  'jargon, made-up words, acronyms and technical abbreviations (lol, repo, config), British or American spelling, grammar and punctuation are not spelling mistakes. ' +
  'The message is a draft being typed: its last word may be unfinished, which is not a mistake.'

/** The Jev request for `text`: the screener's question, a question per candidate word, or both. */
export function jevRequest(text, { screen, words }) {
  const questions = {}
  if (screen) {
    questions.has_mistake = {
      type: 'noul',
      instructions: `Does \`message\`, typed by a software developer to an AI coding assistant, contain a spelling mistake: ${MISTAKES}? ${NOT_MISTAKES}`,
    }
  }
  words.forEach((w, i) => {
    questions[`w${i}`] = {
      type: 'noul',
      instructions: `Is \`words[${i}]\` a spelling mistake as it is used in \`message\`: ${MISTAKES}? ${NOT_MISTAKES}`,
    }
  })
  return { model: JEV_MODEL, state: { message: text, ...(words.length ? { words } : {}) }, questions }
}

/** The distinct words of `text` worth asking about: letters in them, outside code and URLs. */
function candidateWords(text) {
  const ranges = protectedRanges(text)
  const seen = new Set()
  for (const m of text.matchAll(/\S+/g)) {
    if (overlapsAny(ranges, m.index, m.index + m[0].length)) continue
    const word = m[0].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}']+$/gu, '')
    if (/\p{L}/u.test(word)) seen.add(word)
  }
  return [...seen]
}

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

const withHints = (prompt, hints) =>
  hints.length
    ? `${prompt}\n<maybe_misspelled>\n${hints.join(', ')}\n</maybe_misspelled>\nA spell checker flagged the words in <maybe_misspelled>. Check them first; they are not always wrong, and it misses some.`
    : prompt

const withBefore = (prompt, before) =>
  before
    ? `<before>\n${before}\n</before>\nThe text in <before> comes just before the message and was already checked: use it only to understand the message, and fix nothing in it.\n${prompt}`
    : prompt

/**
 * Checks `text`. `io.complete(request)` is a $.model.complete; `io.typesafe(body)`
 * a System One request (needed only when CONFIG uses Jev); `io.unknownWords(words)`
 * the words a dictionary does not know (needed only for dictionary hints).
 * `opts`: `memory` (parseMemory's), `config` (CONFIG by default), `typing` (the
 * draft is mid-typing), `cache` (a Map kept between checks of one draft, for
 * `incremental`). Answers the changes and every call made, or `answered: false`
 * when no model answered.
 */
export async function checkDraft(text, io, opts = {}) {
  const config = { ...CONFIG, ...opts.config }
  const result = await checkCascade(text, io, opts)
  if (!config.capitals || !io.speller || !result.answered) return result
  // Capitals by code, on top of the checker's own fixes (a capital on a fixed
  // word capitalises its fix): a lone "i" in every check, so it shows as a fix
  // while typing (never on the unfinished last word); a capital at a sentence
  // start only in a finished message.
  const edits = result.edits.map(e => ({ ...e, wrong: text.slice(e.start, e.end) }))
  const unfinished = opts.typing ? partialSpan(text) : null
  const shownNow = c => !opts.typing || (/^i('(m|ve|d|ll))?$/.test(c.wrong) && !(unfinished && c.end > unfinished[0]))
  const caps = jevCapitals(text, io.speller(), edits).filter(c => shownNow(c) && !edits.some(e => e.start < c.end && e.end > c.start && !(e.start === c.start && e.end === c.end)))
  if (!caps.length) return result
  const merged = [...edits.filter(e => !caps.some(c => c.start === e.start && c.end === e.end)), ...caps].sort((a, b) => a.start - b.start)
  return { ...result, fixed: withEdits(text, merged), edits: merged.map(({ start, end, right }) => ({ start, end, right })), fixes: merged.map(({ wrong, right }) => ({ wrong, right })) }
}

/** The check of `text` before capitals: the Jev cascade, or Haiku alone. */
async function checkCascade(text, io, opts = {}) {
  const config = { ...CONFIG, ...opts.config }
  if (!config.cascade || !io.speller || !io.typesafe) return checkHaiku(text, io, opts)
  const memory = opts.memory ?? { leaveAlone: [], notes: [] }
  const now = async () => (io.now ? await io.now() : Date.now())
  const startedAt = await now()
  // Haiku beside Jev keeps core's pieces and asks about the whole draft (round 17 measured both on Haiku alone only).
  const besideJev = { ...opts, config: { ...opts.config, pieceChars: null, incremental: false } }
  let haiku = config.haikuAlongside ? checkHaiku(text, io, besideJev) : null
  haiku?.catch(() => {})
  let jev
  let sureCommas = []
  try {
    // Mid-typing, the word still being typed is not asked about (and no end mark is).
    const partial = opts.typing ? partialSpan(text) : null
    const all = jevSuspects(text, io.speller(), memory.leaveAlone).filter(s => !partial || s.end <= partial[0] || s.start >= partial[1])
    // Places a comma or full stop may be missing, asked about alongside the words.
    const allMarks = config.marks ? jevSpots(text).filter(p => !partial || p.end <= partial[0]) : []
    // A long draft goes to Jev in pieces asked at once (one request has a token
    // limit); suspects are found on the whole text, so a code block a cut splits
    // stays protected. Only the last piece is asked how the message ends.
    let offset = 0
    const asks = splitForCheck(text, JEV_CHUNK_CHARS).map((piece, i, pieces) => {
      const start = offset
      offset += piece.length
      const typing = Boolean(opts.typing) || i < pieces.length - 1
      const within = x => x.start >= start && x.end <= start + piece.length
      const sus = all.filter(within).map(x => moved(x, -start))
      const marks = allMarks.filter(within).map(x => moved(x, -start))
      return { piece, start, sus, marks, typing, body: jevCascadeRequest(piece, sus, { model: JEV_MODEL, notes: memory.notes, typing, marks }) }
    })
    // Nothing to ask in a piece (no suspect word, no end mark to choose): no Jev call; code's own fixes stand.
    // `opts.jevAnswers`, a Map kept across the checks of one draft: a question
    // asked word for word before is answered from it, and only new questions go
    // to Jev (none: no call). As the draft grows, most questions repeat.
    const known = opts.jevAnswers
    const keyOf = q => JSON.stringify(q)
    const ask = async body => {
      const entries = Object.entries(body.questions)
      const fresh = known ? entries.filter(([, q]) => !known.has(keyOf(q))) : entries
      if (!fresh.length) return { answers: {}, ms: 0, usage: { input_tokens: 0 }, reused: entries.length }
      const reply = await io.typesafe({ ...body, questions: Object.fromEntries(fresh) })
      if (known) for (const [id, q] of fresh) if (reply.answers?.[id]) known.set(keyOf(q), reply.answers[id])
      return { ...reply, sent: true, reused: entries.length - fresh.length }
    }
    const replies = (await Promise.all(asks.map(a => ask(a.body))))
      // Each piece's answers in full: the new ones and those reused.
      .map((r, i) => (known ? { ...r, answers: Object.fromEntries(Object.entries(asks[i].body.questions).map(([id, q]) => [id, r.answers?.[id] ?? known.get(keyOf(q))]).filter(([, a]) => a)) } : r))
    // The check's own time: finding suspects as well as Jev's answers.
    let ms = (await now()) - startedAt
    const answers = Object.assign({}, ...replies.map((r, i) => Object.fromEntries(Object.entries(r.answers ?? {}).map(([k, v]) => [asks.length > 1 ? `${i}.${k}` : k, v]))))
    // `requests`: calls Jev answered; `asked`: the questions of the check; `reused`: those answered from `opts.jevAnswers`.
    const requests = replies.filter(r => r.sent).length
    const asked = asks.reduce((n, a) => n + Object.keys(a.body.questions).length, 0)
    const reused = replies.reduce((n, r) => n + (r.reused ?? 0), 0)
    jev = { step: 'jev', model: replies.find(r => r.model)?.model ?? JEV_MODEL, ms, usage: { input_tokens: replies.reduce((n, r) => n + (r.usage?.input_tokens ?? 0), 0) }, answers, requests, asked, reused }
    // Commas Jev is sure of stand even if Haiku settles the draft.
    const hi = (config.cascadeAt ?? THRESHOLDS).hi
    sureCommas = asks.flatMap((a, i) => a.marks.filter((_, j) => (replies[i].answers?.[`p${j}`]?.noul ?? 0) >= hi).map(p => moved(p, a.start)))
    const decideAll = partial => {
      let found = []
      asks.forEach((a, i) => {
        const fixes = found && jevDecide(a.piece, a.sus, replies[i].answers ?? {}, config.cascadeAt ?? THRESHOLDS, { typing: a.typing, marks: a.marks, partial })
        found = fixes ? [...found, ...fixes.map(f => moved(f, a.start))] : null
      })
      return found
    }
    let found = decideAll(false)
    // `opts.haikuWaitMs`: how long a draft Jev cannot settle waits for Haiku
    // (started alongside); past it, Jev's sure fixes are the answer.
    if (!found && opts.haikuWaitMs !== undefined && haiku && io.wait) {
      const late = Symbol('late')
      if ((await Promise.race([haiku, io.wait(opts.haikuWaitMs).then(() => late)])) === late) {
        found = decideAll(true)
        // The wait for Haiku was part of the check's time.
        ms = (await now()) - startedAt
      }
    }
    if (found) {
      const edits = found.map(f => ({ start: f.start, end: f.end, right: f.right }))
      // `background`: the Haiku check still running, whose cost is paid all the same.
      return { text, fixed: withEdits(text, edits), fixes: found.map(f => ({ wrong: f.wrong, right: f.right })), edits, calls: [jev], ms, answered: true, by: 'jev', background: haiku ?? undefined }
    }
  } catch (err) {
    jev = { step: 'jev', model: JEV_MODEL, ms: (await now()) - startedAt, error: String(err) }
  }
  const h = await (haiku ?? checkHaiku(text, io, besideJev))
  const settled = { ...h, calls: [jev, ...h.calls], ms: haiku ? Math.max(jev.ms, h.ms) : jev.ms + h.ms, by: 'haiku' }
  if (!sureCommas.length || !h.answered) return settled
  // Jev's sure commas, on top of Haiku's fixes (a comma after a word Haiku fixed follows the fix).
  const edits = h.edits.map(e => ({ ...e }))
  for (const c of sureCommas) {
    const on = edits.find(e => e.start === c.start && e.end === c.end)
    if (on) on.right = on.right.endsWith(',') ? on.right : on.right + ','
    else if (!edits.some(e => e.start < c.end && e.end > c.start)) edits.push({ start: c.start, end: c.end, right: c.word + ',' })
  }
  edits.sort((a, b) => a.start - b.start)
  return { ...settled, fixed: withEdits(text, edits), edits, fixes: edits.map(e => ({ wrong: text.slice(e.start, e.end), right: e.right })) }
}

/** Haiku's check of `text`, every approach of CONFIG but the cascade. */
async function checkHaiku(text, io, opts = {}) {
  const config = { ...CONFIG, ...opts.config }
  const memory = opts.memory ?? { leaveAlone: [], notes: [] }
  const calls = []
  const now = async () => (io.now ? await io.now() : Date.now())
  // The draft's sequential stages, each as long as its slowest call.
  let ms = 0

  // Jev: one request with every question over the same message.
  let hints = []
  const wantScreen = config.screener === 'jev'
  const wantJevHints = config.hints === 'jev'
  if (wantScreen || wantJevHints) {
    const words = wantJevHints ? candidateWords(text) : []
    const startedAt = await now()
    let answers
    try {
      const reply = await io.typesafe(jevRequest(text, { screen: wantScreen, words }))
      answers = reply.answers ?? {}
      const took = reply.ms ?? (await now()) - startedAt
      calls.push({ step: 'jev', model: reply.model ?? JEV_MODEL, ms: took, usage: reply.usage, answers })
      ms += took
    } catch (err) {
      calls.push({ step: 'jev', model: JEV_MODEL, ms: (await now()) - startedAt, error: String(err) })
    }
    if (answers) {
      if (wantScreen && (answers.has_mistake?.noul ?? 1) < config.screenAt) {
        return { text, fixed: text, fixes: [], edits: [], calls, ms, answered: true, screened: true }
      }
      if (wantJevHints) hints = words.filter((_, i) => (answers[`w${i}`]?.noul ?? 0) >= config.hintAt)
    }
  }
  if (config.hints === 'dictionary') hints = io.unknownWords(candidateWords(text))

  const style = { endRule: !config.endByCode }
  const system = config.haste ? `${systemFor(memory, style)}\n\n${HASTE}` : systemFor(memory, style)
  const ask = async (piece, before) => {
    const request = {
      model: config.model ?? MODEL,
      effort: config.effort ?? EFFORT,
      thinking: THINKING,
      // The instructions are the same on every call: cached, with the identity block before them.
      system: [{ text: system, cache: true }],
      prompt: withBefore(withHints(promptFor(piece), hints.filter(h => piece.includes(h))), before),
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
    calls.push({ step: 'haiku', model: reply.model ?? config.model ?? MODEL, ms: reply.ms, usage: reply.usage, request, reply })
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
  ms += Math.max(0, ...replies.map(r => r.ms ?? ended - startedAt))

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
  return { text, fixed: withEdits(text, kept), fixes, edits: kept, calls, ms, answered: true, reusedSentences: reused, hints }
}

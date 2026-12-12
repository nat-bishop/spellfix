// One check of a draft. The mod and the eval both call checkDraft, each with its
// own way to reach the models (`io`), so the eval measures exactly what the mod
// runs. No IO here beyond `io`.
import {
  applyFixes,
  EFFORT,
  isByPerson,
  MAX_TOKENS,
  MODEL,
  overlapsAny,
  parseFixes,
  pastedRanges,
  codeAndQuotes,
  promptFor,
  protectedRanges,
  SCHEMA,
  splitForCheck,
  systemFor,
  THINKING,
  TIMEOUT_MS,
  withEdits,
  writerRequest,
} from './core.mjs'
import { capitals, endOf, guessEnd } from './marks.mjs'

// The settings the mod ships with.
const SHIPPED = {
  // A draft is checked in pieces of about this many characters, cut where a
  // paragraph, line or sentence ends, asked at once: Haiku thinks it over far
  // more often on a longer piece (round 17: the slowest tenth of checks 1.6 s ->
  // 1.3 s, accuracy held). null: core's (900).
  pieceChars: 250,
  // Drafts longer than this keep core's pieces: each piece is another chance of
  // a wrong change, which piles up on a very long draft. null: no limit.
  pieceUpTo: 2000,
  // At a pause, the last piece of such a draft is cut again into pieces of
  // about this many characters: it is the piece typing grows, so every pause
  // asks about it again. Enter asks about it whole (small pieces over-correct:
  // cut small on Enter too, long drafts got 3 wrong changes in 40, against 0).
  // A piece cut off it whose text was all in a piece asked before takes that
  // reply for its part (checkHaiku). null: the last piece as core cuts it.
  tailChars: 250,
  // A pause on such a draft asks again only once this many more characters
  // were typed since the last pause that asked; Enter asks about the rest
  // (draft.mjs). null: every pause asks.
  pauseGrowth: 250,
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

const withBefore = (prompt, before) =>
  before
    ? `<before>\n${before}\n</before>\nThe text in <before> comes just before the message and was already checked: use it only to understand the message, and fix nothing in it.\n${prompt}`
    : prompt

/**
 * Checks `text`. `io.complete(request)` is a $.model.complete; `io.speller()` the
 * dictionary capitals need. `opts`: `memory` (parseMemory's), `config` (CONFIG by
 * default), `typing` (the draft is mid-typing), `keep` ([start, end) of each
 * stretch to leave as it is: text not typed), and `haikuReplies`, a Map kept
 * between the checks of one draft. Answers the changes and every call made, or
 * `answered: false` when Haiku did not answer.
 */
export async function checkDraft(text, io, opts = {}) {
  const result = await checkHaiku(text, io, opts)
  if (!io.speller || !result.answered) return result
  // Capitals by code, on top of the checker's own fixes (a capital on a fixed
  // word capitalises its fix): a lone "i" in every check, so it shows as a fix
  // while typing (never on the unfinished last word); a capital at a sentence
  // start only in a finished message.
  const edits = result.edits.map(e => ({ ...e, wrong: text.slice(e.start, e.end) }))
  const unfinished = opts.typing ? partialSpan(text) : null
  const keep = opts.keep ?? []
  const shownNow = c => !opts.typing || (/^i('(m|ve|d|ll))?$/.test(c.wrong) && !(unfinished && c.end > unfinished[0]))
  const caps = capitals(text, io.speller(), edits).filter(c => shownNow(c) && !overlapsAny(keep, c.start, c.end) && !edits.some(e => e.start < c.end && e.end > c.start && !(e.start === c.start && e.end === c.end)))
  if (!caps.length) return result
  const merged = [...edits.filter(e => !caps.some(c => c.start === e.start && c.end === e.end)), ...caps].sort((a, b) => a.start - b.start)
  return { ...result, fixed: withEdits(text, merged), edits: merged.map(({ start, end, right }) => ({ start, end, right })), fixes: merged.map(({ wrong, right }) => ({ wrong, right })) }
}

/**
 * checkDraft for a whole message that may not be the person's own (a chat app
 * sends its own and other agents' the same way): who wrote it is asked beside the
 * check, and one no person wrote, as far as Haiku can say, is left as it came.
 */
export async function checkMessage(text, io, opts = {}) {
  const request = writerRequest(text)
  const [result, reply] = await Promise.all([checkDraft(text, io, opts), io.complete(request)])
  const asked = { ...result, calls: [...result.calls, { model: reply.model ?? request.model, ms: reply.ms, usage: reply.usage, request, reply }], ms: Math.max(result.ms, reply.ms ?? 0) }
  return isByPerson(reply) ? asked : { ...asked, fixed: text, fixes: [], edits: [] }
}

/** Haiku's check of `text`, before capitals. */
async function checkHaiku(text, io, opts = {}) {
  const config = { ...CONFIG, ...opts.config }
  const memory = opts.memory ?? { leaveAlone: [], notes: [] }
  const calls = []
  const now = async () => (io.now ? await io.now() : Date.now())
  const system = systemFor(memory)
  // Haiku's reply to a request made word for word before in the same draft
  // (`opts.haikuReplies`) answers it, or is joined while it runs. A pause's check
  // and Enter's cut the draft into the same pieces, so each asks only about the
  // pieces that changed (mostly the last), and Enter on a draft unchanged since a
  // pause waits on nothing. (Until 0.8.0 a pause asked only about the sentences
  // new since the last: on drafts of 4,000 to 14,500 characters that made 59
  // wrong changes per 100 drafts, against 0 with Enter's pieces.)
  const known = opts.haikuReplies
  const ask = async (piece, before) => {
    const request = {
      model: MODEL,
      effort: EFFORT,
      thinking: THINKING,
      // The instructions are the same on every call: cached, with the identity block before them.
      system: [{ text: system, cache: true }],
      prompt: withBefore(promptFor(piece), before),
      schema: SCHEMA,
      maxTokens: MAX_TOKENS,
      timeoutMs: TIMEOUT_MS,
    }
    const key = known && JSON.stringify([request.model, request.effort, system, request.prompt])
    const earlier = key && known.get(key)
    if (earlier) {
      // No call made: the wait is only for what is left of the earlier one.
      const askedAt = await now()
      const reply = await earlier.reply
      return { ...reply, ms: (await now()) - askedAt }
    }
    const part = known && seenWhole && !before && (await partOfEarlier(piece))
    if (part) return part
    const pending = io.complete(request)
    if (key) {
      known.set(key, { piece, reply: pending })
      void pending.then(r => r.isAnswered || known.delete(key), () => known.delete(key))
    }
    const reply = await pending
    calls.push({ model: reply.model ?? MODEL, ms: reply.ms, usage: reply.usage, request, reply })
    return reply
  }

  // The pieces of text to send, each { start, end }; `follows` marks the first
  // of a run that comes after text from elsewhere.
  const size = config.pieceChars && !(config.pieceUpTo && text.length > config.pieceUpTo) ? config.pieceChars : undefined
  // While a long draft is typed, its last piece is cut small (tailChars) and
  // grows until it is cut in two: its first half, all of it seen at the last
  // pause that asked, was then a new piece and asked again (a third of a long
  // draft's calls). Such a piece takes the earlier reply for its words instead;
  // Enter asks about its own pieces as before.
  const seenWhole = Boolean(opts.typing && !size && config.tailChars)
  /** Haiku's reply for `piece` from a piece asked earlier in the draft that holds all of it, word for word. */
  async function partOfEarlier(piece) {
    let found
    for (const e of known.values()) {
      const at = e.piece.length > piece.length ? e.piece.indexOf(piece) : -1
      const end = at + piece.length
      // Whole words only: the numbers carry over.
      if (at >= 0 && (at === 0 || /\s/.test(e.piece[at - 1])) && (end === e.piece.length || /\s/.test(e.piece[end]) || /\s$/.test(piece))) found = { e, at }
    }
    if (!found) return undefined
    const reply = await found.e.reply.catch(() => undefined)
    if (!reply?.isAnswered) return undefined
    const skip = (found.e.piece.slice(0, found.at).match(/\S+/g) ?? []).length
    const words = (piece.match(/\S+/g) ?? []).length
    const fixes = parseFixes(reply.text)
      .map(f => ({ n: f.at.n - skip, count: f.at.count, right: f.right }))
      .filter(f => f.n >= 1 && f.n + f.count - 1 <= words)
    return { isAnswered: true, text: JSON.stringify({ fixes: fixes.length ? fixes : null }), ms: 0, model: reply.model }
  }
  const piecesOf = (start, end, last) => {
    let pieces = splitForCheck(text.slice(start, end), size)
    if (last && !size && config.tailChars && opts.typing) pieces =[...pieces.slice(0, -1), ...splitForCheck(pieces.at(-1), config.tailChars)]
    let at = start
    return pieces.map((p, i) => ({ start: at, end: (at += p.length), follows: i === 0 && start > 0 }))
  }
  // Text that came from elsewhere (pastes, and what the caller says was not
  // typed), and text never changed (fenced code, lines quoted with ">"): a
  // sentence wholly inside it is not asked about; one partly inside is, for its
  // sense, and nothing in that part changes.
  const given = [...pastedRanges(text), ...codeAndQuotes(text), ...(opts.keep ?? [])]
  const isGiven = u => {
    // An empty line belongs to the text around it.
    const end = u.start + text.slice(u.start, u.end).trimEnd().length
    if (end === u.start) return given.some(([a, b]) => a <= u.start && b >= u.end)
    for (let at = u.start; at < end; ) {
      const range = given.find(([a, b]) => a <= at && b > at)
      if (range) at = range[1]
      else if (/\s/.test(text[at])) at++
      else return false
    }
    return true
  }
  /** The text before `end` without what came from elsewhere. */
  const ownBefore = end => {
    let out = ''
    for (let at = 0; at < end; ) {
      const next = given.filter(([a, b]) => b > at && a < end).sort((x, y) => x[0] - y[0])[0] ?? [end, end]
      out += text.slice(at, Math.max(at, next[0]))
      at = next[1]
    }
    return out
  }
  // Each run of typed sentences is cut into pieces.
  const runs = []
  for (let at = 0, all = sentences(text), i = 0; i < all.length; at += all[i].length, i++) {
    const u = { start: at, end: at + all[i].length }
    if (isGiven(u)) continue
    if (runs.at(-1)?.end === u.start) runs.at(-1).end = u.end
    else runs.push(u)
  }
  const typed = runs.filter(r => text.slice(r.start, r.end).trim())
  const groups = typed.flatMap((r, i) => piecesOf(r.start, r.end, i === typed.length - 1))

  const startedAt = await now()
  const replies = await Promise.all(
    groups.map(g => ask(text.slice(g.start, g.end), g.follows ? sentences(ownBefore(g.start)).slice(-2).join('') : '')),
  )
  const ended = await now()
  // Pieces are asked at once: the check takes as long as its slowest.
  const ms = Math.max(0, ...replies.map(r => r.ms ?? ended - startedAt))

  const edits = []
  groups.forEach((g, i) => {
    const reply = replies[i]
    // Protected text is judged below, on the whole text: a piece cut inside a
    // code block does not show where the block starts or ends.
    const found = reply.isAnswered ? applyFixes(text.slice(g.start, g.end), parseFixes(reply.text), memory.leaveAlone, []).edits : []
    edits.push(...found.map(e => moved(e, g.start)))
  })
  if (groups.length && !replies.some(r => r.isAnswered)) return { text, fixed: text, fixes: [], edits: [], calls, ms, answered: false }

  // Mid-typing, a change to the unfinished last word is not shown (Haiku
  // completed it: "scri" -> "script" while the person was still typing).
  const partial = opts.typing ? partialSpan(text) : null
  // Mid-typing the draft is not finished either: no end mark goes on its last
  // word (Haiku added "as." to "... surprises me, as", and the sentence went on).
  const lastEnd = text.trimEnd().length
  const addsEnd = e => opts.typing && e.end === lastEnd && /[.?!]$/.test(e.right) && !/[.?!]$/.test(text.slice(e.start, e.end))
  const kept = edits
    .filter(e => !partial || e.end <= partial[0] || e.start >= partial[1])
    .map(e => (addsEnd(e) ? { ...e, right: e.right.replace(/[.?!]+$/, '') } : e))
    .filter(e => e.right !== text.slice(e.start, e.end))
    .sort((a, b) => a.start - b.start)
  // A finished message that stops without a mark gets code's (marks guessEnd),
  // not Haiku's: its instructions leave end marks out (core).
  if (!opts.typing && !/[.?!]$/.test(text.trimEnd())) {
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
  const ranges = [...protectedRanges(text), ...given]
  for (let i = kept.length - 1; i >= 0; i--) if (overlapsAny(ranges, kept[i].start, kept[i].end)) kept.splice(i, 1)
  const fixes = kept.map(e => ({ wrong: text.slice(e.start, e.end), right: e.right }))
  return { text, fixed: withEdits(text, kept), fixes, edits: kept, calls, ms, answered: true }
}

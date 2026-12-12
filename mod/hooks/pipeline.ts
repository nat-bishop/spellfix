// One check of a draft. The mod and the eval both call checkDraft, each with its
// own way to reach the models (`io`), so the eval measures exactly what the mod
// runs. No IO here beyond `io`.
import type { ModelCompleteRequest, ModelCompleteResult } from 'claude-code'

import { applyFixes, checkRequest, givenRanges, isByPerson, overlapsAny, parseFixes, promptFor, protectedRanges, systemFor, withEdits, writerRequest } from './core'
import type { Edit, Memory, Range } from './core'

/** Haiku's reply; the eval's transport adds how long the call took. */
type Reply = ModelCompleteResult & { ms?: number }
/** What a check needs: $.model.complete, and a clock. */
export type CheckIo = { complete: (request: ModelCompleteRequest) => Promise<Reply>; now?: () => number | Promise<number> }
export type CheckOpts = { memory?: Memory; typing?: boolean; keep?: readonly Range[]; haikuReplies?: Map<string, Asked> }
/** One call to Haiku: the request sent and its reply. */
export type Call = { model: string; ms?: number; usage?: Extract<ModelCompleteResult, { isAnswered: true }>['usage']; request: ModelCompleteRequest; reply: Reply }
export type CheckResult = { text: string; fixed: string; fixes: { wrong: string; right: string }[]; edits: Edit[]; calls: Call[]; ms: number; answered: boolean }
/** A piece asked about in this draft, and Haiku's reply to it (pending while it runs). */
type Asked = { piece: string; reply: Promise<Reply> }
type Piece = { start: number; end: number; follows: boolean }

// How a draft is cut into pieces. The eval measures a variant by changing these
// (run-eval --config); a null switches that rule off.
export const CONFIG: { pieceChars: number | null; pieceUpTo: number | null; tailChars: number | null; pauseGrowth: number | null } = {
  // A draft is checked in pieces of about this many characters, cut where a
  // paragraph, line or sentence ends, asked at once: Haiku thinks it over far
  // more often on a longer piece (the slowest tenth of checks 1.6 s -> 1.3 s,
  // accuracy held). null: pieces of 900.
  pieceChars: 250,
  // Drafts longer than this are cut in pieces of 900: each piece is another
  // chance of a wrong change, which piles up on a very long draft. null: no limit.
  pieceUpTo: 2000,
  // At a pause, the last piece of such a draft is cut again into pieces of
  // about this many characters: it is the piece typing grows, so every pause
  // asks about it again. Enter asks about it whole (small pieces over-correct:
  // cut small on Enter too, long drafts got 3 wrong changes in 40, against 0).
  // A piece cut off it whose text was all in a piece asked before takes that
  // reply for its part (checkHaiku). null: the last piece as it is.
  tailChars: 250,
  // A pause on such a draft asks again only once this many more characters
  // were typed since the last pause that asked; Enter asks about the rest
  // (draft.mjs). null: every pause asks.
  pauseGrowth: 250,
}

/** `text` cut into contiguous pieces of about `size` characters, where a paragraph, line or sentence ends if it can. */
function splitForCheck(text: string, size = 900) {
  if (text.length <= size * 1.3) return [text]
  const pieces: string[] = []
  let start = 0
  while (text.length - start > size * 1.3) {
    const window = text.slice(start, start + size)
    // the last paragraph break, else line break, else sentence end, else space,
    // past a third of the way
    const cut = ['\n\n', '\n', '. ', '? ', '! ', ' ']
      .map(sep => window.lastIndexOf(sep) + sep.length)
      .find(i => i > size / 3)
    const end = cut ? start + cut : start + size
    pieces.push(text.slice(start, end))
    start = end
  }
  pieces.push(text.slice(start))
  return pieces
}

/** [start, end) of an unfinished last word: one typing has not moved past yet. */
function partialSpan(text: string): Range | null {
  if (/[\s.,;:!?)\]}"'’]$/.test(text)) return null
  const m = /\S+$/.exec(text)
  return m ? [m.index, m.index + m[0].length] : null
}

/** `text` in sentences, each with what follows it up to the next one. */
function sentences(text: string) {
  return text.match(/[^.!?\n]*(?:[.!?]+|\n+|$)[ \t]*/g)?.filter(Boolean) ?? [text]
}

const withBefore = (prompt: string, before: string) =>
  before
    ? `<before>\n${before}\n</before>\nThe text in <before> comes just before the message and was already checked: use it only to understand the message, and fix nothing in it.\n${prompt}`
    : prompt

/**
 * Checks `text`. `io.complete(request)` is a $.model.complete. `opts`: `memory`
 * (parseMemory's), `typing` (the draft is mid-typing), `keep` ([start, end) of
 * each stretch to leave as it is: text not typed), and `haikuReplies`, a Map
 * kept between the checks of one draft. Answers the changes and every call
 * made, or `answered: false` when Haiku did not answer.
 */
export async function checkDraft(text: string, io: CheckIo, opts: CheckOpts = {}): Promise<CheckResult> {
  const result = await checkHaiku(text, io, opts)
  if (!result.answered) return result
  // A lone "i" capitalised by code, on top of the checker's own fixes (a capital
  // on a fixed word capitalises its fix), never on the unfinished last word.
  const edits = result.edits.map(e => ({ ...e, wrong: text.slice(e.start, e.end) }))
  const unfinished = opts.typing ? partialSpan(text) : null
  const keep = opts.keep ?? []
  const caps = capitalI(text, edits).filter(
    c => !(unfinished && c.end > unfinished[0]) && !overlapsAny(keep, c.start, c.end) && !edits.some(e => e.start < c.end && e.end > c.start && !(e.start === c.start && e.end === c.end)),
  )
  if (!caps.length) return result
  const merged = [...edits.filter(e => !caps.some(c => c.start === e.start && c.end === e.end)), ...caps].sort((a, b) => a.start - b.start)
  return { ...result, fixed: withEdits(text, merged), edits: merged.map(({ start, end, right }) => ({ start, end, right })), fixes: merged.map(({ wrong, right }) => ({ wrong, right })) }
}

/**
 * checkDraft for a whole message that may not be the person's own (a chat app
 * sends its own and other agents' the same way): who wrote it is asked beside the
 * check, and one no person wrote, as far as Haiku can say, is left as it came.
 */
export async function checkMessage(text: string, io: CheckIo, opts: CheckOpts = {}): Promise<CheckResult> {
  const request = writerRequest(text)
  const [result, reply] = await Promise.all([checkDraft(text, io, opts), io.complete(request)])
  const asked: CheckResult = { ...result, calls: [...result.calls, { model: reply.model ?? request.model, ms: reply.ms, usage: 'usage' in reply ? reply.usage : undefined, request, reply }], ms: Math.max(result.ms, reply.ms ?? 0) }
  return isByPerson(reply) ? asked : { ...asked, fixed: text, fixes: [], edits: [] }
}

/** Haiku's check of `text`, before the capital on a lone "i". */
async function checkHaiku(text: string, io: CheckIo, opts: CheckOpts): Promise<CheckResult> {
  const memory = opts.memory ?? { leaveAlone: [], notes: [] }
  const calls: Call[] = []
  const now = async () => (io.now ? await io.now() : Date.now())
  const system = systemFor(memory)
  // Haiku's reply to a request made word for word before in the same draft
  // (`opts.haikuReplies`) answers it, or is joined while it runs. A pause's check
  // and Enter's cut the draft into the same pieces, so each asks only about the
  // pieces that changed (mostly the last), and Enter on a draft unchanged since a
  // pause waits on nothing.
  const known = opts.haikuReplies
  const ask = async (piece: string, before: string): Promise<Reply> => {
    const request = checkRequest(system, withBefore(promptFor(piece), before))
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
    calls.push({ model: reply.model ?? request.model, ms: reply.ms, usage: 'usage' in reply ? reply.usage : undefined, request, reply })
    return reply
  }

  // The pieces of text to send, each { start, end }; `follows` marks the first
  // of a run that comes after text from elsewhere.
  const size = CONFIG.pieceChars && !(CONFIG.pieceUpTo && text.length > CONFIG.pieceUpTo) ? CONFIG.pieceChars : undefined
  // While a long draft is typed, its last piece is cut small (tailChars) and
  // grows until it is cut in two: its first half, all of it seen at the last
  // pause that asked, was then a new piece and asked again (a third of a long
  // draft's calls). Such a piece takes the earlier reply for its words instead;
  // Enter asks about its own pieces as before.
  const seenWhole = Boolean(opts.typing && !size && CONFIG.tailChars)
  /** Haiku's reply for `piece` from a piece asked earlier in the draft that holds all of it, word for word. */
  async function partOfEarlier(piece: string): Promise<Reply | undefined> {
    let found: { e: Asked; at: number } | undefined
    for (const e of known!.values()) {
      const at = e.piece.length > piece.length ? e.piece.indexOf(piece) : -1
      const end = at + piece.length
      // Whole words only: the numbers carry over.
      if (at >= 0 && (at === 0 || /\s/.test(e.piece[at - 1]!)) && (end === e.piece.length || /\s/.test(e.piece[end]!) || /\s$/.test(piece))) found = { e, at }
    }
    if (!found) return undefined
    const reply = await found.e.reply.catch(() => undefined)
    if (!reply?.isAnswered) return undefined
    const skip = (found.e.piece.slice(0, found.at).match(/\S+/g) ?? []).length
    const words = (piece.match(/\S+/g) ?? []).length
    const fixes = parseFixes(reply.text)
      .map(f => ({ ...f, n: f.n - skip }))
      .filter(f => f.n >= 1 && f.n + f.count - 1 <= words)
    return { ...reply, text: JSON.stringify({ fixes: fixes.length ? fixes : null }), ms: 0 }
  }
  const piecesOf = (start: number, end: number, last: boolean): Piece[] => {
    let pieces = splitForCheck(text.slice(start, end), size)
    if (last && !size && CONFIG.tailChars && opts.typing) pieces = [...pieces.slice(0, -1), ...splitForCheck(pieces.at(-1)!, CONFIG.tailChars)]
    let at = start
    return pieces.map((p, i) => ({ start: at, end: (at += p.length), follows: i === 0 && start > 0 }))
  }
  // Text that came from elsewhere (pastes, and what the caller says was not
  // typed), and text never changed (fenced code, lines quoted with ">"): a
  // sentence wholly inside it is not asked about; one partly inside is, for its
  // sense, and nothing in that part changes.
  const given = [...givenRanges(text), ...(opts.keep ?? [])]
  const isGiven = (u: { start: number; end: number }) => {
    // An empty line belongs to the text around it.
    const end = u.start + text.slice(u.start, u.end).trimEnd().length
    if (end === u.start) return given.some(([a, b]) => a <= u.start && b >= u.end)
    for (let at = u.start; at < end; ) {
      const range = given.find(([a, b]) => a <= at && b > at)
      if (range) at = range[1]
      else if (/\s/.test(text[at]!)) at++
      else return false
    }
    return true
  }
  /** The text before `end` without what came from elsewhere. */
  const ownBefore = (end: number) => {
    let out = ''
    for (let at = 0; at < end; ) {
      const next = given.filter(([a, b]) => b > at && a < end).sort((x, y) => x[0] - y[0])[0] ?? [end, end]
      out += text.slice(at, Math.max(at, next[0]))
      at = next[1]
    }
    return out
  }
  // Each run of typed sentences is cut into pieces.
  const runs: { start: number; end: number }[] = []
  for (let at = 0, all = sentences(text), i = 0; i < all.length; at += all[i]!.length, i++) {
    const u = { start: at, end: at + all[i]!.length }
    if (isGiven(u)) continue
    if (runs.at(-1)?.end === u.start) runs.at(-1)!.end = u.end
    else runs.push(u)
  }
  const typed = runs.filter(r => text.slice(r.start, r.end).trim())
  const groups = typed.flatMap((r, i) => piecesOf(r.start, r.end, i === typed.length - 1))

  const startedAt = await now()
  const replies = await Promise.all(groups.map(g => ask(text.slice(g.start, g.end), g.follows ? sentences(ownBefore(g.start)).slice(-2).join('') : '')))
  const ended = await now()
  // Pieces are asked at once: the check takes as long as its slowest.
  const ms = Math.max(0, ...replies.map(r => r.ms ?? ended - startedAt))
  if (groups.length && !replies.some(r => r.isAnswered)) return { text, fixed: text, fixes: [], edits: [], calls, ms, answered: false }

  // Protected text is judged at the end, on the whole text: a piece cut inside a
  // code block does not show where the block starts or ends.
  const edits = groups.flatMap((g, i) =>
    replies[i]!.isAnswered ? applyFixes(text.slice(g.start, g.end), parseFixes(replies[i]!.text), memory.leaveAlone).map(e => ({ ...e, start: e.start + g.start, end: e.end + g.start })) : [],
  )
  // Mid-typing, a change to the unfinished last word is not shown (Haiku
  // completed it: "scri" -> "script" while the person was still typing).
  const partial = opts.typing ? partialSpan(text) : null
  // Mid-typing the draft is not finished either: no end mark goes on its last
  // word (Haiku added "as." to "... surprises me, as", and the sentence went on).
  const lastEnd = text.trimEnd().length
  const addsEnd = (e: Edit) => opts.typing && e.end === lastEnd && /[.?!]$/.test(e.right) && !/[.?!]$/.test(text.slice(e.start, e.end))
  const kept = edits.filter(e => !partial || e.end <= partial[0] || e.start >= partial[1]).map(e => (addsEnd(e) ? { ...e, right: e.right.replace(/[.?!]+$/, '') } : e))
  // A finished message that stops without a mark gets code's (guessEnd), not
  // Haiku's: its instructions leave end marks out (core).
  if (!opts.typing && !/[.?!]$/.test(text.trimEnd())) {
    const last = kept.find(e => e.end === lastEnd)
    if (last) last.right = last.right.replace(/[.?!]+$/, '')
    const mark = guessEnd(text)
    const at = mark && endOf(text)
    if (at) {
      if (last) last.right += mark
      else kept.push({ start: at.start, end: at.end, right: at.word + mark })
    }
  }
  const ranges = [...protectedRanges(text), ...given]
  const final = kept.filter(e => e.right !== text.slice(e.start, e.end) && !overlapsAny(ranges, e.start, e.end)).sort((a, b) => a.start - b.start)
  const fixes = final.map(e => ({ wrong: text.slice(e.start, e.end), right: e.right }))
  return { text, fixed: withEdits(text, final), fixes, edits: final, calls, ms, answered: true }
}

/**
 * Where a mark could end the message: the last word, when the message stops
 * without one, and its last line is prose (not a list item, heading, command
 * or code). Null when no mark goes there.
 */
function endOf(text: string) {
  const trimmed = text.trimEnd()
  const lastLine = trimmed.slice(trimmed.lastIndexOf('\n') + 1).trim()
  if (!lastLine || /[.?!:;,)\]}"'`…-]$/.test(trimmed)) return null
  if (/^([-*+>#|]|\d+[.)]\s)/.test(lastLine) || /^(npm|npx|git|gh|cd|ls|node|python|pnpm|yarn|cargo|go|make|docker|kubectl|curl)\b/.test(lastLine)) return null
  const m = /(\S+)$/.exec(trimmed)
  if (!m?.[1] || /[/\\_=<>{}()[\]#@$]|\w\.\w|\d/.test(m[1])) return null
  return { word: m[1], start: m.index, end: m.index + m[1].length }
}

// A last sentence opening with one of these asks, whatever follows (how does, any idea).
const WH = /^(how|what|why|which|who|whose|whom|whats|what's|hows|how's|wheres|where's|whys|any|anything|anyone)$/
// "when" and "where" ask only before an auxiliary (when does it run); "when I run it, it fails" is a statement.
const WHEN = /^(when|where)$/
// Auxiliaries ask only with their subject after them (can you, is the build);
// without one the subject was dropped (can't reproduce it, was working yesterday).
const AUX = /^(can|could|would|will|should|shall|is|are|was|were|do|does|did|have|has|had|may|might|am|(is|are|was|were|do|does|did|have|has|ca|wo|could|would|should)n'?t|cant|wont)$/
const SUBJECT = /^(you|u|ya|i|we|they|it|he|she|this|that|these|those|there|someone|anyone|everyone|anything|something|everything)$/
const DETERMINER = /^(the|a|an|my|your|our|their|his|her|its|all|some|each|every|both)$/

/**
 * The end mark code gives a finished message that stops without one, where a
 * mark could go (endOf): "?" when its last sentence asks (a question word, or
 * an auxiliary with its subject after it), else "."; none for a last sentence
 * of one or two words (a greeting, a name, a sign-off), or one that could be
 * either an instruction or a question (do the tests pass / do the migration).
 */
export function guessEnd(text: string) {
  if (!endOf(text)) return null
  const last = text.trimEnd().split(/(?<=[.?!])\s+|\n+/).filter(s => s.trim()).at(-1) ?? ''
  const words = last.trim().split(/\s+/).map(w => w.replace(/[^\p{L}']/gu, '').toLowerCase())
  if (words.length < 3) return null
  const [first = '', next = ''] = words
  if (WH.test(first)) return '?'
  if (WHEN.test(first)) return AUX.test(next) ? '?' : '.'
  if (!AUX.test(first)) return '.'
  if (SUBJECT.test(next)) return '?'
  // "do", "don't" and "have" also open instructions (do the migration, have a look).
  if (DETERMINER.test(next)) return /^(do|don'?t|have)$/.test(first) ? null : '?'
  return '.'
}

/**
 * A lone "i" (i, i'm, i've, i'll, i'd) that is no index in code, capitalised,
 * each `{ start, end, wrong, right }`. `fixes` are the changes already made: a
 * capital goes on top of a fix of the same word.
 */
function capitalI(text: string, fixes: readonly (Edit & { wrong: string })[] = []) {
  const ranges = protectedRanges(text)
  const out: (Edit & { wrong: string })[] = []
  for (const m of text.matchAll(/(?<=^|[\s"'(—-])i(?=('(m|ve|d|ll))?["',.;:!?)…—-]*(?:\s|$))(?!\s*[=+*<>])/gu)) {
    const start = m.index
    const end = start + 1 + (m[1]?.length ?? 0)
    if (overlapsAny(ranges, start, end)) continue
    const fixed = fixes.find(f => f.start === start && f.end === end)?.right ?? text.slice(start, end)
    // A fix to another word ("i" meant "if") stands as it is, not capitalised.
    if (!/^i('(m|ve|d|ll))?$/i.test(fixed)) continue
    out.push({ start, end, wrong: text.slice(start, end), right: 'I' + fixed.slice(1) })
  }
  return out
}

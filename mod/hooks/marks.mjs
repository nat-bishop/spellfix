// The marks and capitals code puts on a message, with no model call: the end mark
// of a finished one, the capital at a sentence start, and a lone "i". No IO here;
// the speller is handed in.
import { overlapsAny, protectedRanges } from './core.mjs'

/**
 * Where a mark could end the message: the last word, when the message stops
 * without one, and its last line is prose (not a list item, heading, command
 * or code). Null when no mark goes there.
 */
export function endOf(text) {
  const trimmed = text.trimEnd()
  const lastLine = trimmed.slice(trimmed.lastIndexOf('\n') + 1).trim()
  if (!lastLine || /[.?!:;,)\]}"'`…-]$/.test(trimmed)) return null
  if (/^([-*+>#|]|\d+[.)]\s)/.test(lastLine) || /^(npm|npx|git|gh|cd|ls|node|python|pnpm|yarn|cargo|go|make|docker|kubectl|curl)\b/.test(lastLine)) return null
  const m = /(\S+)$/.exec(trimmed)
  if (!m || /[/\\_=<>{}()[\]#@$]|\w\.\w|\d/.test(m[1])) return null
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
export function guessEnd(text) {
  if (!endOf(text)) return null
  const last = text.trimEnd().split(/(?<=[.?!])\s+|\n+/).filter(s => s.trim()).at(-1) ?? ''
  const words = last.trim().split(/\s+/).map(w => w.replace(/[^\p{L}']/gu, '').toLowerCase())
  if (words.length < 3) return null
  const [first, next] = words
  if (WH.test(first)) return '?'
  if (WHEN.test(first)) return AUX.test(next) ? '?' : '.'
  if (!AUX.test(first)) return '.'
  if (SUBJECT.test(next)) return '?'
  // "do", "don't" and "have" also open instructions (do the migration, have a look).
  if (DETERMINER.test(next)) return /^(do|don'?t|have)$/.test(first) ? null : '?'
  return '.'
}

// Command and tool names that open a line in lowercase on purpose.
const LOWERCASE_ON_PURPOSE = /^(git|gh|npm|npx|pnpm|yarn|bun|node|deno|cd|ls|cat|grep|rg|sed|awk|curl|wget|docker|kubectl|make|python|pip|uv|cargo|go|ssh|scp|tar|claude|vitest|tsc|eslint|prettier)$/

/**
 * Capitals a finished message is missing, each `{ start, end, wrong, right }`:
 * the first letter of the message, of each sentence after ". ", "? " or "! "
 * (not "..."), and of each paragraph (a line break alone starts no sentence:
 * text wrapped at a fixed width breaks in the middle of them; nor does a
 * paragraph after a code block or a paste that a sentence was left open for),
 * when that word is an ordinary dictionary word typed in lowercase (not code, a
 * path, a file, a command or a name the speller does not know), and a lone "i"
 * (i, i'm, i've, i'll, i'd) that is no index in code. `fixes` are the changes
 * already made: a capital goes on top of a fix of the same word.
 */
export function capitals(text, speller, fixes = []) {
  const ranges = protectedRanges(text)
  const out = []
  const at = (start, end) => fixes.find(f => f.start === start && f.end === end)
  /** Whether the text at `start` goes on with a sentence begun before a code block or a paste. */
  const goesOn = start => {
    const block = ranges.find(r => r[1] <= start && !text.slice(r[1], start).trim())
    const before = block ? text.slice(0, block[0]).trimEnd() : ''
    return before !== '' && !/[.?!:]["')]?$/.test(before)
  }
  for (const m of text.matchAll(/(^\s*|(?<!\.)[.?!]["')]?\s+|\n[ \t]*\n\s*)([a-z][a-z']*)(?=[,.;:!?)]*(?:\s|$))/g)) {
    const start = m.index + m[1].length
    const word = m[2]
    const end = start + word.length
    if (overlapsAny(ranges, start, end) || LOWERCASE_ON_PURPOSE.test(word) || goesOn(start)) continue
    // A list item, a heading or a quoted line keeps its own case.
    const line = text.slice(text.lastIndexOf('\n', start - 1) + 1, start)
    if (/^\s*([-*+>#|]|\d+[.)])/.test(line)) continue
    const fixed = at(start, end)?.right ?? word
    if (!/^[a-z]/.test(fixed) || !speller.correct(fixed.replace(/[^A-Za-z']/g, ''))) continue
    out.push({ start, end, wrong: word, right: fixed[0].toUpperCase() + fixed.slice(1) })
  }
  for (const m of text.matchAll(/(?<=^|[\s"'(\u2014-])i(?=('(m|ve|d|ll))?["',.;:!?)\u2026\u2014-]*(?:\s|$))(?!\s*[=+*<>])/gu)) {
    const start = m.index
    const end = start + 1 + (m[1]?.length ?? 0)
    if (overlapsAny(ranges, start, end) || out.some(c => c.start === start)) continue
    const fixed = at(start, end)?.right ?? text.slice(start, end)
    // A fix to another word ("i" meant "if") stands as it is, not capitalised.
    if (!/^i('(m|ve|d|ll))?$/i.test(fixed)) continue
    out.push({ start, end, wrong: text.slice(start, end), right: 'I' + fixed.slice(1) })
  }
  return out
}

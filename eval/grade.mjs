// Grades one spellfix output against a labelled case, word by word.
//
// A case carries `fixes` (required: [wrong, right | [right, ...]]) and `optional`
// pairs (fixing or not fixing them both pass). The grader builds every
// acceptable corrected text, diffs each against the original by words, and
// compares those edits with the edits the checker made:
//   found  - required edits the checker made
//   missed - required edits it did not make
//   false  - edits it made that no acceptable text has (a wrong change), except
//            a half fix: an edit inside a required fix it missed counts only as
//            that miss (simplifcation swe -> simplification swe)
// A lowercase "i" and its capital are treated alike throughout, and so is a
// capital starting a sentence. Text that must not change at all (an agent's
// message, a paste) is judged by `intact`, to the letter.

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function replaceWord(text, wrong, right) {
  const re = new RegExp(`(?<![\\p{L}\\p{N}_'’])${escape(wrong)}(?![\\p{L}\\p{N}_])`, 'gu')
  return text.replace(re, () => right)
}

// A capital starting a sentence (the text's first letter, or the first after
// ". ", "? ", "! " or an empty line) counts the same as its lowercase: the
// checker may add one or not.
export function normalize(text) {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/(?<![\p{L}\p{N}_'])i(?=('(m|ve|d|ll))?(?![\p{L}\p{N}_]))/gu, 'I')
    .replace(/(^\s*|[.?!]["')]?\s+|\n[ \t]*\n\s*)([A-Z])(?=[a-z'])/g, (_, before, letter) => before + letter.toLowerCase())
    .replace(/\s+/g, ' ')
    .trim()
}

const words = text => normalize(text).split(' ').filter(Boolean)

/** Word edits turning `a` into `b`: [{start, end, text}] over a's words, as keys. */
export function edits(a, b) {
  const x = words(a)
  const y = words(b)
  const n = x.length
  const m = y.length
  const lcs = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  const out = []
  let i = 0
  let j = 0
  let open = null
  const close = () => {
    if (open) out.push(`${open.start}-${i}:${y.slice(open.j, j).join(' ')}`)
    open = null
  }
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) {
      close()
      i++
      j++
    } else {
      if (!open) open = { start: i, j }
      if (j < m && (i >= n || lcs[i][j + 1] >= lcs[i + 1][j])) j++
      else i++
    }
  }
  close()
  return out
}

const span = key => key.slice(0, key.indexOf(':')).split('-').map(Number)
// Word spans [start, end) overlap; an insertion (start == end) overlaps at its position.
const overlaps = ([a, b], [c, d]) => (a === b || c === d ? a <= d && c <= b : a < d && c < b)

// Punctuation labels (optional on a case): `punct` [wrong, right] stretches that
// occur once in the text, required; `maybe`, the same, accepted either way;
// `end`, the mark the text must end with ("." | "?" | null), and `endMaybe`,
// any end accepted. They apply to the text as typed, before the word fixes.
const ENDS_IN_MARK = /[.?!:;)\]}"'`…]\s*$/
const withEnd = (text, mark) => (mark ? text.trimEnd() + mark : text)
const punctuate = (text, pairs) => pairs.reduce((t, [wrong, right]) => t.replace(wrong, right), text)

/** The texts as typed with their punctuation fixed: the required one first, then every accepted variant. */
function punctuated(c) {
  const required = withEnd(punctuate(c.text, c.punct ?? []), c.endMaybe ? null : c.end)
  let texts = [punctuate(c.text, c.punct ?? [])]
  for (const pair of c.maybe ?? []) texts = texts.flatMap(t => [t, punctuate(t, [pair])])
  const ends = c.endMaybe ? (ENDS_IN_MARK.test(c.text) ? [null] : [null, '.', '?']) : [c.end]
  texts = texts.flatMap(t => ends.map(e => withEnd(t, e)))
  return { required, texts: [required, ...texts.filter(t => t !== required)] }
}

/** Every acceptable corrected text, each with the keys of its required edits. */
function acceptable(c) {
  const marks = punctuated(c)
  let texts = [{ text: marks.required, required: true }]
  for (const [wrong, right] of c.fixes) {
    const rights = Array.isArray(right) ? right : [right]
    texts = texts.flatMap(t => rights.map(r => ({ ...t, text: replaceWord(t.text, wrong, r) })))
  }
  const requiredTexts = texts.map(t => t.text)
  // The accepted punctuation variants, each with the required word fixes.
  for (const variant of marks.texts.slice(1)) {
    let more = [variant]
    for (const [wrong, right] of c.fixes) {
      const rights = Array.isArray(right) ? right : [right]
      more = more.flatMap(t => rights.map(r => replaceWord(t, wrong, r)))
    }
    texts.push(...more.map(text => ({ text, required: false })))
  }
  for (const [wrong, right] of c.optional ?? []) {
    const rights = Array.isArray(right) ? right : [right]
    texts = texts.flatMap(t => [t, ...rights.map(r => ({ text: replaceWord(t.text, wrong, r), required: false }))])
    if (texts.length > 512) texts = texts.slice(0, 512)
  }
  const requiredKeys = new Set(requiredTexts.flatMap(t => edits(c.text, t)))
  // Where the required edits sit in the original's words. An optional fix next
  // to a required one diffs as one edit covering both, which is still required.
  const requiredSpans = [...requiredKeys].map(span)
  return { texts: texts.map(t => t.text), requiredKeys, requiredSpans }
}

/** Grades `out`, the text the checker would send, for case `c`. */
export function grade(c, out) {
  const { texts, requiredKeys, requiredSpans } = acceptable(c)
  const made = new Set(edits(c.text, out))
  let best = null
  for (const t of texts) {
    const gold = new Set(edits(c.text, t))
    const required = [...gold].filter(k => requiredKeys.has(k) || requiredSpans.some(s => overlaps(span(k), s)))
    const found = required.filter(k => made.has(k)).length
    const missed = required.length - found
    const missedSpans = required.filter(k => !made.has(k)).map(span)
    const wrong = [...made].filter(k => !gold.has(k) && !missedSpans.some(m => overlaps(span(k), m))).length
    const score = { found, missed, false_edits: wrong }
    if (!best || missed + wrong < best.missed + best.false_edits || (missed + wrong === best.missed + best.false_edits && found > best.found))
      best = score
  }
  return {
    exact: best.missed === 0 && best.false_edits === 0 ? 1 : 0,
    no_false_edit: best.false_edits === 0 ? 1 : 0,
    ...best,
  }
}

/** Whether every one of `given` (the stretches the person did not type) is in `out` letter for letter, in order. */
export function intact(given, out) {
  let at = 0
  for (const part of given) {
    const found = out.indexOf(part, at)
    if (found < 0) return 0
    at = found + part.length
  }
  return 1
}

/** The required-fix text for case `c` (its required punctuation, then the first alternative of each fix). */
export function oracle(c) {
  return c.fixes.reduce((t, [w, r]) => replaceWord(t, w, Array.isArray(r) ? r[0] : r), punctuated(c).required)
}

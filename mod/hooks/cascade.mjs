// Jev as the corrector, following TypeSafe's cookbooks (select instead of
// generate, a companion Noul, a cascade): code finds the suspicious words of a
// draft and proposes candidates for each; one Jev request asks, per word in its
// context, whether it is a mistake (Noul) and which candidate it should be
// (Choice), and how the message should end. decide() applies Jev's confident
// answers, or answers null when Jev is sure a word is wrong but has no fix for
// it: then the caller uses Haiku's answer. No IO here; the speller is handed in.
import { overlapsAny, protectedRanges } from './core.mjs'

// Contractions people type without the apostrophe; the bare form of some is a
// real word ("were", "well", "its"), so those are judged in context.
const CONTRACTIONS = ["don't", "can't", "won't", "isn't", "aren't", "wasn't", "weren't", "doesn't", "didn't", "hasn't", "haven't", "hadn't", "shouldn't", "wouldn't", "couldn't", "mustn't", "it's", "I'm", "I've", "I'll", "I'd", "you're", "you've", "you'll", "you'd", "we're", "we've", "we'll", "they're", "they've", "they'll", "there's", "that's", "what's", "who's", "where's", "here's", "let's", "he's", "she's", "she'll", "he'll", "one's", "how's"]
const BARE = new Map(CONTRACTIONS.map(c => [c.replace("'", '').toLowerCase(), c]))
const CONFUSIONS = [
  ['to', 'too', 'two'], ['then', 'than'], ['loose', 'lose'], ['affect', 'effect'], ['your', "you're"], ['there', 'their', "they're"],
  ['whose', "who's"], ['were', 'where', "we're"], ['of', 'off'], ['form', 'from'], ['now', 'not'], ['its', "it's"], ['quite', 'quiet'],
  ['accept', 'except'], ['breath', 'breathe'], ['lets', "let's"], ['weather', 'whether'], ['lead', 'led'], ['advice', 'advise'],
  ['peak', 'peek'], ['brake', 'break'], ['wont', "won't"], ['well', "we'll"], ['ill', "I'll"], ['im', "I'm"], ['a', 'an'], ['an', 'a'],
  ['if', 'of'], ['on', 'in'], ['use', 'used'], ['want', 'what'],
]
const CONFUSE = new Map()
for (const set of CONFUSIONS) for (const w of set) CONFUSE.set(w, [...new Set([...(CONFUSE.get(w) ?? []), ...set.filter(x => x !== w)])])
// Slips one way only: "ny" is a typo of "my", never the reverse.
// "then"/"than" typed for "that" (colors then goes to): a candidate only, "that" itself is not asked about.
for (const [from, to] of [['ny', 'my'], ['mi', 'my'], ['wan', 'want'], ['teh', 'the'], ['adn', 'and'], ['taht', 'that'], ['then', 'that'], ['than', 'that']])
  CONFUSE.set(from, [...new Set([...(CONFUSE.get(from) ?? []), to])])
// Text shorthand and casual spellings of ordinary words, one way. A dropped
// letter (workin, nothin) needs no entry: the dictionary offers the word.
// Other acronyms (lol, btw) and technical shortenings (repo, config) are not
// here: they stay as typed.
const SHORTHAND = [
  ['pls', 'please'], ['plz', 'please'], ['thx', 'thanks'], ['u', 'you'], ['ur', 'your'], ['ur', "you're"], ['gonna', 'going to'], ['wanna', 'want to'],
  ['kinda', 'kind of'], ['sorta', 'sort of'], ['tho', 'though'], ['thru', 'through'], ['cuz', 'because'], ['dunno', "don't know"], ['lemme', 'let me'], ['gimme', 'give me'], ['idk', "I don't know"], ['ty', 'thank you'],
]
// Asked about under their own policy (SHORT_TRUE): the general one leaves abbreviations alone.
const SHORT = new Map()
for (const [from, to] of SHORTHAND) SHORT.set(from, [...(SHORT.get(from) ?? []), to])
const SMALL = '(is|in|on|at|to|of|it|as|an|be|by|or|and|the|for|not|was|has)'
// A small word run into a capitalised word (isMerged).
const SMALL_MERGED = new RegExp(`^${SMALL}([A-Z][a-z]+)$`)

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'
// Per speller: its words of 4+ letters by first letter and length, built on first need.
const INDEX = new WeakMap()
function wordIndex(speller) {
  let index = INDEX.get(speller)
  if (index) return index
  index = new Map()
  for (const w of Object.keys(speller.data ?? {})) {
    if (w.length < 4 || /[^A-Za-z']/.test(w)) continue
    const key = w[0].toLowerCase() + w.length
    if (!index.has(key)) index.set(key, [])
    index.get(key).push(w)
  }
  INDEX.set(speller, index)
  return index
}
// Edits (insert, delete, change, swap neighbours) from a to b, or max + 1 once it is more.
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let before = null
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let low = i
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, before[j - 2] + 1)
      cur[j] = v
      low = Math.min(low, v)
    }
    if (low > max) return max + 1
    before = prev
    prev = cur
  }
  return prev[b.length]
}
/** Whether one edit (a letter swapped, added, dropped or changed, or a capital) makes `lower` a word. */
function oneEditAway(lower, speller) {
  if (speller.correct(lower[0].toUpperCase() + lower.slice(1))) return true
  for (let k = 0; k <= lower.length; k++) {
    if (k + 1 < lower.length && speller.correct(lower.slice(0, k) + lower[k + 1] + lower[k] + lower.slice(k + 2))) return true
    if (k < lower.length && lower.length > 2 && speller.correct(lower.slice(0, k) + lower.slice(k + 1))) return true
    for (const ch of LETTERS + "'") {
      if (speller.correct(lower.slice(0, k) + ch + lower.slice(k))) return true
      if (k < lower.length && ch !== lower[k] && speller.correct(lower.slice(0, k) + ch + lower.slice(k + 1))) return true
    }
  }
  return false
}

/**
 * The speller's suggestions for an unknown word. A word no single edit makes
 * right is mostly a name or jargon, where the speller's own search is slow
 * (20-250 ms a word) and finds nothing; for it, the dictionary words two edits
 * away with the same first letter, nearest length first.
 */
function suggestions(word, speller, memo) {
  const lower = word.toLowerCase()
  if (!memo.has(lower)) {
    let found
    if (!speller.data || lower.length < 6 || oneEditAway(lower, speller)) found = speller.suggest(word).slice(0, 4)
    else {
      found = []
      const index = wordIndex(speller)
      for (let len = lower.length - 2; len <= lower.length + 2; len++)
        for (const w of index.get(lower[0] + len) ?? []) if (distance(lower, w.toLowerCase(), 2) <= 2) found.push(w)
      found = found.sort((x, y) => Math.abs(x.length - lower.length) - Math.abs(y.length - lower.length)).slice(0, 4)
    }
    memo.set(lower, found)
  }
  return memo.get(lower)
}

const matchCase = (like, w) => (/^[A-Z]/.test(like) && !/^[A-Z]{2,}$/.test(like) ? w[0].toUpperCase() + w.slice(1) : w)

/**
 * The words of `text` worth asking about, each with its candidates and a
 * little context; words in `leaveAlone` and anything that looks like code,
 * a path, a name in quotes or an acronym are skipped.
 */
export function suspects(text, speller, leaveAlone = []) {
  const keep = new Set(leaveAlone.map(w => w.toLowerCase()))
  const ranges = protectedRanges(text)
  for (const m of text.matchAll(/\S+/g))
    if (/[/\\_=<>{}()[\]#@$]|\w\.\w|^-|\d/.test(m[0].replace(/[.,;:!?]+$/, ''))) ranges.push([m.index, m.index + m[0].length])
  for (const m of text.matchAll(/(^|[\s(])(["“])[^"“”\n]{1,200}?["”](?=[\s.,;:!?)]|$)/g)) ranges.push([m.index, m.index + m[0].length])
  for (const m of text.matchAll(/(^|[\s(])'[^'\s][^'\n]{0,80}?'(?=[\s.,;:!?)]|$)/g)) ranges.push([m.index, m.index + m[0].length])
  const tokens = [...text.matchAll(/[\p{L}][\p{L}'’]*/gu)].map(m => ({ word: m[0].replace(/[’]/g, "'").replace(/'$/, ''), start: m.index }))
  const out = []
  const memo = new Map()
  tokens.forEach((t, i) => {
    const end = t.start + t.word.length
    if (overlapsAny(ranges, t.start, end)) return
    const lower = t.word.toLowerCase()
    if (keep.has(lower)) return
    // camelCase that is not a small word run into the next (isMerged) reads as an identifier.
    if (/^[a-z]+([A-Z][a-z0-9]+)+$/.test(t.word) && !SMALL_MERGED.test(t.word)) return
    // ALL CAPS words are acronyms or shouting, not misspellings.
    const shouting = /^[A-Z]{2,}$/.test(t.word)
    const cands = new Set()
    let why = ''
    if (SHORT.has(lower)) (SHORT.get(lower).forEach(c => cands.add(matchCase(t.word, c))), (why = 'shorthand'))
    if (BARE.has(lower) && !t.word.includes("'")) (cands.add(matchCase(t.word, BARE.get(lower))), (why ||= 'apostrophe'))
    if (CONFUSE.has(lower)) (CONFUSE.get(lower).forEach(c => cands.add(matchCase(t.word, c))), (why ||= 'confusion'))
    // Two words run together with a capital between (isMerged), where the first is a small word.
    const camel = SMALL_MERGED.exec(t.word)
    if (camel && speller.correct(camel[2].toLowerCase())) (cands.add(`${camel[1]} ${camel[2].toLowerCase()}`), (why ||= 'caps'))
    // Capitals where no capital belongs (THe, fiX, oLD, NAMe, hWLLO): judged lowercased.
    const oddCaps = !camel && /[A-Z]/.test(t.word.slice(1)) && !/^[A-Z]+$/.test(t.word) && !/^[A-Z]?[a-z]+([A-Z][a-z]+)+$/.test(t.word)
    if (oddCaps) {
      why ||= 'caps'
      if (speller.correct(lower)) (cands.add(lower), cands.add(lower[0].toUpperCase() + lower.slice(1)))
    }
    // Shorthand is offered its own expansions only: the dictionary's near words (tho: the, thou) split Jev's pick.
    if (why !== 'shorthand' && !shouting && !speller.correct(t.word) && !speller.correct(lower) && !camel) {
      // Swapped neighbours first (teh, wiht): the dictionary's own suggestions miss them.
      for (let k = 0; k + 1 < lower.length; k++) {
        const swapped = lower.slice(0, k) + lower[k + 1] + lower[k] + lower.slice(k + 2)
        if (speller.correct(swapped)) cands.add(matchCase(t.word, swapped))
      }
      for (const s of suggestions(oddCaps ? lower : t.word, speller, memo)) cands.add(s)
      // One letter added or dropped (nam, chea, seperatly).
      if (lower.length <= 12)
        for (let k = 0; k <= lower.length; k++)
          for (const ch of LETTERS) {
            const added = lower.slice(0, k) + ch + lower.slice(k)
            if (speller.correct(added)) cands.add(matchCase(t.word, added))
          }
      for (let k = 0; k < lower.length; k++) {
        const dropped = lower.slice(0, k) + lower.slice(k + 1)
        if (dropped.length > 1 && speller.correct(dropped)) cands.add(matchCase(t.word, dropped))
      }
      why ||= 'unknown'
    }
    if (!why) return
    const ctx = tokens.slice(Math.max(0, i - 4), i + 5).map(x => (x === t ? `[${x.word}]` : x.word)).join(' ')
    out.push({ word: t.word, start: t.start, end, why, cands: [...cands].filter(c => c !== t.word).slice(0, 8), ctx })
  })
  return out
}

/**
 * Where a mark could end the message: the last word, when the message stops
 * without one, and its last line is prose (not a list item, heading, command
 * or code). Null when there is nothing to ask.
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

/** Doubled commas and semicolons (",,") in prose: fixed by code, no question needed. */
function doubledMarks(text) {
  const ranges = protectedRanges(text)
  const out = []
  for (const m of text.matchAll(/(\S*?)([,;])\2+(?=\s|$)/g)) {
    const start = m.index
    const end = start + m[0].length
    if (overlapsAny(ranges, start, end)) continue
    out.push({ start, end, wrong: m[0], right: m[1] + m[2] })
  }
  return out
}

// Words that, opening a sentence, stand apart from it and take a comma (hello,
// my name is; ok, let's; thanks, that worked). Not words that lead into the
// sentence (so, also, well, actually): asked about, Jev too often wanted one.
const OPENERS = new Set(['hello', 'hi', 'hey', 'thanks', 'ok', 'okay', 'yes', 'yeah', 'yep', 'no', 'nah', 'nope', 'oh', 'sorry', 'um', 'uh', 'uhh', 'alright', 'sure'])
// A next word that carries the opener's phrase on: no comma (thanks for, ok to, no way, no more).
const CARRIES_ON = /^(for|to|way|more|longer|one|problem|need|matter|about|thing)$/i
const CODE_LIKE = /[/\\_=<>{}()[\]#@$`]|\w\.\w|\d/
const MAX_SPOTS = 10

/**
 * Places where a comma may be missing, each a yes/no question for Jev: after a
 * word that opens a sentence and stands apart from it (hello, ok, thanks).
 * Code, quoted lines and lists are skipped. (Asking about missing full stops
 * between run-on sentences was tried: Jev added them where none belonged.)
 */
export function spots(text) {
  const ranges = protectedRanges(text)
  const words = [...text.matchAll(/\S+/g)].map(m => ({ raw: m[0], start: m.index, end: m.index + m[0].length, word: m[0].replace(/^[("'“]+/, '') }))
  const ctxAt = i => `${words.slice(Math.max(0, i - 5), i + 1).map(w => w.raw).join(' ')} ‸ ${words.slice(i + 1, i + 6).map(w => w.raw).join(' ')}`
  const lineOf = pos => text.slice(text.lastIndexOf('\n', pos - 1) + 1, (text.indexOf('\n', pos) + 1 || text.length + 1) - 1)
  const isProseLine = line => line.trim() && !/^\s*([-*+>#|]|\d+[.)]\s|```)/.test(line)
  const out = []
  words.forEach((w, i) => {
    const next = words[i + 1]
    const before = text.slice(i ? words[i - 1].end : 0, w.start)
    const startsSentence = i === 0 || /[.?!]["')]?$/.test(words[i - 1].raw) || before.includes('\n')
    if (!startsSentence || !next || overlapsAny(ranges, w.start, next.end) || CODE_LIKE.test(w.raw) || !/[A-Za-z]$/.test(w.raw)) return
    if (!OPENERS.has(w.word.toLowerCase()) || text.slice(w.end, next.start).includes('\n') || !/^[A-Za-z]/.test(next.word) || CARRIES_ON.test(next.word)) return
    if (isProseLine(lineOf(w.start))) out.push({ word: w.raw, start: w.start, end: w.end, mark: ',', ctx: ctxAt(i) })
  })
  return out.slice(0, MAX_SPOTS)
}

const POLICY_TRUE =
  'It is a spelling mistake: a misspelled word, a contraction missing its apostrophe, a real word that is clearly the wrong word in its sentence (a slip or homophone), or a stray capital inside a word. An ordinary word typed with its last letter dropped is misspelled (workin for working, nothin for nothing).'
const POLICY_FALSE =
  "It is not a mistake: it is spelled right and is the word meant, or it is code, an identifier, a file name, a path, a command, a product, tool, project or person name, jargon, slang, an abbreviation, a made-up word, a British spelling, the unfinished last word of a draft, or a word the user's `notes` say to leave alone."
// For a word of SHORTHAND: the person wants text shorthand written out.
const SHORT_TRUE = 'It is text shorthand or a casual spelling standing for an ordinary word or phrase (pls for please, u for you, gonna for going to, idk for I don\'t know): it should be written out in full.'
const SHORT_FALSE =
  "It is not shorthand here: it is code, an identifier, a variable or a flag, part of a name, a file name, path or command, quoted text, or a word the user's `notes` say to leave alone."

/** The one Jev request for `text`: a Noul and a Choice per suspect, the message's end, and the message as a whole. */
export function request(text, sus, { model, notes = [], typing = false, marks = [] } = {}) {
  // Mid-typing the last sentence is not finished: no end mark is asked for.
  const end = typing ? null : endOf(text)
  const questions = {}
  if (end) {
    questions.end = {
      type: 'choice',
      instructions: `\`message\` ends with "${end.word}" and no punctuation mark. What should follow its last word?`,
      criteria: {
        '.': 'A full stop: the last sentence is a statement or a request.',
        '?': 'A question mark: the last sentence is a question.',
        none: 'Nothing: it ends with a name, a code word, a greeting or sign-off, or a fragment that takes no mark.',
      },
    }
  }
  sus.forEach((s, i) => {
    questions[`m${i}`] =
      s.why === 'shorthand'
        ? { type: 'noul', instructions: `In \`message\`, is the word "${s.word}" where it appears in "${s.ctx}" (the word in brackets) text shorthand that should be written out?`, criteria: { true: SHORT_TRUE, false: SHORT_FALSE } }
        : { type: 'noul', instructions: `In \`message\`, is the word "${s.word}" where it appears in "${s.ctx}" (the word in brackets) a spelling mistake?`, criteria: { true: POLICY_TRUE, false: POLICY_FALSE } }
    // Shorthand with one expansion needs no pick: the yes/no answer decides it.
    // With several (ur: your, you're) the pick is among them, with no "keep" to split it.
    if (s.why === 'shorthand' ? s.cands.length > 1 : s.cands.length) {
      const criteria = s.why === 'shorthand' ? {} : { keep: `"${s.word}" as typed is right here` }
      for (const c of s.cands) criteria[c] = null
      questions[`c${i}`] = { type: 'choice', instructions: `In \`message\`, which should the word "${s.word}" in "${s.ctx}" (the word in brackets) be?`, criteria }
    }
  })
  marks.forEach((p, i) => {
    questions[`p${i}`] =
      {
        type: 'noul',
        instructions: `In \`message\`, should a comma follow "${p.word}" where it opens a sentence, at ‸ in "${p.ctx}"?`,
        criteria: {
          true: 'Yes: the word is a greeting, interjection or opener set off from the rest of the sentence (hello, my name is; ok, so; thanks, that worked).',
          false: 'No: the word belongs to the sentence (thanks for the help, so that it works, no way, ok to merge), or it is code or a name.',
        },
      }
  })
  const state = notes.length ? { message: text, notes } : { message: text }
  return { model, state, questions }
}

export const THRESHOLDS = { hi: 0.6, conf: 0.5 }

/**
 * The fixes Jev's `answers` make to `text`, each `{ start, end, wrong, right }`,
 * or null to hand the draft to Haiku: only for a word Jev is sure is wrong but
 * cannot fix (no candidate, "keep", or an unsure pick). A word it half suspects
 * stays as typed: Haiku, handed such drafts, did worse than leaving them.
 */
export function decide(text, sus, answers, { hi, conf } = THRESHOLDS, { typing = false, marks = [], partial = false } = {}) {
  const fixes = []
  let escalate = false
  sus.forEach((s, i) => {
    if ((answers[`m${i}`]?.noul ?? 0) < hi) return
    if (s.why === 'shorthand' && s.cands.length === 1) return void fixes.push({ start: s.start, end: s.end, wrong: s.word, right: s.cands[0] })
    const pick = answers[`c${i}`]
    // `partial`: no Haiku answer to wait for; such a word stays as typed.
    if (!pick || pick.choice === 'keep' || pick.confidence < conf) return void (escalate = !partial)
    fixes.push({ start: s.start, end: s.end, wrong: s.word, right: pick.choice })
  })
  // Doubled marks are code's to fix.
  for (const d of doubledMarks(text)) if (!fixes.some(f => f.start < d.end && f.end > d.start)) fixes.push(d)
  if (escalate) return null
  // A missing comma Jev is sure of goes after its word, after any fix of that word.
  marks.forEach((p, i) => {
    if ((answers[`p${i}`]?.noul ?? 0) < hi) return
    const on = fixes.find(f => f.start === p.start && f.end === p.end)
    if (on) on.right += p.mark
    else if (!fixes.some(f => f.start < p.end && f.end > p.start)) fixes.push({ start: p.start, end: p.end, wrong: p.word, right: p.word + p.mark })
  })
  // The end mark goes on the last word, after any fix of that word; none mid-typing.
  const end = typing ? null : endOf(text)
  const mark = answers.end
  if (end && mark && (mark.choice === '.' || mark.choice === '?') && mark.confidence >= conf) {
    const onLast = fixes.find(f => f.start === end.start)
    if (onLast) onLast.right += mark.choice
    else fixes.push({ start: end.start, end: end.end, wrong: end.word, right: end.word + mark.choice })
  }
  return fixes.sort((a, b) => a.start - b.start)
}
// Command and tool names that open a line in lowercase on purpose.
const LOWERCASE_ON_PURPOSE = /^(git|gh|npm|npx|pnpm|yarn|bun|node|deno|cd|ls|cat|grep|rg|sed|awk|curl|wget|docker|kubectl|make|python|pip|uv|cargo|go|ssh|scp|tar|claude|jev|vitest|tsc|eslint|prettier)$/

/**
 * Capitals a finished message is missing, each `{ start, end, wrong, right }`:
 * the first letter of the message and of each sentence after ". ", "? " or
 * "! ", when that word is an ordinary dictionary word typed in lowercase (not
 * code, a path, a command or a name the speller does not know), and a lone
 * "i" (i, i'm, i've, i'll, i'd). `fixes` are the changes already made: a
 * capital goes on top of a fix of the same word.
 */
export function capitals(text, speller, fixes = []) {
  const ranges = protectedRanges(text)
  const out = []
  const at = (start, end) => fixes.find(f => f.start === start && f.end === end)
  for (const m of text.matchAll(/(^|[.?!]["')]?\s+|\n\s*)([a-z][a-z']*)(?=[\s,.;:!?)]|$)/g)) {
    const start = m.index + m[1].length
    const word = m[2]
    const end = start + word.length
    if (overlapsAny(ranges, start, end) || LOWERCASE_ON_PURPOSE.test(word)) continue
    // A list item, a heading or a quoted line keeps its own case.
    const line = text.slice(text.lastIndexOf('\n', start - 1) + 1, start)
    if (/^\s*([-*+>#|]|\d+[.)])/.test(line)) continue
    const fixed = at(start, end)?.right ?? word
    if (!/^[a-z]/.test(fixed) || !speller.correct(fixed.replace(/[^A-Za-z']/g, ''))) continue
    out.push({ start, end, wrong: word, right: fixed[0].toUpperCase() + fixed.slice(1) })
  }
  for (const m of text.matchAll(/(?<![\p{L}\p{N}_'])i(?=('(m|ve|d|ll))?(?![\p{L}\p{N}_']))/gu)) {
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

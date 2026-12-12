// Which characters of the draft the person typed. Only those are checked:
// whatever reached the box another way (a paste, a program writing into the
// terminal, dictation, a recalled prompt, a completion) is left as it came.
// Claude Code reports every edit as it is made, one key at a time or a run of
// text at once, so this keeps a record rather than judging the text. No IO here.

const TYPED = 't'
const GIVEN = '.'
// Keys pressed while the terminal is busy arrive folded into one edit. A run of
// up to this many characters straight after a typed one still counts as typed; a
// paste that short is a word or two, and a longer one is never taken for typing.
const FOLDED = 10
// Earlier drafts kept, for a draft put back in the box (undo, history, a stash).
const PAST = 20
// What a long paste looks like in the box; the sent prompt holds the text itself.
const PLACEHOLDER = /\[Pasted text #\d+[^\]\n]*\]/g

type Draft = { text: string; mask: string }

/** [start, end) of each stretch of `mask` that was not typed. */
export function given(mask: string) {
  return [...mask.matchAll(/\.+/g)].map((m): [number, number] => [m.index, m.index + m[0].length])
}

/** `d`'s mask for `text`, the prompt sent from it: its ends trimmed, its pastes written out. Null when `text` is not `d`'s. */
function align(d: Draft, text: string) {
  if (!d.text.trim()) return null
  if (text === d.text) return d.mask
  const parts: [number, number][] = []
  let from = 0
  for (const m of d.text.matchAll(PLACEHOLDER)) parts.push([from, m.index]), (from = m.index + m[0].length)
  parts.push([from, d.text.length])
  let mask = ''
  for (const [start, end] of parts) {
    const part = d.text.slice(start, end)
    const bare = part.trim()
    if (!bare) continue
    const at = text.indexOf(bare, mask.length)
    // With no paste in it, the prompt is the draft itself, trimmed.
    if (at < 0 || (parts.length === 1 && bare !== text.trim())) return null
    const lead = start + part.indexOf(bare)
    mask += GIVEN.repeat(at - mask.length) + d.mask.slice(lead, lead + bare.length)
  }
  return mask + GIVEN.repeat(text.length - mask.length)
}

/**
 * The record of the draft in the box: `edit` takes each of the person's edits
 * (prompt.edit's input, and the box after it), `change` the box after any other
 * change, and `maskOf(text)` answers one character for each of `text`'s, "t"
 * where it was typed. A text no record accounts for was not typed.
 */
export function typedDraft() {
  let draft: Draft = { text: '', mask: '' }
  let past: Draft[] = []
  // What the last deletion took out: put back (ctrl+y, undo), it is what it was.
  let cut: Draft | null = null

  const remember = (d: Draft) => {
    if (d.text.trim()) past = [d, ...past.filter(p => p.text !== d.text)].slice(0, PAST)
  }
  /** `d`'s mask carried to `text`: what both begin and end with keeps its own; what changed between was not typed. */
  const carry = (d: Draft, text: string): Draft => {
    const most = Math.min(d.text.length, text.length)
    let head = 0
    while (head < most && d.text[head] === text[head]) head++
    let tail = 0
    while (tail < most - head && d.text[d.text.length - 1 - tail] === text[text.length - 1 - tail]) tail++
    const middle = text.slice(head, text.length - tail)
    return { text, mask: d.mask.slice(0, head) + (middle && middle === cut?.text ? cut.mask : GIVEN.repeat(middle.length)) + d.mask.slice(d.mask.length - tail) }
  }
  const change = (text: string) => {
    if (text === draft.text) return
    remember(draft)
    draft = past.find(p => p.text === text) ?? carry(draft, text)
  }
  const edit = ({ text, start, end, inputText }: { text: string; start: number; end: number; inputText: string }, after: string) => {
    change(text)
    const { mask } = draft
    const isTyped = inputText.length <= 1 || (inputText.length <= FOLDED && mask[start - 1] === TYPED)
    const added = inputText && inputText === cut?.text ? cut.mask : (isTyped ? TYPED : GIVEN).repeat(inputText.length)
    if (end - start > 1) cut = { text: text.slice(start, end), mask: mask.slice(start, end) }
    draft = { text: text.slice(0, start) + inputText + text.slice(end), mask: mask.slice(0, start) + added + mask.slice(end) }
    // Claude Code or another mod may have put something else in the box.
    if (after !== draft.text) draft = carry(draft, after)
  }
  const maskOf = (text: string) => {
    for (const d of [draft, ...past]) {
      const mask = align(d, text)
      if (mask) return mask
    }
    return GIVEN.repeat(text.length)
  }
  return { edit, change, maskOf }
}

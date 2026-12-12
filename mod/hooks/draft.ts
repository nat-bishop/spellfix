// The checks of a draft being typed, shared by the mod and the eval so the eval
// measures what the mod does: the row shows the latest check's fixes, and what
// it showed stands while typing goes on; Enter sends its own check's fixes. No
// IO: the check itself is the caller's.
//
// `opts` everywhere: `keep` ([start, end) of what was not typed: never changed),
// `leaveAlone` (the memory's words), `ignored` (a fix the person turned down).
import type { Suggestion } from '../types'

import { locate, markOrCapitalOnly, place, withEdits } from './core'
import type { Edit, Memory, Range } from './core'
import { CONFIG } from './pipeline'
import type { CheckOpts } from './pipeline'

export type DraftOpts = { keep?: readonly Range[]; leaveAlone?: readonly string[]; ignored?: (fix: Suggestion) => boolean }
type Checked = { edits: readonly Edit[] }
/** One check of a draft as it stands: its result, or undefined when Haiku did not answer. */
export type DraftCheck<R extends Checked> = (text: string, opts: CheckOpts & { typing: boolean; keep: readonly Range[] }) => Promise<R | undefined>

const placeAll = (text: string, fixes: readonly Suggestion[], { keep = [], leaveAlone = [] }: DraftOpts) => place(text, fixes, leaveAlone, keep)

/** A check's fixes of `text`, as they land in it. */
function foundIn(text: string, result: Checked, opts: DraftOpts = {}) {
  const ignored = opts.ignored ?? (() => false)
  return placeAll(text, locate(text, result.edits).filter(f => !ignored(f)), opts).map(e => e.fix)
}

/**
 * The fixes shown earlier that still stand in `text`: their word is still where
 * it was, they were not turned down, and a mark they add was not typed since.
 */
export function stillStanding(text: string, fixes: readonly Suggestion[], opts: DraftOpts = {}) {
  const ignored = opts.ignored ?? (() => false)
  // A mark the fix adds (ticket -> ticket.) may have been typed since; a capital alone (i -> I) stands while its word does.
  const addsMark = (f: Suggestion) => markOrCapitalOnly(f) && f.right.toLowerCase() !== f.wrong.toLowerCase()
  const kept = fixes.filter(f => !ignored(f) && !(addsMark(f) && text.includes(f.right)))
  // An end mark alone (run -> run.) stands only while its word still ends the draft.
  const endMark = (f: Suggestion) => markOrCapitalOnly(f) && /[.?!]$/.test(f.right) && !/[.?!]$/.test(f.wrong)
  const lastEnd = text.trimEnd().length
  return [...new Set(placeAll(text, kept, opts).filter(e => !endMark(e.fix) || e.end === lastEnd).map(e => e.fix))]
}

/** `text` with `fixes` made. */
export const fixedWith = (text: string, fixes: readonly Suggestion[], opts: DraftOpts = {}) => withEdits(text, placeAll(text, fixes, opts))

/**
 * The checks of one draft after another as each is typed and sent. `check(text,
 * { typing, keep, memory, haikuReplies })` is one check of the draft as it
 * stands: its result (`edits`), or undefined when Haiku did not answer. A
 * pause's check and Enter's share Haiku's replies (pipeline), so each asks only
 * about the pieces changed since; Enter starts the next draft afresh.
 */
type Checks = DraftOpts & { memory?: Memory }

export function draftChecks() {
  let replies: NonNullable<CheckOpts['haikuReplies']> = new Map()
  let running = 0
  // The draft's length at the last pause that asked Haiku.
  let askedAt = 0
  // A long draft's pause (pipeline pieceUpTo) asks again only once enough was
  // typed since the last that did: its end is asked about at every pause, so
  // pauses close together paid for the same text over and over.
  const tooSoon = (text: string) => {
    const { pieceUpTo, pauseGrowth } = CONFIG
    return Boolean(pieceUpTo && pauseGrowth && text.length > pieceUpTo && Math.abs(text.length - askedAt) < pauseGrowth)
  }
  const run = async <R extends Checked>(check: DraftCheck<R>, text: string, typing: boolean, opts: Checks) => {
    // A draft edited back and forth for long: its old replies go.
    if (replies.size > 200) replies = new Map()
    running++
    try {
      return await check(text, { typing, keep: opts.keep ?? [], memory: opts.memory, haikuReplies: replies })
    } finally {
      running--
    }
  }
  // The check's fixes; with no answer, those shown before that still stand.
  const settle = (text: string, result: Checked | undefined, shown: readonly Suggestion[], opts: DraftOpts) => (result ? foundIn(text, result, opts) : stillStanding(text, shown, opts))
  return {
    /** Whether a check is under way. */
    get running() {
      return running > 0
    },
    /**
     * Typing paused at `text` with `shown` on the row: the check, and the fixes
     * the row shows after it; `skipped` when this pause asks nothing (the row
     * keeps what still stands).
     */
    async pause<R extends Checked>(check: DraftCheck<R>, text: string, shown: readonly Suggestion[], opts: Checks = {}) {
      if (tooSoon(text)) return { result: undefined, fixes: stillStanding(text, shown, opts), skipped: true }
      askedAt = text.length
      const result = await run(check, text, true, opts)
      return { result, fixes: settle(text, result, shown, opts), skipped: false }
    },
    /** Enter on `text` with `shown` on the row: the check, and the fixes sent. */
    async enter<R extends Checked>(check: DraftCheck<R>, text: string, shown: readonly Suggestion[], opts: Checks = {}) {
      try {
        const result = await run(check, text, false, opts)
        return { result, fixes: settle(text, result, shown, opts) }
      } finally {
        replies = new Map()
        askedAt = 0
      }
    },
  }
}

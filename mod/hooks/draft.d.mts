import type { Edit, Memory } from './core.mjs'
import type { Suggestion } from '../types'

/** `keep`: what was not typed; `leaveAlone`: the memory's words; `ignored`: a fix turned down. */
export type DraftOpts = { keep?: readonly [number, number][]; leaveAlone?: readonly string[]; ignored?: (fix: Suggestion) => boolean }
/** A check's fixes of `text`, as they land in it. */
export declare function foundIn(text: string, result: { edits: readonly Edit[] }, opts?: DraftOpts): Suggestion[]
/** The fixes shown earlier that still stand in `text`. */
export declare function stillStanding(text: string, fixes: readonly Suggestion[], opts?: DraftOpts): Suggestion[]
/** `text` with `fixes` made. */
export declare function fixedWith(text: string, fixes: readonly Suggestion[], opts?: DraftOpts): string

/** One check of a draft as it stands: its result, or undefined when Haiku did not answer. */
export type DraftCheck<R extends { edits: readonly Edit[] }> = (
  text: string,
  opts: { typing: boolean; keep: readonly [number, number][]; memory?: Memory; haikuReplies: Map<string, unknown> },
) => Promise<R | undefined>
export type Checks = DraftOpts & { memory?: Memory }
/** The checks of one draft after another as each is typed and sent; a pause's and Enter's share Haiku's replies. */
export declare function draftChecks(): {
  /** Whether a check is under way. */
  readonly running: boolean
  /** Typing paused at `text` with `shown` on the row: the check, and the fixes the row shows after it. */
  pause<R extends { edits: readonly Edit[] }>(check: DraftCheck<R>, text: string, shown: readonly Suggestion[], opts?: Checks): Promise<{ result: R | undefined; fixes: Suggestion[]; skipped: boolean }>
  /** Enter on `text` with `shown` on the row: the check, and the fixes sent. */
  enter<R extends { edits: readonly Edit[] }>(check: DraftCheck<R>, text: string, shown: readonly Suggestion[], opts?: Checks): Promise<{ result: R | undefined; fixes: Suggestion[] }>
}

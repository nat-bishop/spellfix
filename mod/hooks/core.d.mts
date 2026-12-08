/** A fix; `whole` marks a whole corrected message to diff, `at` a fix by word number (n from 1, count words). */
export type Fix = { wrong: string; right: string; whole?: boolean; at?: { n: number; count: number } }
/** One change at its place in the original text. */
export type Edit = { start: number; end: number; right: string }
export type Memory = { leaveAlone: string[]; notes: string[] }

export declare const MODEL: string
export declare const EFFORT: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export declare const THINKING: boolean
export declare const TIMEOUT_MS: number
export declare const MAX_TOKENS: number
export declare const SYSTEM: string
export declare const SCHEMA: Record<string, unknown>
export declare const MEMORY_TEMPLATE: string
export declare const CHUNK_CHARS: number
export declare function parseMemory(md: string | undefined): Memory
export declare function addToMemory(md: string | undefined, section: string, line: string): string
export declare function systemFor(memory: Memory | undefined): string
export declare function splitForCheck(text: string, size?: number): string[]
export declare function promptFor(text: string): string
export declare function isCheckable(text: string): boolean
export declare function parseFixes(reply: string): Fix[]
export declare function applyFixes(
  text: string,
  fixes: readonly Fix[],
  ignore?: readonly string[],
): { text: string; fixes: Fix[]; edits: Edit[] }
export declare function describe(fixes: readonly Fix[]): string
export declare function distinct<F extends { wrong: string; right: string }>(fixes: readonly F[]): F[]
export declare const bare: (word: string) => string
export declare const SHORT_DRAFT: number
export declare const CONTEXT_WORDS: number
/** plain: the draft as typed; wrong: a typo; fix: what replaces the typo before it. */
export type Piece = { text: string; kind: 'plain' | 'wrong' | 'fix' }
/** The corrected wording around `edits` in `draft`, as plain and fixed pieces. */
export declare function preview(draft: string, edits: readonly Edit[]): Piece[]

/** [start, end) of each span never changed: code (fenced, inline) and URLs. */
export declare function protectedRanges(text: string): [number, number][]

/** `preview`'s pieces with each fix right above the word it replaces (rows of fixes farthest first), in lines of at most `width` cells. */
export function interlinear(pieces: readonly Piece[], width?: number): { tops: Piece[][]; bottom: Piece[] }[]

/** A fix and which appearance of its word it fixes (from 0; every appearance when absent). */
export type PlacedFix = { wrong: string; right: string; nth?: number }
export declare function markOrCapitalOnly(fix: { wrong: string; right: string }): boolean
export declare function locate(text: string, edits: readonly Edit[]): PlacedFix[]
export declare function place<F extends PlacedFix>(text: string, fixes: readonly F[], leaveAlone?: readonly string[]): (Edit & { fix: F })[]
export declare function withEdits(text: string, edits: readonly Edit[]): string

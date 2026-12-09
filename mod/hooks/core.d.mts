/** A fix; `at` a fix by word number (n from 1, count words). */
export type Fix = { wrong: string; right: string; at?: { n: number; count: number } }
/** One change at its place in the original text. */
export type Edit = { start: number; end: number; right: string }
export type Memory = { leaveAlone: string[]; notes: string[] }

export declare const MODEL: string
export declare const EFFORT: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export declare const THINKING: boolean
export declare const TIMEOUT_MS: number
export declare const MAX_TOKENS: number
export declare const SCHEMA: Record<string, unknown>
export declare const MEMORY_TEMPLATE: string
export declare function parseMemory(md: string | undefined): Memory
export declare function addToMemory(md: string | undefined, section: string, line: string): string
/** Haiku's instructions, with the end-mark rule unless `endRule` is false. */
export declare function instructionsFor(style?: { endRule?: boolean }): string
export declare function systemFor(memory: Memory | undefined, style?: { endRule?: boolean }): string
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
/** [start, end) of each span never changed: code (fenced, inline), URLs and lines quoted with ">". */
export declare function protectedRanges(text: string): [number, number][]
export declare function overlapsAny(ranges: readonly [number, number][], start: number, end: number): boolean

/** A fix and which appearance of its word it fixes (from 0; every appearance when absent). */
export type PlacedFix = { wrong: string; right: string; nth?: number }
export declare function markOrCapitalOnly(fix: { wrong: string; right: string }): boolean
export declare function locate(text: string, edits: readonly Edit[]): PlacedFix[]
export declare function place<F extends PlacedFix>(text: string, fixes: readonly F[], leaveAlone?: readonly string[]): (Edit & { fix: F })[]
export declare function withEdits(text: string, edits: readonly Edit[]): string

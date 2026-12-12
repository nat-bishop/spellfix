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
/** Haiku's instructions, with what the memory says. */
export declare function systemFor(memory: Memory | undefined): string
export declare function splitForCheck(text: string, size?: number): string[]
export declare function promptFor(text: string): string
export declare function isCheckable(text: string): boolean
export declare function parseFixes(reply: string): Fix[]
export declare function applyFixes(
  text: string,
  fixes: readonly Fix[],
  ignore?: readonly string[],
  ranges?: readonly [number, number][],
): { text: string; fixes: Fix[]; edits: Edit[] }
export declare function describe(fixes: readonly Fix[]): string
export declare function distinct<F extends { wrong: string; right: string }>(fixes: readonly F[]): F[]
export declare const bare: (word: string) => string
/** The request that asks who wrote `text`, a person or software. */
export declare function writerRequest(text: string): import('claude-code').ModelCompleteRequest
/** Whether the reply to writerRequest says a person wrote it; no when it cannot be read. */
export declare function isByPerson(reply: import('claude-code').ModelCompleteResult): boolean
/** [start, end) of each long paste (<pasted_content>). */
export declare function pastedRanges(text: string): [number, number][]
/** [start, end) of each fenced code block and each line quoted with ">" in `text`. */
export declare function codeAndQuotes(text: string): [number, number][]
/** [start, end) of each span never changed: long pastes, code (fenced, inline), URLs and lines quoted with ">". */
export declare function protectedRanges(text: string): [number, number][]
export declare function overlapsAny(ranges: readonly [number, number][], start: number, end: number): boolean

/** A fix and which appearance of its word it fixes (from 0; every appearance when absent). */
export type PlacedFix = { wrong: string; right: string; nth?: number }
export declare function markOrCapitalOnly(fix: { wrong: string; right: string }): boolean
export declare function locate(text: string, edits: readonly Edit[]): PlacedFix[]
export declare function place<F extends PlacedFix>(text: string, fixes: readonly F[], leaveAlone?: readonly string[], keep?: readonly [number, number][]): (Edit & { fix: F })[]
export declare function withEdits(text: string, edits: readonly Edit[]): string

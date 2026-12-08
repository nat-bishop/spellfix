import type { Speller } from './speller.mjs'

/** A word worth asking Jev about, with its candidates and a little context. */
export type Suspect = { word: string; start: number; end: number; why: string; cands: string[]; ctx: string }
/** One change Jev's answers make, at its place in the text. */
export type CascadeFix = { start: number; end: number; wrong: string; right: string }

export declare function suspects(text: string, speller: Speller, leaveAlone?: readonly string[]): Suspect[]
export declare function endOf(text: string): { word: string; start: number; end: number } | null
export declare function doubledMarks(text: string): CascadeFix[]
export declare function request(text: string, sus: readonly Suspect[], opts?: { model?: string; notes?: readonly string[]; typing?: boolean; marks?: readonly MarkSpot[] }): { model?: string; state: unknown; questions: Record<string, unknown> }
export declare const THRESHOLDS: { hi: number; conf: number }
export declare function decide(text: string, sus: readonly Suspect[], answers: Record<string, unknown>, thresholds?: { hi: number; conf: number }, opts?: { typing?: boolean; marks?: readonly MarkSpot[]; partial?: boolean }): CascadeFix[] | null
/** A place a comma may be missing: after `word` (at start..end), `mark` would go. */
export type MarkSpot = { kind: 'comma'; word: string; start: number; end: number; mark: string; ctx: string }
export declare function spots(text: string): MarkSpot[]
/** Capitals a finished message is missing: sentence starts and a lone "i", on top of `fixes`. */
export declare function capitals(text: string, speller: Speller, fixes?: readonly CascadeFix[]): CascadeFix[]

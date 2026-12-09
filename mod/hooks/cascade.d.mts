import type { Speller } from './speller.mjs'

/** A word worth asking Jev about, with its candidates and a little context. */
export type Suspect = { word: string; start: number; end: number; why: string; cands: string[]; ctx: string }
/** One change Jev's answers make, at its place in the text. */
export type CascadeFix = { start: number; end: number; wrong: string; right: string }

export declare function suspects(text: string, speller: Speller, leaveAlone?: readonly string[]): Suspect[]
export declare function request(text: string, sus: readonly Suspect[], opts?: { model?: string; notes?: readonly string[]; typing?: boolean; marks?: readonly MarkSpot[] }): { model?: string; state: unknown; questions: Record<string, unknown> }
/** How sure Jev must be: `hi` that a word is wrong, `conf` of its pick. */
export type Thresholds = { hi: number; conf: number }
export declare const THRESHOLDS: Thresholds
export declare function decide(text: string, sus: readonly Suspect[], answers: Record<string, unknown>, thresholds?: Thresholds, opts?: { typing?: boolean; marks?: readonly MarkSpot[]; partial?: boolean }): CascadeFix[] | null
/** A place a comma may be missing: after `word` (at start..end), `mark` would go. */
export type MarkSpot = { word: string; start: number; end: number; mark: string; ctx: string }
export declare function spots(text: string): MarkSpot[]
/** Capitals a finished message is missing: sentence starts and a lone "i", on top of `fixes`. */
export declare function capitals(text: string, speller: Speller, fixes?: readonly CascadeFix[]): CascadeFix[]
/** The message's last word, when a mark could end it and none does; null otherwise. */
export declare function endOf(text: string): { word: string; start: number; end: number } | null
/** The end mark code gives a finished message without one: "?", "." or null. */
export declare function guessEnd(text: string): '.' | '?' | null

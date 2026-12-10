import type { Speller } from './speller.mjs'

/** One change at its place in the text, with the word as typed. */
export type MarkFix = { start: number; end: number; wrong: string; right: string }
/** Capitals a finished message is missing: sentence starts and a lone "i", on top of `fixes`. */
export declare function capitals(text: string, speller: Speller, fixes?: readonly MarkFix[]): MarkFix[]
/** The message's last word, when a mark could end it and none does; null otherwise. */
export declare function endOf(text: string): { word: string; start: number; end: number } | null
/** The end mark code gives a finished message without one: "?", "." or null. */
export declare function guessEnd(text: string): '.' | '?' | null

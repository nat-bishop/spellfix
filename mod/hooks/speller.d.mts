/** `data`: the dictionary's words, as keys (nspell's own). */
export type Speller = { correct(word: string): boolean; suggest(word: string): string[]; data?: Record<string, unknown> }
/** The en speller, made on first use. */
export declare function speller(): Speller

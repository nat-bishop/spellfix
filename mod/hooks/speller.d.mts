export type Speller = { correct(word: string): boolean; suggest(word: string): string[] }
/** The en speller, made on first use. */
export declare function speller(): Speller

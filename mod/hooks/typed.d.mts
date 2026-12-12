/** [start, end) of each stretch of `mask` that was not typed. */
export declare function given(mask: string): [number, number][]
/** The record of which characters of the draft were typed ("t" in a mask), from each change of the box. */
export declare function typedDraft(): {
  edit(e: { text: string; start: number; end: number; inputText: string }, after: string): void
  change(text: string): void
  maskOf(text: string): string
}

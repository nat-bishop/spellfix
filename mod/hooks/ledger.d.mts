import type { Call } from './pipeline.mjs'

export type Totals = {
  checks: { word: number; pause: number; enter: number }
  jev: { requests: number; asked: number; reused: number; tokens: number }
  haiku: { calls: number; unused: number; input: number; cacheWrite: number; cacheRead: number; output: number }
}
/** One session's totals for one day, as its day file holds them. */
export type DayFile = { day: string; session: string; totals: Totals }
export type CheckKind = 'word' | 'pause' | 'enter'

export declare const PRICES: { jev: number; haikuIn: number; haikuOut: number; haikuCacheWrite: number; haikuCacheRead: number }
export declare function emptyTotals(): Totals
export declare function addTotals(totals: Partial<Totals> | undefined, more: Partial<Totals> | undefined): Totals
export declare function checkTotals(kind: CheckKind | null, calls: readonly (Call | undefined)[] | undefined, opts?: { unused?: boolean }): Totals
export declare function dollars(t: Totals): { jev: number; haiku: number }
export declare function byDay(files: readonly (Partial<DayFile> | null | undefined)[]): Map<string, Totals>
export declare function summary(days: Map<string, Totals>, today: string): string
export declare function usd(dollars: number): string

import type { Call } from './pipeline.mjs'

export type Totals = {
  checks: { pause: number; enter: number }
  haiku: { calls: number; input: number; cacheWrite: number; cacheRead: number; output: number }
}
/** One session's totals for one day, as its day file holds them. */
export type DayFile = { day: string; session: string; totals: Totals }
export type CheckKind = 'pause' | 'enter'

export declare const PRICES: { haikuIn: number; haikuOut: number; haikuCacheWrite: number; haikuCacheRead: number }
export declare function emptyTotals(): Totals
export declare function addTotals(totals: Partial<Totals> | undefined, more: Partial<Totals> | undefined): Totals
export declare function checkTotals(kind: CheckKind, calls: readonly Call[]): Totals
export declare function dollars(t: Totals): number
export declare function byDay(files: readonly (Partial<DayFile> | null | undefined)[]): Map<string, Totals>
export declare function summary(days: Map<string, Totals>, today: string): string
export declare function usd(dollars: number): string

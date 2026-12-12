// What the checks cost, kept over time. Each session keeps its own totals for
// each day in one small file (no two sessions write the same file, so none
// loses another's counts, whatever profile it runs in); the summary adds the
// files up. No IO here.
import type { Call } from './pipeline'

export type Totals = { checks: { pause: number; enter: number }; haiku: { calls: number; input: number; cacheWrite: number; cacheRead: number; output: number } }
/** One session's totals for one day, as its day file holds them. */
export type DayFile = { day: string; session: string; totals: Totals }
export type CheckKind = 'pause' | 'enter'
type Partly = { [P in keyof Totals]?: Partial<Totals[P]> }

// $ per token: Haiku 5.5 under 100K tokens (input, output, 5-minute cache write, cache read).
const PRICES = { haikuIn: 0.1 / 1e6, haikuOut: 0.5 / 1e6, haikuCacheWrite: 0.125 / 1e6, haikuCacheRead: 0.01 / 1e6 }

/** Empty totals for a day. */
export const emptyTotals = (): Totals => ({
  checks: { pause: 0, enter: 0 },
  haiku: { calls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 },
})

/** `totals` with every count of `more` added (missing counts are zero). */
export function addTotals(totals: Partly | undefined, more: Partly | undefined) {
  const out = emptyTotals()
  for (const part of ['checks', 'haiku'] as const) {
    const sum: Record<string, number> = out[part]
    const add = (t: Partly | undefined) => (t?.[part] ?? {}) as Record<string, number | undefined>
    for (const k of Object.keys(sum)) sum[k] = (add(totals)[k] ?? 0) + (add(more)[k] ?? 0)
  }
  return out
}

/**
 * The counts of one check: its kind (pause: the check after typing pauses or
 * with a note; enter: Enter's final check) and the calls it made (a pipeline
 * result's `calls`).
 */
export function checkTotals(kind: CheckKind, calls: readonly Call[]) {
  const t = emptyTotals()
  t.checks[kind] = 1
  for (const { usage } of calls) {
    if (!usage) continue
    t.haiku.calls += 1
    t.haiku.input += usage.input_tokens ?? 0
    t.haiku.cacheWrite += usage.cache_creation_input_tokens ?? 0
    t.haiku.cacheRead += usage.cache_read_input_tokens ?? 0
    t.haiku.output += usage.output_tokens ?? 0
  }
  return t
}

/** Dollars at API prices (on a subscription, a measure of usage). */
export function dollars({ haiku: h }: Totals) {
  return h.input * PRICES.haikuIn + h.output * PRICES.haikuOut + h.cacheWrite * PRICES.haikuCacheWrite + h.cacheRead * PRICES.haikuCacheRead
}

/** Day files' totals by day (`YYYY-MM-DD`), summed over sessions. */
export function byDay(files: readonly (Partial<DayFile> | null | undefined)[]) {
  const days = new Map<string, Totals>()
  for (const f of files) if (f && typeof f.day === 'string') days.set(f.day, addTotals(days.get(f.day), f.totals))
  return days
}

/** Dollars as /spellfix shows them: cents, or four places below a cent. */
export const usd = (n: number) => (n >= 0.01 || n === 0 ? `$${n.toFixed(2)}` : `$${n.toFixed(4)}`)
const shiftDay = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 864e5).toISOString().slice(0, 10)

/** The summary `/spellfix cost` shows: today, the last 7 and 30 days, and each of the last 7 days. */
export function summary(days: Map<string, Totals>, today: string) {
  const over = (n: number) => {
    let t = emptyTotals()
    for (let i = 0; i < n; i++) t = addTotals(t, days.get(shiftDay(today, -i)))
    return t
  }
  const line = (label: string, t: Totals) => {
    const checks = t.checks.pause + t.checks.enter
    const cached = t.haiku.input + t.haiku.cacheRead + t.haiku.cacheWrite ? Math.round((100 * t.haiku.cacheRead) / (t.haiku.input + t.haiku.cacheRead + t.haiku.cacheWrite)) : 0
    return `${label.padEnd(12)} ${String(checks).padStart(6)} checks  ${usd(dollars(t)).padStart(7)} (${t.haiku.calls} calls, ${cached}% cached)`
  }
  const week = over(7)
  const rows = [line('today', over(1)), line('last 7 days', week), line('last 30 days', over(30))]
  const daily: string[] = []
  for (let i = 1; i < 7; i++) {
    const day = shiftDay(today, -i)
    const t = days.get(day)
    if (t) daily.push(line(day, t))
  }
  return [
    ...rows,
    ...(daily.length ? ['', ...daily] : []),
    '',
    `Last 7 days: ${week.checks.pause} pause checks, ${week.checks.enter} on Enter.`,
    'Dollars are Haiku at API prices. On a Claude subscription nothing is billed for them: they are a measure of usage.',
  ].join('\n')
}

// What the checks cost, kept over time. Each session keeps its own totals for
// each day in one small file (no two sessions write the same file, so none
// loses another's counts, whatever profile it runs in); the summary adds the
// files up. No IO here.

// $ per token: Jev; Haiku 5.5 under 100K tokens (input, output, 5-minute cache write, cache read).
export const PRICES = { jev: 0.042 / 1e6, haikuIn: 0.1 / 1e6, haikuOut: 0.5 / 1e6, haikuCacheWrite: 0.125 / 1e6, haikuCacheRead: 0.01 / 1e6 }

/** Empty totals for a day. */
export const emptyTotals = () => ({
  checks: { word: 0, pause: 0, enter: 0 },
  jev: { requests: 0, asked: 0, reused: 0, tokens: 0 },
  haiku: { calls: 0, unused: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 },
})

/** `totals` with every count of `more` added (missing counts are zero). */
export function addTotals(totals, more) {
  const out = emptyTotals()
  for (const part of Object.keys(out)) for (const k of Object.keys(out[part])) out[part][k] = (totals?.[part]?.[k] ?? 0) + (more?.[part]?.[k] ?? 0)
  return out
}

/**
 * The counts of one check: its kind (word: Jev at a finished word; pause: the
 * check after typing pauses or with a note; enter: Enter's final check) and the
 * calls it made (a pipeline result's `calls`). `unused`: Haiku calls whose
 * answer was not needed (run alongside Jev, which settled the draft).
 */
export function checkTotals(kind, calls, { unused = false } = {}) {
  const t = emptyTotals()
  if (kind) t.checks[kind] = 1
  for (const c of calls ?? []) {
    if (!c) continue
    if (c.step === 'jev') {
      t.jev.requests += c.requests ?? (c.usage?.input_tokens ? 1 : 0)
      t.jev.asked += c.asked ?? 0
      t.jev.reused += c.reused ?? 0
      t.jev.tokens += c.usage?.input_tokens ?? 0
    } else if (c.step === 'haiku' && c.usage) {
      t.haiku.calls += 1
      if (unused) t.haiku.unused += 1
      t.haiku.input += c.usage.input_tokens ?? 0
      t.haiku.cacheWrite += c.usage.cache_creation_input_tokens ?? 0
      t.haiku.cacheRead += c.usage.cache_read_input_tokens ?? 0
      t.haiku.output += c.usage.output_tokens ?? 0
    }
  }
  return t
}

/** Dollars: Jev's (billed by TypeSafe) and Haiku's at API prices (on a subscription, a measure of usage). */
export function dollars(t) {
  const h = t.haiku
  return {
    jev: t.jev.tokens * PRICES.jev,
    haiku: h.input * PRICES.haikuIn + h.output * PRICES.haikuOut + h.cacheWrite * PRICES.haikuCacheWrite + h.cacheRead * PRICES.haikuCacheRead,
  }
}

/** Day files' totals by day (`YYYY-MM-DD`), summed over sessions. */
export function byDay(files) {
  const days = new Map()
  for (const f of files) if (f && typeof f.day === 'string') days.set(f.day, addTotals(days.get(f.day), f.totals))
  return days
}

/** Dollars as /spellfix shows them: cents, or four places below a cent. */
export const usd = n => (n >= 0.01 || n === 0 ? `$${n.toFixed(2)}` : `$${n.toFixed(4)}`)
const shiftDay = (day, by) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 864e5).toISOString().slice(0, 10)

/** The summary `/spellfix cost` shows: today, the last 7 and 30 days, and each of the last 7 days. */
export function summary(days, today) {
  const over = n => {
    let t = emptyTotals()
    for (let i = 0; i < n; i++) t = addTotals(t, days.get(shiftDay(today, -i)))
    return t
  }
  const line = (label, t) => {
    const d = dollars(t)
    const checks = t.checks.word + t.checks.pause + t.checks.enter
    const cached = t.haiku.input + t.haiku.cacheRead + t.haiku.cacheWrite ? Math.round((100 * t.haiku.cacheRead) / (t.haiku.input + t.haiku.cacheRead + t.haiku.cacheWrite)) : 0
    return `${label.padEnd(12)} ${String(checks).padStart(6)} checks  Jev ${usd(d.jev).padStart(7)} (${t.jev.requests} calls, ${t.jev.tokens.toLocaleString('en-US')} tokens)  Haiku ${usd(d.haiku).padStart(7)} at API prices (${t.haiku.calls} calls, ${cached}% cached)`
  }
  const rows = [line('today', over(1)), line('last 7 days', over(7)), line('last 30 days', over(30))]
  const daily = []
  for (let i = 1; i < 7; i++) {
    const day = shiftDay(today, -i)
    if (days.has(day)) daily.push(line(day, days.get(day)))
  }
  const week = over(7)
  return [
    ...rows,
    ...(daily.length ? ['', ...daily] : []),
    '',
    `Last 7 days: ${week.checks.word} word checks, ${week.checks.pause} pause checks, ${week.checks.enter} on Enter; ${week.jev.reused.toLocaleString('en-US')} of ${week.jev.asked.toLocaleString('en-US')} Jev questions answered from earlier checks; ${week.haiku.unused} Haiku calls ran alongside and went unused.`,
    'Jev is billed by TypeSafe (check its billing page for the true figure); Haiku runs on the Claude subscription and shows here at API prices, as a measure of usage.',
  ].join('\n')
}

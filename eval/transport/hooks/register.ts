import type { ModelCompleteRequest, Register } from 'claude-code'

// /spellfix-eval-serve <url>
// One `claude -p` serves the eval runner's model calls. The runner holds a local
// HTTP endpoint at <url>: POST <url>/next waits until it has calls and answers
// them ({ calls: [{ id, request }] }), or { stop: true } when the run is over;
// each call goes out at once through $.model.complete and its result, with how
// long the call took in ms, is posted back to <url>/done.
//
// The hook's own time is capped (next.budget). When little is left it takes no
// more calls, finishes those in flight and returns `ended <why>`; the runner then
// starts another session for whatever is still waiting. Every answer carries
// the budget left, so the runner can say how fast it drains.
type Next = { stop?: boolean; calls?: { id: string; request: ModelCompleteRequest }[] }

const KEEP_MS = 3000 // stop taking calls with this much of the budget left

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'spellfix-eval-serve', description: 'Serve the spellfix eval runner its model calls' })
    return next(e)
  })

  on('command.run', { command: 'spellfix-eval-serve' }, async ($, e, next) => {
    const base = e.args.trim()
    const post = (path: string, body: unknown, timeoutMs = 30_000) =>
      $.http.fetch(`${base}/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        timeoutMs,
      })
    const inFlight = new Set<Promise<unknown>>()
    let served = 0
    let why = 'stopped'
    for (;;) {
      if (next.budget.remainingMs < KEEP_MS) {
        why = `budget (${Math.round(next.budget.remainingMs)} ms left of ${next.budget.ms})`
        break
      }
      if (next.signal.aborted) {
        why = 'aborted'
        break
      }
      const res = await post('next', { budgetLeftMs: next.budget.remainingMs, served }, 120_000)
      if (!res.ok) throw new Error(`the runner answered ${res.status} to next`)
      const msg = JSON.parse(res.text) as Next
      if (msg.stop) break
      for (const { id, request } of msg.calls ?? []) {
        const call = (async () => {
          const startedAt = await $.clock.now()
          const result = await $.model.complete(request)
          return { ...result, ms: (await $.clock.now()) - startedAt }
        })()
          .then(
            result => post('done', { id, result, budgetLeftMs: next.budget.remainingMs }),
            err => post('done', { id, error: String(err), budgetLeftMs: next.budget.remainingMs }),
          )
          // An answer that cannot be posted is the runner's to time out and resend.
          .catch(() => undefined)
          .finally(() => inFlight.delete(call))
        inFlight.add(call)
        served++
      }
    }
    await Promise.allSettled([...inFlight])
    return { text: `served ${served}, ended ${why}` }
  })
}

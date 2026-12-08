// Jev for the eval scripts: the TypeSafe key from TYPESAFE_API_KEY or the env
// file SPELLFIX_TYPESAFE_ENV names (never printed), and one request, retried on
// a network error, 429 or 5xx.
import { existsSync, readFileSync } from 'node:fs'
import { TYPESAFE_URL, typesafeKeyIn } from '../mod/hooks/pipeline.mjs'

const envFile = process.env.SPELLFIX_TYPESAFE_ENV
export const typesafeKey = process.env.TYPESAFE_API_KEY?.trim() || (envFile && existsSync(envFile) ? typesafeKeyIn(readFileSync(envFile, 'utf8')) : null)

const backoff = attempt => new Promise(r => setTimeout(r, 500 * 2 ** attempt * (0.5 + Math.random())))

/** One System One request with its own time in `ms`, tried up to 5 times. */
export async function typesafeCall(body) {
  for (let attempt = 1; ; attempt++) {
    const startedAt = Date.now()
    let res, text
    try {
      res = await fetch(TYPESAFE_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${typesafeKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      })
      text = await res.text()
    } catch (e) {
      if (attempt >= 5) throw Object.assign(new Error(`TypeSafe: ${e.message}`), { failure_class: 'serving_error' })
      await backoff(attempt)
      continue
    }
    if (res.ok) return { ...JSON.parse(text), ms: Date.now() - startedAt }
    if (!(res.status === 429 || res.status >= 500) || attempt >= 5)
      throw Object.assign(new Error(`TypeSafe ${res.status}: ${text.slice(0, 300)}`), { failure_class: 'serving_error', status: res.status })
    await backoff(attempt)
  }
}

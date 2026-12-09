/**
 * One change the check suggests: `wrong` as typed, `right` its fix, and `nth`,
 * which appearance of `wrong` in the draft it fixes (counted from 0; every
 * appearance when absent).
 */
export type Suggestion = { wrong: string; right: string; nth?: number }

/**
 * Where the check of the draft stands, as the row above the prompt shows it:
 * `idle` (nothing to check), `waiting` (for typing to pause), `checking`,
 * `clean`, `fixes` (found, shown), `ignored` (Esc), `failed` (no answer),
 * `noting` (a note for the checker being written in the box).
 */
export type Stage = 'idle' | 'waiting' | 'checking' | 'clean' | 'fixes' | 'ignored' | 'failed' | 'noting'

/**
 * The check of `text`: its stage, the fixes found (kept while still in the
 * draft, shown until a newer check settles), the person's note for the checker,
 * whether Enter is waiting on the check to send, whether a newer check runs
 * while fixes are shown (`busy`), and the spinner's frame.
 */
export type View = { text: string; stage: Stage; fixes: Suggestion[]; note: string | null; sendWhenDone: boolean; busy?: boolean; frame: number }

/**
 * Jev's last failure this session, for one key (a fingerprint of it, never
 * the key): `refused` keeps Jev off for that key, `down` skips it for a
 * minute from `at`; kept across reloads.
 */
export type JevFailure = { key: string; status: 'down' | 'refused'; at: number; detail: string }

declare module 'claude-code' {
  interface PluginState {
    spellfix: {
      /** The check of the draft, as the row above the prompt shows it. */
      view: View
      /** Jev's last failure this session; null once it answers again. */
      jevFailure: JevFailure | null
    }
  }
}

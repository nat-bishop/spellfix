import type { Edit, Fix, Memory } from './core.mjs'

export type Config = {
  pieceChars: number | null
  pieceUpTo: number | null
  tailChars: number | null
  pauseGrowth: number | null
}
export declare const CONFIG: Config
export declare const VARIANT: Partial<Config>

/** What a check needs: $.model.complete, and the dictionary. */
export type CheckIo = {
  complete: (request: import('claude-code').ModelCompleteRequest) => Promise<import('claude-code').ModelCompleteResult>
  now?: () => number | Promise<number>
  /** The speller (speller.mjs) that tells a word from a name at a sentence start; without it, no capitals by code. */
  speller?: () => import('./speller.mjs').Speller
}
/** One call to Haiku: the request sent and its reply. */
export type Call = {
  model?: string
  ms?: number
  usage?: { input_tokens: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
  request?: import('claude-code').ModelCompleteRequest
  reply?: import('claude-code').ModelCompleteResult
}
export type CheckResult = {
  text: string
  fixed: string
  fixes: Fix[]
  edits: Edit[]
  calls: Call[]
  ms: number
  answered: boolean
}
export declare function checkDraft(
  text: string,
  io: CheckIo,
  opts?: { memory?: Memory; config?: Partial<Config>; typing?: boolean; keep?: readonly [number, number][]; haikuReplies?: Map<string, unknown> },
): Promise<CheckResult>
/** checkDraft for a whole message that may not be the person's own: one software wrote is left as it came. */
export declare const checkMessage: typeof checkDraft

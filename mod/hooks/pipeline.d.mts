import type { Edit, Fix, Memory } from './core.mjs'
import type { Thresholds } from './cascade.mjs'

export type Config = {
  screener: 'none' | 'jev'
  screenAt: number
  hints: 'none' | 'jev' | 'dictionary'
  hintAt: number
  incremental: boolean
  pieceChars: number | null
  pieceUpTo: number | null
  ignorePartial: boolean
  model: string | null
  effort: string | null
  timeoutMs: number | null
  cascade: boolean
  haikuAlongside: boolean
  reuseHaiku: boolean
  haste: boolean
  endByCode: boolean
  marks: boolean
  capitals: boolean
  cascadeAt?: Thresholds
}
export declare const CONFIG: Config
export declare const VARIANT: Partial<Config>
export declare const JEV_MODEL: string
export declare const TYPESAFE_URL: string
export declare function typesafeKeyIn(envText: string): string | null
export declare function commandArgv(command: string): string[]

/** A TypeSafe System One reply, as the checks read it. */
export type JevReply = { answers?: Record<string, { noul?: number }>; usage?: { input_tokens: number }; model?: string }

/** What a check needs to reach the models: $.model.complete, and Jev or a dictionary when CONFIG uses them. */
export type CheckIo = {
  complete: (request: import('claude-code').ModelCompleteRequest) => Promise<import('claude-code').ModelCompleteResult>
  now?: () => number | Promise<number>
  /** Resolves after `ms`; needed only for `haikuWaitMs`. */
  wait?: (ms: number) => Promise<void>
  typesafe?: (body: unknown) => Promise<JevReply & { ms?: number }>
  unknownWords?: (words: string[]) => string[]
  /** The speller the cascade finds suspects with (speller.mjs); without it, Haiku alone. */
  speller?: () => import('./speller.mjs').Speller
}
export type Call = {
  step: 'jev' | 'haiku'
  model?: string
  ms?: number
  usage?: { input_tokens: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
  /** Jev: the requests sent, the questions of the check, and those answered from earlier checks of the draft. */
  requests?: number
  asked?: number
  reused?: number
  /** Jev: its answers by question. */
  answers?: Record<string, unknown>
  error?: string
  /** Haiku: the request sent and its reply. */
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
  screened?: boolean
  reusedSentences?: number
  hints?: string[]
  /** Who settled the draft when the cascade ran. */
  by?: 'jev' | 'haiku'
  /** When Jev settled the draft: the Haiku check started alongside it, still running and paid for. */
  background?: Promise<CheckResult>
}
export declare function jevRequest(text: string, ask: { screen: boolean; words: string[] }): unknown
export declare function checkDraft(
  text: string,
  io: CheckIo,
  opts?: { memory?: Memory; config?: Partial<Config>; typing?: boolean; cache?: Map<string, Edit[]>; jevAnswers?: Map<string, unknown>; haikuReplies?: Map<string, Promise<unknown>>; haikuWaitMs?: number },
): Promise<CheckResult>

// The mod's modules for Node. They import each other without an ending
// ('./core'), as Claude Code's loader takes them; Node needs one, so a module of
// the mod's found without it is looked for as .ts.
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (err) {
      if (!specifier.startsWith('.') || !context.parentURL?.includes('/mod/hooks/')) throw err
      return next(`${specifier}.ts`, context)
    }
  },
})

export const core = await import('../mod/hooks/core.ts')
export const pipeline = await import('../mod/hooks/pipeline.ts')
export const draft = await import('../mod/hooks/draft.ts')
export const typed = await import('../mod/hooks/typed.ts')
export const ledger = await import('../mod/hooks/ledger.ts')

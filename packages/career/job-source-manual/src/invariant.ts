import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'
export const name = 'job-source-manual-invariant'
export const inject = ['invariants']
// No runtime invariant: manual imports are validated before reaching the job catalog.
const install: InvariantInstaller = () => {}
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register('@deepseek-ai/dsh-job-source-manual', install))

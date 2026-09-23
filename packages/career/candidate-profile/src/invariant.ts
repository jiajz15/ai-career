import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'
export const name = 'candidate-profile-invariant'
export const inject = ['invariants']
// No runtime invariant: fact version and ownership checks run on every profile mutation.
const install: InvariantInstaller = () => {}
export const apply = (ctx: Context): Promise<() => void> => Promise.resolve(ctx.invariants.register('@deepseek-ai/dsh-candidate-profile', install))

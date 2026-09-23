import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'
export const name = 'resume-parser-docx-invariant'
export const inject = ['invariants']
// No runtime invariant: the parser is stateless and validates each DOCX input.
const install: InvariantInstaller = () => {}
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register('@deepseek-ai/dsh-resume-parser-docx', install))

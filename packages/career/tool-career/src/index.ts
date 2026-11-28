import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-career-core'
import type {} from '@deepseek-ai/dsh-candidate-profile'
import type {} from '@deepseek-ai/dsh-job-catalog'
import type {} from '@deepseek-ai/dsh-job-matching'
import type { ResumePatchInput } from '@deepseek-ai/dsh-resume-optimizer'
import type {} from '@deepseek-ai/dsh-resume-parser'

export const name = 'tool-career'
export const inject = ['tools', 'systemPrompt', 'career', 'candidateProfiles', 'resumeParser', 'jobCatalog', 'jobMatching', 'resumeOptimizer']
const output = { schema: { type: 'string' as const }, render: (_args: unknown, value: string) => [{ type: 'text' as const, text: value }] }
const owner = { type: 'string' as const, required: true as const, description: 'Candidate owner id.' }
const id = (description: string) => ({ type: 'string' as const, required: true as const, description })
const integer = (description: string) => ({ type: 'integer' as const, required: true as const, description })
const strings = (description: string) => ({ type: 'array' as const, items: { type: 'string' as const }, required: true as const, description })
async function json(value: unknown): Promise<string> { return JSON.stringify(await value, null, 2) }
function operation(value: string): ResumePatchInput['operation'] {
  const parsed: unknown = JSON.parse(value)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('operationJson must be a JSON object')
  return parsed as ResumePatchInput['operation']
}
export function apply(ctx: Context): void {
  ctx.systemPrompt.section({
    name: 'career:workflow',
    order: 90,
    text: [
      'For Career resume optimization, use only the Career tools for profile, job, task, patch, and version changes.',
      'Use ownerId "local:career" for the local Career Portal.',
      'Never invent resume facts. A proposed patch must cite confirmed candidate fact ids and exact JD requirements.',
      'Never approve a pending patch on behalf of the user. The user approves or rejects it in the Career Portal.',
      'Do not use Bash, filesystem, or unrestricted Web tools to mutate Career records.',
    ].join(' '),
  })
  ctx.tools.register(defineTool({ name: 'career_test_connection', description: 'Test the configured AI Career Copilot LLM connection.', parameters: {}, output, execute(_args, exec) { return json(ctx.career.testConnection(exec.signal)) } }))
  ctx.tools.register(defineTool({ name: 'get_candidate_profile', description: 'Read the candidate profile and fact confirmation states.', parameters: { ownerId: owner }, output, execute: args => json(ctx.candidateProfiles.get(args.ownerId) ?? { ownerId: args.ownerId, facts: [] }) }))
  ctx.tools.register(defineTool({ name: 'get_base_resume', description: 'Read one immutable Base Resume version.', parameters: { ownerId: owner, baseResumeVersionId: id('Base Resume version id.') }, output, execute: args => json(ctx.resumeParser.listVersions(args.ownerId).find(item => item.id === args.baseResumeVersionId) ?? { error: 'base resume version not found' }) }))
  ctx.tools.register(defineTool({ name: 'get_job_snapshot', description: 'Read one immutable job snapshot used by an optimization task.', parameters: { ownerId: owner, jobSnapshotId: id('Job snapshot id.') }, output, execute: args => json(ctx.jobCatalog.listSnapshots(args.ownerId).find(item => item.id === args.jobSnapshotId) ?? { error: 'job snapshot not found' }) }))
  ctx.tools.register(defineTool({ name: 'analyze_job_match', description: 'Calculate the evidence-based match report for one imported job.', parameters: { ownerId: owner, jobId: id('Job id.') }, output, execute: args => json(ctx.jobMatching.matchAll(args.ownerId).find(item => item.jobId === args.jobId) ?? { error: 'match report not found' }) }))
  ctx.tools.register(defineTool({ name: 'create_optimization_task', description: 'Create or recover an idempotent resume optimization task.', parameters: { ownerId: owner, candidateProfileVersion: integer('Candidate profile version.'), baseResumeVersionId: id('Base Resume version id.'), jobSnapshotId: id('Job snapshot id.'), idempotencyKey: id('Stable idempotency key.') }, output, execute: args => json(ctx.resumeOptimizer.createTask(args.ownerId, args)) }))
  ctx.tools.register(defineTool({ name: 'propose_resume_patch', description: 'Propose a pending resume patch. Service policy requires confirmed facts and valid JD references.', parameters: { ownerId: owner, taskId: id('Optimization task id.'), expectedTaskRevision: integer('Current task revision.'), operationJson: id('Patch operation JSON.'), candidateFactIds: strings('Confirmed fact ids.'), jdRequirementRefs: strings('Exact JD requirement strings.'), rationale: id('Reason for the change.'), idempotencyKey: id('Stable idempotency key.') }, output, execute: args => json(ctx.resumeOptimizer.addPatch(args.ownerId, args.taskId, args.expectedTaskRevision, { operation: operation(args.operationJson), candidateFactIds: args.candidateFactIds, jdRequirementRefs: args.jdRequirementRefs, rationale: args.rationale, idempotencyKey: args.idempotencyKey })) }))
  ctx.tools.register(defineTool({ name: 'apply_resume_patch', description: 'After every suggestion has been approved or rejected, create a resume version containing only approved patches. Pending suggestions block application; rejecting all suggestions preserves the base resume.', parameters: { ownerId: owner, taskId: id('Optimization task id.'), expectedRevision: integer('Current task revision.') }, output, execute: args => json(ctx.resumeOptimizer.applyTask(args.ownerId, args.taskId, args.expectedRevision)) }))
  ctx.tools.register(defineTool({ name: 'validate_resume_claims', description: 'Validate a proposed patch against confirmed facts, JD references and the immutable Base Resume.', parameters: { ownerId: owner, taskId: id('Optimization task id.'), operationJson: id('Patch operation JSON.'), candidateFactIds: strings('Confirmed fact ids.'), jdRequirementRefs: strings('Exact JD requirement strings.'), rationale: id('Reason for the change.'), idempotencyKey: id('Validation request key.') }, output, execute: args => json(ctx.resumeOptimizer.validateClaims(args.ownerId, args.taskId, { operation: operation(args.operationJson), candidateFactIds: args.candidateFactIds, jdRequirementRefs: args.jdRequirementRefs, rationale: args.rationale, idempotencyKey: args.idempotencyKey })) }))
}

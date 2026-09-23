import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { describe, expect, it } from 'vitest'
import { apply } from '../src/index.ts'

describe('Career Agent tools', () => {
  it('registers the Phase 7 tool surface and fact-safety prompt', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    ctx.provide('career', { testConnection: () => Promise.resolve({ ok: true }) } as never)
    ctx.provide('candidateProfiles', { get: () => undefined } as never)
    ctx.provide('resumeParser', { listVersions: () => [] } as never)
    ctx.provide('jobCatalog', { listSnapshots: () => [] } as never)
    ctx.provide('jobMatching', { matchAll: () => [] } as never)
    ctx.provide('resumeOptimizer', {} as never)
    apply(ctx)
    expect(ctx.tools.schemas().map(tool => tool.name).sort()).toEqual([
      'analyze_job_match', 'apply_resume_patch', 'career_test_connection',
      'create_optimization_task', 'get_base_resume', 'get_candidate_profile',
      'get_job_snapshot', 'propose_resume_patch', 'validate_resume_claims',
    ])
    const prompt = await ctx.systemPrompt.assemble()
    expect(prompt.sections.find(section => section.name === 'career:workflow')?.text)
      .toContain('Never approve a pending patch on behalf of the user')
  })
})

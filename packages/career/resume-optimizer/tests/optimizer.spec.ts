import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { describe, expect, it } from 'vitest'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import ResumeOptimizerService from '../src/index.ts'

const factId = '00000000-0000-4000-8000-000000000011'
const nodeId = '00000000-0000-4000-8000-000000000012'
const baseId = '00000000-0000-4000-8000-000000000013'
const snapshotId = '00000000-0000-4000-8000-000000000014'
const base = {
  id: baseId, ownerId: 'owner-a', version: 1, sourceId: '00000000-0000-4000-8000-000000000015',
  document: {
    id: '00000000-0000-4000-8000-000000000016', ownerId: 'owner-a',
    sourceId: '00000000-0000-4000-8000-000000000015', createdAt: '2026-08-26T00:00:00.000Z',
    nodes: [{ id: nodeId, kind: 'entry' as const, title: 'Experience', text: 'Built services', sourceBlocks: [0], candidateFactIds: [factId] }],
  },
  createdAt: '2026-08-26T00:00:00.000Z',
}
const profile = { ownerId: 'owner-a', version: 2, createdAt: '2026-08-26T00:00:00.000Z', facts: [{
  id: factId, type: 'experience' as const, label: 'Experience', value: 'Built TypeScript services',
  source: { type: 'manual' as const }, confidence: 1, status: 'confirmed' as const,
  createdAt: '2026-08-26T00:00:00.000Z', updatedAt: '2026-08-26T00:00:00.000Z',
}] }
const snapshot = {
  id: snapshotId, ownerId: 'owner-a', jobId: '00000000-0000-4000-8000-000000000017', createdAt: '2026-08-26T00:00:00.000Z',
  job: {
    id: '00000000-0000-4000-8000-000000000017', ownerId: 'owner-a', title: 'Engineer', company: 'Acme',
    responsibilities: ['Build services'], requirements: ['TypeScript'], mustHaveSkills: ['TypeScript'], niceToHaveSkills: [],
    rawText: 'job', contentHash: 'a'.repeat(64), status: 'active' as const,
    source: { type: 'manual' as const, importedAt: '2026-08-26T00:00:00.000Z' },
    createdAt: '2026-08-26T00:00:00.000Z', updatedAt: '2026-08-26T00:00:00.000Z',
  },
}
async function harness(pool = new MemoryMediaPool()) {
  const ctx = new Context()
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility); ctx.provide('storageDomain', facility)
  ctx.provide('candidateProfiles', { versions: () => [profile] } as never)
  ctx.provide('jobCatalog', { listSnapshots: () => [snapshot] } as never)
  ctx.provide('resumeParser', { listVersions: () => [structuredClone(base)] } as never)
  await ctx.plugin(ResumeOptimizerService)
  return { ctx, pool }
}
const create = (ctx: Context) => ctx.resumeOptimizer.createTask('owner-a', {
  candidateProfileVersion: 2, baseResumeVersionId: baseId, jobSnapshotId: snapshotId, idempotencyKey: 'task-1',
})
const patch = { operation: { type: 'replace' as const, targetNodeId: nodeId, text: 'Built TypeScript services' }, candidateFactIds: [factId], jdRequirementRefs: ['TypeScript'], rationale: 'Align confirmed experience', idempotencyKey: 'patch-1' }

describe('ResumeOptimizerService', () => {
  it('previews only approved changes and reopens exported edits without altering old versions', async () => {
    const { ctx } = await harness(); const task = await create(ctx)
    const proposed = await ctx.resumeOptimizer.addPatch('owner-a', task.id, 1, patch)
    expect(ctx.resumeOptimizer.previewTask('owner-a', task.id).nodes[0]?.text).toBe('Built services')
    await expect(ctx.resumeOptimizer.applyTask('owner-a', task.id, 1)).rejects.toMatchObject({ code: 'INVALID_STATE' })
    await ctx.resumeOptimizer.approvePatch('owner-a', proposed.id, 1)
    expect(ctx.resumeOptimizer.previewTask('owner-a', task.id).nodes[0]?.text).toBe(patch.operation.text)
    const exported = await ctx.resumeOptimizer.applyTask('owner-a', task.id, 1)
    const applied = ctx.resumeOptimizer.listPatches('owner-a', task.id)[0]!
    const reset = await ctx.resumeOptimizer.resetPatch('owner-a', applied.id, applied.revision)
    expect(reset.status).toBe('pending')
    expect(ctx.resumeOptimizer.previewTask('owner-a', task.id).nodes[0]?.text).toBe('Built services')
    const edited = await ctx.resumeOptimizer.editPatch('owner-a', reset.id, reset.revision, { ...patch, operation: { ...patch.operation, text: 'Edited services' } })
    expect(edited.status).toBe('pending')
    await ctx.resumeOptimizer.rejectPatch('owner-a', edited.id, edited.revision)
    const saved = await ctx.resumeOptimizer.saveDraft('owner-a', task.id, ctx.resumeOptimizer.listTasks('owner-a')[0]!.revision)
    const next = await ctx.resumeOptimizer.applyTask('owner-a', task.id, saved.revision)
    expect(next.document.nodes[0]?.text).toBe('Built services')
    expect(ctx.resumeOptimizer.listVersions('owner-a').find(v => v.id === exported.id)?.document.nodes[0]?.text).toBe(patch.operation.text)
  })
  it('rejects approving conflicting modifications to one paragraph', async () => {
    const { ctx } = await harness(); const task = await create(ctx)
    const a = await ctx.resumeOptimizer.addPatch('owner-a', task.id, 1, patch)
    const b = await ctx.resumeOptimizer.addPatch('owner-a', task.id, 1, { ...patch, idempotencyKey: 'second' })
    await ctx.resumeOptimizer.approvePatch('owner-a', a.id, 1)
    expect(() => ctx.resumeOptimizer.approvePatch('owner-a', b.id, 1)).toThrow(/同一段落/)
  })

  it('supports idempotent approval, application and undo without mutating the base resume', async () => {
    const { ctx } = await harness(); const task = await create(ctx)
    expect((await create(ctx)).id).toBe(task.id)
    const proposed = await ctx.resumeOptimizer.addPatch('owner-a', task.id, 1, patch)
    expect((await ctx.resumeOptimizer.addPatch('owner-a', task.id, 1, patch)).id).toBe(proposed.id)
    const approved = await ctx.resumeOptimizer.approvePatch('owner-a', proposed.id, 1)
    const version = await ctx.resumeOptimizer.applyTask('owner-a', task.id, 1)
    expect(version.document.nodes[0]?.text).toBe('Built TypeScript services')
    expect(base.document.nodes[0]?.text).toBe('Built services')
    expect((await ctx.resumeOptimizer.applyTask('owner-a', task.id, 2)).id).toBe(version.id)
    const reverted = await ctx.resumeOptimizer.undoTask('owner-a', task.id, 2)
    expect(reverted.status).toBe('reverted')
    expect(ctx.resumeOptimizer.listPatches('owner-a', task.id)[0]).toMatchObject({ id: approved.id, status: 'reverted' })
  })

  it('rejects unconfirmed facts, invalid JD references and stale revisions', async () => {
    const { ctx } = await harness(); const task = await create(ctx)
    await expect(ctx.resumeOptimizer.addPatch('owner-a', task.id, 1, { ...patch, candidateFactIds: [crypto.randomUUID()] }))
      .rejects.toMatchObject({ code: 'POLICY_VIOLATION' })
    await expect(ctx.resumeOptimizer.addPatch('owner-a', task.id, 1, { ...patch, idempotencyKey: 'bad-jd', jdRequirementRefs: ['invented'] }))
      .rejects.toMatchObject({ code: 'POLICY_VIOLATION' })
    const proposed = await ctx.resumeOptimizer.addPatch('owner-a', task.id, 1, patch)
    expect(() => ctx.resumeOptimizer.approvePatch('owner-a', proposed.id, 2))
      .toThrow(expect.objectContaining({ code: 'VERSION_CONFLICT' }))
  })

  it('marks numeric and skill-backed additions high risk and excludes rejected patches', async () => {
    const { ctx } = await harness(); const task = await create(ctx)
    const proposed = await ctx.resumeOptimizer.addPatch('owner-a', task.id, 1, {
      ...patch, idempotencyKey: 'numeric', operation: { type: 'insert', index: 1, text: 'Improved throughput by 20%' },
    })
    expect(proposed.risk).toBe('high')
    await ctx.resumeOptimizer.rejectPatch('owner-a', proposed.id, 1)
    const version = await ctx.resumeOptimizer.applyTask('owner-a', task.id, 1)
    expect(version.appliedPatchIds).toEqual([])
    expect(version.document.nodes).toEqual(base.document.nodes)
  })
})

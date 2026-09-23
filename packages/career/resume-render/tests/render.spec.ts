import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import ResumeRenderService from '../src/index.ts'

const ownerId = 'owner-a'
const baseId = '00000000-0000-4000-8000-000000000101'
const snapshotId = '00000000-0000-4000-8000-000000000102'
const jobId = '00000000-0000-4000-8000-000000000103'
const base = {
  id: baseId, ownerId, version: 1, sourceId: '00000000-0000-4000-8000-000000000104', createdAt: '2026-08-26T00:00:00.000Z',
  document: { id: '00000000-0000-4000-8000-000000000105', ownerId, sourceId: '00000000-0000-4000-8000-000000000104', createdAt: '2026-08-26T00:00:00.000Z', nodes: [
    { id: '00000000-0000-4000-8000-000000000106', kind: 'section' as const, title: '工作经历', text: '构建 TypeScript 服务', sourceBlocks: [0], candidateFactIds: [] },
  ] },
}
const snapshot = { id: snapshotId, ownerId, jobId, createdAt: '2026-08-26T00:00:00.000Z', job: {
  id: jobId, ownerId, title: '高级/工程师', company: '示例:公司', city: '上海', responsibilities: ['Build'], requirements: ['TypeScript'],
  mustHaveSkills: ['TypeScript'], niceToHaveSkills: [], rawText: 'job', contentHash: 'a'.repeat(64), status: 'active' as const,
  source: { type: 'public-url' as const, originalUrl: 'https://example.com/jobs/1', fetchedAt: '2026-08-26T00:00:00.000Z' },
  createdAt: '2026-08-26T00:00:00.000Z', updatedAt: '2026-08-26T00:00:00.000Z',
} }
async function harness(pool = new MemoryMediaPool()) {
  const ctx = new Context(); await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility); ctx.provide('storageDomain', facility)
  ctx.provide('candidateProfiles', { versions: (owner: string) => owner === ownerId ? [{ ownerId, version: 2, facts: [], createdAt: '2026-08-26T00:00:00.000Z' }] : [] } as never)
  ctx.provide('jobCatalog', { listSnapshots: (owner: string) => owner === ownerId ? [snapshot] : [] } as never)
  ctx.provide('jobMatching', { matchAll: (owner: string) => owner === ownerId ? [{ jobId, score: 92, recommendation: 'recommended', calculatedAt: '2026-08-26T00:00:00.000Z' }] : [] } as never)
  ctx.provide('resumeParser', { listVersions: (owner: string) => owner === ownerId ? [structuredClone(base)] : [] } as never)
  ctx.provide('resumeOptimizer', { listVersions: () => [], listTasks: () => [] } as never)
  await ctx.plugin(ResumeRenderService)
  return { ctx, pool }
}
const input = { jobSnapshotId: snapshotId, candidateProfileVersion: 2, baseResumeVersionId: baseId }

describe('ResumeRenderService', () => {
  it('generates versioned DOCX/PDF artifacts with safe names and bound metadata', async () => {
    const { ctx } = await harness()
    const first = await ctx.resumeRender.generate(ownerId, { ...input, format: 'docx' })
    const second = await ctx.resumeRender.generate(ownerId, { ...input, format: 'docx' })
    const pdf = await ctx.resumeRender.generate(ownerId, { ...input, format: 'pdf' })
    expect(first.workspace).toMatchObject({ jobSnapshotId: snapshotId, candidateProfileVersion: 2, baseResumeVersionId: baseId, originalUrl: 'https://example.com/jobs/1', matchResult: { score: 92 } })
    expect(first.artifact.version).toBe(1); expect(second.artifact.version).toBe(2); expect(pdf.artifact.version).toBe(1)
    expect(first.artifact.fileName).not.toMatch(/[/:]/); expect(first.artifact.fileName).toMatch(/\.docx$/)
    const docx = ctx.resumeRender.readArtifact(ownerId, first.artifact.id)
    const zip = await JSZip.loadAsync(docx.content); const documentXml = await zip.file('word/document.xml')?.async('string')
    expect(documentXml).toContain('构建 TypeScript 服务')
    expect(Buffer.from(ctx.resumeRender.readArtifact(ownerId, pdf.artifact.id).content).subarray(0, 5).toString()).toBe('%PDF-')
  })

  it('enforces owner-scoped downloads and valid status transitions', async () => {
    const { ctx } = await harness(); const { workspace, artifact } = await ctx.resumeRender.generate(ownerId, { ...input, format: 'pdf' })
    expect(() => ctx.resumeRender.readArtifact('owner-b', artifact.id)).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }))
    await expect(ctx.resumeRender.updateStatus(ownerId, workspace.id, workspace.revision, 'applied')).rejects.toMatchObject({ code: 'INVALID_STATE' })
    const contacted = await ctx.resumeRender.updateStatus(ownerId, workspace.id, workspace.revision, 'contacted')
    expect((await ctx.resumeRender.updateStatus(ownerId, workspace.id, contacted.revision, 'to-apply')).status).toBe('to-apply')
  })

  it('restores generated artifact metadata and bytes after restart', async () => {
    const first = await harness(); const generated = await first.ctx.resumeRender.generate(ownerId, { ...input, format: 'docx' })
    await first.ctx.fiber.dispose()
    const second = await harness(first.pool)
    expect(second.ctx.resumeRender.listWorkspaces(ownerId)).toHaveLength(1)
    expect(second.ctx.resumeRender.readArtifact(ownerId, generated.artifact.id).content.byteLength).toBe(generated.artifact.bytes)
  })
})

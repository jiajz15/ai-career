import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { describe, expect, it } from 'vitest'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import JobCatalogService from '../src/index.ts'

async function harness(pool = new MemoryMediaPool()) {
  const ctx = new Context()
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  await ctx.plugin(JobCatalogService)
  return { ctx, pool }
}
const input = (rawText: string) => ({
  ownerId: 'owner-a', title: 'Engineer', company: 'Acme', rawText,
  responsibilities: ['Build'], requirements: ['Experience'], mustHaveSkills: ['TypeScript'], niceToHaveSkills: [],
  source: { type: 'public-url' as const, originalUrl: 'https://example.com/jobs/1', fetchedAt: '2026-08-26T00:00:00.000Z' },
})

describe('JobCatalogService', () => {
  it('deduplicates content, updates one source record and keeps snapshots immutable', async () => {
    const { ctx } = await harness()
    const first = await ctx.jobCatalog.import(input('Original job description'))
    const duplicate = await ctx.jobCatalog.import(input('Original job description'))
    expect(duplicate).toMatchObject({ duplicate: true, job: { id: first.job.id } })
    const snapshot = await ctx.jobCatalog.createSnapshot('owner-a', first.job.id)
    const changed = await ctx.jobCatalog.import(input('Updated job description'))
    expect(changed.job.id).toBe(first.job.id)
    expect(ctx.jobCatalog.list('owner-a')).toHaveLength(1)
    expect(ctx.jobCatalog.get('owner-b', first.job.id)).toBeUndefined()
    expect(ctx.jobCatalog.listSnapshots('owner-a')[0]).toEqual(snapshot)
    expect(snapshot.job.rawText).toBe('Original job description')
  })

  it('restores postings and snapshots after restart', async () => {
    const first = await harness()
    const imported = await first.ctx.jobCatalog.import(input('Durable job description'))
    await first.ctx.jobCatalog.createSnapshot('owner-a', imported.job.id)
    await first.ctx.fiber.dispose()
    const second = await harness(first.pool)
    expect(second.ctx.jobCatalog.list('owner-a')).toHaveLength(1)
    expect(second.ctx.jobCatalog.listSnapshots('owner-a')).toHaveLength(1)
  })
})

import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { describe, expect, it } from 'vitest'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import CandidateProfileService, { CandidateProfileError } from '../src/index.ts'

async function harness(pool = new MemoryMediaPool()) {
  const ctx = new Context()
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  await ctx.plugin(CandidateProfileService)
  return { ctx, pool }
}

const skill = (value: string) => ({
  type: 'skill' as const,
  label: 'Skill',
  value,
  source: { type: 'manual' as const },
})

describe('CandidateProfileService', () => {
  it('supports CRUD, transitions and immutable versions', async () => {
    const { ctx } = await harness()
    const created = await ctx.candidateProfiles.create('owner-a')
    const added = await ctx.candidateProfiles.addFact('owner-a', created.version, skill('TypeScript'))
    const factId = added.facts[0]!.id
    expect(added.facts[0]).toMatchObject({ status: 'unconfirmed', confidence: 1 })
    expect(ctx.candidateProfiles.confirmedFacts('owner-a')).toEqual([])

    const confirmed = await ctx.candidateProfiles.confirmFact('owner-a', added.version, factId)
    expect(ctx.candidateProfiles.confirmedFacts('owner-a')).toHaveLength(1)
    const corrected = await ctx.candidateProfiles.correctFact('owner-a', {
      expectedVersion: confirmed.version,
      factId,
      value: 'TypeScript 6',
    })
    expect(corrected.facts[0]).toMatchObject({ value: 'TypeScript 6', status: 'unconfirmed' })
    expect(ctx.candidateProfiles.versions('owner-a').map(item => item.version)).toEqual([1, 2, 3, 4])
    expect(ctx.candidateProfiles.versions('owner-a')[2]!.facts[0]!.value).toBe('TypeScript')

    const removed = await ctx.candidateProfiles.deleteFact('owner-a', corrected.version, factId)
    await expect(ctx.candidateProfiles.delete('owner-a', removed.version)).resolves.toBe(true)
    expect(ctx.candidateProfiles.get('owner-a')).toBeUndefined()
  })

  it('rejects stale versions, invalid transitions and cross-owner reads', async () => {
    const { ctx } = await harness()
    await ctx.candidateProfiles.create('owner-a')
    await ctx.candidateProfiles.create('owner-b')
    const added = await ctx.candidateProfiles.addFact('owner-a', 1, skill('Node.js'))
    const factId = added.facts[0]!.id
    await expect(ctx.candidateProfiles.addFact('owner-a', 1, skill('stale')))
      .rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    const rejected = await ctx.candidateProfiles.rejectFact('owner-a', added.version, factId)
    await expect(ctx.candidateProfiles.confirmFact('owner-a', rejected.version, factId))
      .rejects.toMatchObject({ code: 'INVALID_TRANSITION' })
    expect(ctx.candidateProfiles.get('owner-b')?.facts).toEqual([])
    expect(() => ctx.candidateProfiles.versions('owner-missing'))
      .toThrow(new CandidateProfileError('candidate profile not found', 'NOT_FOUND'))
  })

  it('restores profiles after a storage-backed host restart', async () => {
    const first = await harness()
    await first.ctx.candidateProfiles.create('owner-a')
    await first.ctx.candidateProfiles.addFact('owner-a', 1, skill('Durable'))
    await first.ctx.fiber.dispose()

    const second = await harness(first.pool)
    expect(second.ctx.candidateProfiles.get('owner-a')).toMatchObject({
      ownerId: 'owner-a',
      version: 2,
      facts: [{ value: 'Durable', status: 'unconfirmed' }],
    })
  })
})

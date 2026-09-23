import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import { candidateProfileDomain, candidateProfileSchema, factSourceSchema, factTypeSchema } from './schema.ts'
import type { ProfileAggregate } from './schema.ts'
import type { CandidateFact, CandidateFactInput, CandidateFactStatus, CandidateProfile, CandidateProfilePatch, CandidateProfileVersion } from './types.ts'
export * from './schema.ts'
export type * from './types.ts'

export class CandidateProfileError extends Error {
  constructor(message: string, readonly code: 'INVALID_INPUT' | 'NOT_FOUND' | 'VERSION_CONFLICT' | 'INVALID_TRANSITION') { super(message); this.name = 'CandidateProfileError' }
}
declare module '@deepseek-ai/cordis' { interface Context { candidateProfiles: CandidateProfileService } }
const copy = <T>(value: T): T => structuredClone(value)
function ownerKey(ownerId: string): string {
  const value = ownerId.trim()
  if (!value || value.length > 200) throw new CandidateProfileError('ownerId must be 1-200 characters', 'INVALID_INPUT')
  return value
}
function parseInput(input: CandidateFactInput): Omit<CandidateFact, 'id' | 'status' | 'createdAt' | 'updatedAt'> {
  const type = factTypeSchema.safeParse(input.type), source = factSourceSchema.safeParse(input.source)
  const label = input.label?.trim(), value = input.value?.trim()
  const confidence = input.confidence ?? (input.source?.type === 'manual' ? 1 : 0)
  if (!type.success || !source.success || !label || label.length > 200 || !value || value.length > 20_000 || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new CandidateProfileError('candidate fact input is invalid', 'INVALID_INPUT')
  return { type: type.data, label, value, source: source.data, confidence }
}

export class CandidateProfileService extends TypertRemoteService {
  static inject = ['storageDomain']
  private table?: KvTable<string, ProfileAggregate>
  constructor(ctx: Context) { super(ctx, 'candidateProfiles') }
  protected async [TypertRemoteService.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(candidateProfileDomain)
    this.ctx.effect(() => () => domain.close(), 'candidateProfiles.domainClose')
    this.table = domain.table('profiles')
  }
  @Remote('create')
  async create(ownerId: string): Promise<CandidateProfile> {
    const key = ownerKey(ownerId)
    if (this.requireTable().get(key)) throw new CandidateProfileError('candidate profile already exists', 'VERSION_CONFLICT')
    const now = new Date().toISOString()
    const current = candidateProfileSchema.parse({ ownerId: key, version: 1, facts: [], createdAt: now, updatedAt: now })
    await this.requireTable().put(key, { current, versions: [{ ownerId: key, version: 1, facts: [], createdAt: now }] })
    return copy(current)
  }
  @Remote('get')
  get(ownerId: string): CandidateProfile | undefined { return copy(this.requireTable().get(ownerKey(ownerId))?.current) }
  @Remote('versions')
  versions(ownerId: string): CandidateProfileVersion[] { return copy(this.require(ownerKey(ownerId)).versions) }
  @Remote('confirmedFacts')
  confirmedFacts(ownerId: string): CandidateFact[] { return copy(this.require(ownerKey(ownerId)).current.facts.filter(f => f.status === 'confirmed')) }
  @Remote('addFact')
  addFact(ownerId: string, expectedVersion: number, input: CandidateFactInput): Promise<CandidateProfile> {
    const parsed = parseInput(input), now = new Date().toISOString()
    return this.mutate(ownerId, expectedVersion, facts => [...facts, { ...parsed, id: randomUUID(), status: 'unconfirmed', createdAt: now, updatedAt: now }])
  }
  addFacts(
    ownerId: string,
    expectedVersion: number,
    inputs: readonly CandidateFactInput[],
  ): Promise<CandidateProfile> {
    if (inputs.length === 0 || inputs.length > 500) {
      throw new CandidateProfileError('candidate fact batch must contain 1-500 facts', 'INVALID_INPUT')
    }
    const parsed = inputs.map(parseInput)
    const now = new Date().toISOString()
    return this.mutate(ownerId, expectedVersion, facts => [
      ...facts,
      ...parsed.map(fact => ({
        ...fact,
        id: randomUUID(),
        status: 'unconfirmed' as const,
        createdAt: now,
        updatedAt: now,
      })),
    ])
  }
  @Remote('correctFact')
  correctFact(ownerId: string, patch: CandidateProfilePatch): Promise<CandidateProfile> {
    return this.mutate(ownerId, patch.expectedVersion, facts => facts.map((fact) => {
      if (fact.id !== patch.factId) return fact
      const parsed = parseInput({
        type: patch.type ?? fact.type,
        label: patch.label ?? fact.label,
        value: patch.value ?? fact.value,
        source: patch.source ?? fact.source,
        confidence: patch.confidence ?? fact.confidence,
      })
      return { ...fact, ...parsed, status: 'unconfirmed', updatedAt: new Date().toISOString() }
    }), patch.factId)
  }
  @Remote('confirmFact')
  confirmFact(ownerId: string, expectedVersion: number, factId: string): Promise<CandidateProfile> {
    return this.transition(ownerId, expectedVersion, factId, 'confirmed')
  }
  @Remote('rejectFact')
  rejectFact(ownerId: string, expectedVersion: number, factId: string): Promise<CandidateProfile> {
    return this.transition(ownerId, expectedVersion, factId, 'rejected')
  }
  @Remote('deleteFact')
  deleteFact(ownerId: string, expectedVersion: number, factId: string): Promise<CandidateProfile> {
    return this.mutate(ownerId, expectedVersion, facts => facts.filter(fact => fact.id !== factId), factId)
  }
  @Remote('delete')
  async delete(ownerId: string, expectedVersion: number): Promise<boolean> {
    const key = ownerKey(ownerId), aggregate = this.require(key)
    this.expectVersion(aggregate.current, expectedVersion)
    return await this.requireTable().delete(key)
  }
  private transition(
    ownerId: string,
    expectedVersion: number,
    factId: string,
    status: Exclude<CandidateFactStatus, 'unconfirmed'>,
  ): Promise<CandidateProfile> {
    return this.mutate(ownerId, expectedVersion, facts => facts.map((fact) => {
      if (fact.id !== factId) return fact
      if (fact.status !== 'unconfirmed') {
        throw new CandidateProfileError(
          'only unconfirmed facts can be confirmed or rejected',
          'INVALID_TRANSITION',
        )
      }
      return { ...fact, status, updatedAt: new Date().toISOString() }
    }), factId)
  }
  private async mutate(
    ownerId: string,
    expectedVersion: number,
    change: (facts: CandidateFact[]) => CandidateFact[],
    requiredFactId?: string,
  ): Promise<CandidateProfile> {
    const key = ownerKey(ownerId)
    try {
      const next = await this.requireTable().update(key, (aggregate) => {
        this.expectVersion(aggregate.current, expectedVersion)
        if (requiredFactId !== undefined
          && !aggregate.current.facts.some(fact => fact.id === requiredFactId)) {
          throw new CandidateProfileError('candidate fact not found', 'NOT_FOUND')
        }
        const now = new Date().toISOString()
        const current = candidateProfileSchema.parse({
          ...aggregate.current,
          version: aggregate.current.version + 1,
          facts: change(copy(aggregate.current.facts)),
          updatedAt: now,
        })
        const version = {
          ownerId: key,
          version: current.version,
          facts: copy(current.facts),
          createdAt: now,
        }
        return { current, versions: [...aggregate.versions, version] }
      })
      return copy(next.current)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'missing-key') {
        throw new CandidateProfileError('candidate profile not found', 'NOT_FOUND')
      }
      throw error
    }
  }
  private expectVersion(profile: CandidateProfile, expected: number): void {
    if (!Number.isSafeInteger(expected) || expected < 1) throw new CandidateProfileError('expectedVersion must be positive', 'INVALID_INPUT')
    if (profile.version !== expected) throw new CandidateProfileError('candidate profile version conflict', 'VERSION_CONFLICT')
  }
  private require(ownerId: string): ProfileAggregate {
    const value = this.requireTable().get(ownerId)
    if (!value) throw new CandidateProfileError('candidate profile not found', 'NOT_FOUND')
    return value
  }
  private requireTable(): KvTable<string, ProfileAggregate> {
    if (!this.table) throw new Error('candidate profile service is not initialized')
    return this.table
  }
}
export default CandidateProfileService

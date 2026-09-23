import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import { jobCatalogDomain, normalizedJobSchema } from './schema.ts'
import type { JobImportInput, JobPosting, JobSnapshot, JobStatus } from './types.ts'
export * from './schema.ts'
export type * from './types.ts'

export class JobCatalogError extends Error {
  constructor(message: string, readonly code: 'INVALID_INPUT' | 'NOT_FOUND') {
    super(message); this.name = 'JobCatalogError'
  }
}
declare module '@deepseek-ai/cordis' { interface Context { jobCatalog: JobCatalogService } }
const copy = <T>(value: T): T => structuredClone(value)
const owner = (value: string): string => {
  const result = value.trim()
  if (!result || result.length > 200) throw new JobCatalogError('invalid ownerId', 'INVALID_INPUT')
  return result
}
const canonicalUrl = (value: string): string => {
  const url = new URL(value)
  url.hash = ''
  return url.toString()
}
const originalUrl = (source: JobImportInput['source']): string | undefined => {
  const value = source.originalUrl
  return value === undefined ? undefined : canonicalUrl(value)
}

export class JobCatalogService extends TypertRemoteService {
  static inject = ['storageDomain']
  private postings?: KvTable<string, JobPosting>
  private snapshots?: KvTable<string, JobSnapshot>
  constructor(ctx: Context) { super(ctx, 'jobCatalog') }
  protected async [TypertRemoteService.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(jobCatalogDomain)
    this.ctx.effect(() => () => domain.close(), 'jobCatalog.domainClose')
    this.postings = domain.table('postings'); this.snapshots = domain.table('snapshots')
  }
  async import(input: JobImportInput): Promise<{ job: JobPosting; duplicate: boolean }> {
    const ownerId = owner(input.ownerId)
    const normalized = normalizedJobSchema.parse({
      title: input.title.trim(), company: input.company.trim(), rawText: input.rawText.trim(),
      responsibilities: input.responsibilities, requirements: input.requirements,
      mustHaveSkills: input.mustHaveSkills, niceToHaveSkills: input.niceToHaveSkills,
      ...(input.city === undefined ? {} : { city: input.city }),
      ...(input.salary === undefined ? {} : { salary: input.salary }),
    })
    const contentHash = createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
    const owned = this.list(ownerId)
    const duplicate = owned.find(job => job.contentHash === contentHash)
    if (duplicate) return { job: duplicate, duplicate: true }
    const sourceUrl = originalUrl(input.source)
    const existing = sourceUrl === undefined ? undefined : owned.find((job) => {
      const current = originalUrl(job.source)
      return current === sourceUrl
    })
    const now = new Date().toISOString()
    const job: JobPosting = {
      ...normalized, id: existing?.id ?? randomUUID(), ownerId, contentHash,
      status: existing?.status ?? 'active', source: copy(input.source),
      createdAt: existing?.createdAt ?? now, updatedAt: now,
    }
    await this.postingTable().put(job.id, job)
    return { job: copy(job), duplicate: false }
  }
  @Remote('list')
  list(ownerId: string): JobPosting[] {
    const key = owner(ownerId)
    return [...this.postingTable().entries()].flatMap(([, value]) => value.ownerId === key ? [copy(value)] : [])
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }
  @Remote('get')
  get(ownerId: string, jobId: string): JobPosting | undefined {
    const value = this.postingTable().get(jobId)
    return value?.ownerId === owner(ownerId) ? copy(value) : undefined
  }
  @Remote('setStatus')
  async setStatus(ownerId: string, jobId: string, status: JobStatus): Promise<JobPosting> {
    if (!['active', 'saved', 'ignored', 'expired'].includes(status)) {
      throw new JobCatalogError('invalid job status', 'INVALID_INPUT')
    }
    const current = this.require(ownerId, jobId)
    const next = { ...current, status, updatedAt: new Date().toISOString() }
    await this.postingTable().put(jobId, next)
    return copy(next)
  }
  @Remote('delete')
  async delete(ownerId: string, jobId: string): Promise<boolean> {
    const current = this.require(ownerId, jobId)
    return await this.postingTable().delete(current.id)
  }
  @Remote('createSnapshot')
  async createSnapshot(ownerId: string, jobId: string): Promise<JobSnapshot> {
    const job = this.require(ownerId, jobId)
    const snapshot: JobSnapshot = {
      id: randomUUID(), ownerId: job.ownerId, jobId: job.id,
      job: copy(job), createdAt: new Date().toISOString(),
    }
    await this.snapshotTable().put(snapshot.id, snapshot)
    return copy(snapshot)
  }
  @Remote('listSnapshots')
  listSnapshots(ownerId: string, jobId?: string): JobSnapshot[] {
    const key = owner(ownerId)
    return [...this.snapshotTable().entries()].flatMap(([, value]) => value.ownerId === key
      && (jobId === undefined || value.jobId === jobId) ? [copy(value)] : [])
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  private require(ownerId: string, jobId: string): JobPosting {
    const value = this.get(ownerId, jobId)
    if (!value) throw new JobCatalogError('job posting not found', 'NOT_FOUND')
    return value
  }
  private postingTable(): KvTable<string, JobPosting> {
    if (!this.postings) throw new Error('job catalog is not initialized')
    return this.postings
  }
  private snapshotTable(): KvTable<string, JobSnapshot> {
    if (!this.snapshots) throw new Error('job catalog is not initialized')
    return this.snapshots
  }
}
export default JobCatalogService

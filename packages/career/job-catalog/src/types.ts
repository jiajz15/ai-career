export type JobStatus = 'active' | 'saved' | 'ignored' | 'expired'
export type JobSourceReference =
  | { type: 'manual'; originalUrl?: string | undefined; importedAt: string }
  | { type: 'public-url'; originalUrl: string; fetchedAt: string; publishedAt?: string | undefined }
  | {
    type: 'jobfindsme'
    originalUrl: string
    sourceName: string
    fetchedAt: string
    publishedAt?: string | undefined
  }
export interface NormalizedJob {
  title: string
  company: string
  city?: string | undefined
  salary?: string | undefined
  responsibilities: string[]
  requirements: string[]
  mustHaveSkills: string[]
  niceToHaveSkills: string[]
  rawText: string
}
export interface JobPosting extends NormalizedJob {
  id: string
  ownerId: string
  contentHash: string
  status: JobStatus
  source: JobSourceReference
  createdAt: string
  updatedAt: string
}
export interface JobSnapshot {
  id: string
  ownerId: string
  jobId: string
  job: JobPosting
  createdAt: string
}
export interface JobImportInput extends NormalizedJob {
  ownerId: string
  source: JobSourceReference
}

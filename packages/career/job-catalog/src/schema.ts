import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'

const text = z.string().min(1).max(100_000)
const source = z.discriminatedUnion('type', [
  z.object({ type: z.literal('manual'), originalUrl: z.url().optional(), importedAt: z.iso.datetime() }).strict(),
  z.object({ type: z.literal('public-url'), originalUrl: z.url(), fetchedAt: z.iso.datetime(), publishedAt: z.string().optional() }).strict(),
  z.object({
    type: z.literal('jobfindsme'), originalUrl: z.url(), sourceName: z.string().min(1).max(120),
    fetchedAt: z.iso.datetime(), publishedAt: z.string().optional(),
  }).strict(),
])
export const normalizedJobSchema = z.object({
  title: z.string().min(1).max(300),
  company: z.string().min(1).max(300),
  city: z.string().max(200).optional(),
  salary: z.string().max(200).optional(),
  responsibilities: z.array(z.string().min(1).max(2_000)).max(100),
  requirements: z.array(z.string().min(1).max(2_000)).max(100),
  mustHaveSkills: z.array(z.string().min(1).max(200)).max(100),
  niceToHaveSkills: z.array(z.string().min(1).max(200)).max(100),
  rawText: text,
}).strict()
export const jobPostingSchema = normalizedJobSchema.extend({
  id: z.uuid(), ownerId: z.string().min(1).max(200),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  status: z.enum(['active', 'saved', 'ignored', 'expired']), source,
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
}).strict()
export const jobSnapshotSchema = z.object({
  id: z.uuid(), ownerId: z.string().min(1).max(200),
  jobId: z.uuid(), job: jobPostingSchema, createdAt: z.iso.datetime(),
}).strict()
export const jobCatalogDomain = defineDomain({
  name: 'career_job_catalog', version: 1,
  tables: {
    postings: domainTable<string, z.infer<typeof jobPostingSchema>>(jobPostingSchema),
    snapshots: domainTable<string, z.infer<typeof jobSnapshotSchema>>(jobSnapshotSchema),
  },
})

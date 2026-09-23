import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'

export const workspaceStatusSchema = z.enum(['to-contact', 'contacted', 'to-apply', 'applied', 'interviewing', 'offer', 'rejected', 'abandoned'])
export const jobWorkspaceSchema = z.object({
  id: z.uuid(), ownerId: z.string().min(1).max(200), jobId: z.uuid(), jobSnapshotId: z.uuid(),
  matchResult: z.object({ score: z.number(), recommendation: z.string().min(1), calculatedAt: z.iso.datetime() }).strict().optional(),
  candidateProfileVersion: z.number().int().positive(), baseResumeVersionId: z.uuid(), resumeVersionId: z.uuid().optional(),
  appliedPatchIds: z.array(z.uuid()), artifactIds: z.array(z.uuid()), originalUrl: z.url().optional(),
  company: z.string().min(1).max(500), title: z.string().min(1).max(500), city: z.string().max(500).optional(),
  status: workspaceStatusSchema, revision: z.number().int().positive(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
}).strict()
export const generatedArtifactSchema = z.object({
  id: z.uuid(), ownerId: z.string().min(1).max(200), workspaceId: z.uuid(), jobSnapshotId: z.uuid(),
  candidateProfileVersion: z.number().int().positive(), baseResumeVersionId: z.uuid(), resumeVersionId: z.uuid().optional(),
  appliedPatchIds: z.array(z.uuid()), format: z.enum(['docx', 'pdf']), version: z.number().int().positive(),
  fileName: z.string().min(1).max(180), mediaType: z.string().min(1).max(200), bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/), createdAt: z.iso.datetime(),
}).strict()
const artifactContentSchema = z.object({ contentBase64: z.string().min(1) }).strict()
export const resumeRenderDomain = defineDomain({
  name: 'career_resume_render', version: 1,
  tables: {
    workspaces: domainTable<string, z.infer<typeof jobWorkspaceSchema>>(jobWorkspaceSchema),
    artifacts: domainTable<string, z.infer<typeof generatedArtifactSchema>>(generatedArtifactSchema),
    contents: domainTable<string, z.infer<typeof artifactContentSchema>>(artifactContentSchema),
  },
})

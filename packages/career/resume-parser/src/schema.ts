import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'

const mediaType = z.enum([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
])
const textBlock = z.object({
  kind: z.enum(['paragraph', 'heading', 'table']),
  text: z.string().min(1),
  page: z.number().int().positive().optional(),
  index: z.number().int().nonnegative(),
}).strict()
const documentNode = z.object({
  id: z.string().uuid(),
  kind: z.enum(['section', 'entry', 'paragraph', 'table']),
  title: z.string().optional(),
  text: z.string(),
  sourceBlocks: z.array(z.number().int().nonnegative()),
  candidateFactIds: z.array(z.string().uuid()),
}).strict()
const resumeDocument = z.object({
  id: z.string().uuid(),
  ownerId: z.string().min(1).max(200),
  sourceId: z.string().uuid(),
  nodes: z.array(documentNode),
  createdAt: z.string().datetime(),
}).strict()
export const resumeSourceSchema = z.object({
  id: z.string().uuid(),
  ownerId: z.string().min(1).max(200),
  fileName: z.string().min(1).max(255),
  mediaType,
  bytes: z.number().int().positive().max(10 * 1024 * 1024),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  contentBase64: z.string().min(1),
  status: z.enum(['pending', 'running', 'succeeded', 'failed']),
  errorCode: z.string().optional(),
  errorMessage: z.string().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict()
export const baseResumeVersionSchema = z.object({
  id: z.string().uuid(),
  ownerId: z.string().min(1).max(200),
  version: z.number().int().positive(),
  sourceId: z.string().uuid(),
  document: resumeDocument,
  createdAt: z.string().datetime(),
}).strict()
export const parsedResumeSchema = z.object({
  blocks: z.array(textBlock).max(20_000),
  scanned: z.boolean(),
})
export const resumeDomain = defineDomain({
  name: 'career_resume',
  version: 1,
  tables: {
    sources: domainTable<string, z.infer<typeof resumeSourceSchema>>(resumeSourceSchema),
    versions: domainTable<string, z.infer<typeof baseResumeVersionSchema>>(baseResumeVersionSchema),
  },
})

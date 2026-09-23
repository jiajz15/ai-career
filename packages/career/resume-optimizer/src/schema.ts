import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'

const operation = z.discriminatedUnion('type', [
  z.object({ type: z.literal('insert'), index: z.number().int().nonnegative(), title: z.string().max(500).optional(), text: z.string().min(1).max(20_000) }).strict(),
  z.object({ type: z.literal('replace'), targetNodeId: z.uuid(), title: z.string().max(500).optional(), text: z.string().min(1).max(20_000) }).strict(),
  z.object({ type: z.literal('delete'), targetNodeId: z.uuid() }).strict(),
  z.object({ type: z.literal('reorder'), targetNodeId: z.uuid(), toIndex: z.number().int().nonnegative() }).strict(),
])
export const optimizationTaskSchema = z.object({
  id: z.uuid(), ownerId: z.string().min(1).max(200), candidateProfileVersion: z.number().int().positive(),
  baseResumeVersionId: z.uuid(), jobSnapshotId: z.uuid(), status: z.enum(['draft', 'applied', 'reverted']),
  revision: z.number().int().positive(), idempotencyKey: z.string().min(1).max(200),
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
}).strict()
export const resumePatchSchema = z.object({
  id: z.uuid(), ownerId: z.string().min(1).max(200), taskId: z.uuid(), operation,
  risk: z.enum(['low', 'medium', 'high']), candidateFactIds: z.array(z.uuid()).min(1).max(100),
  jdRequirementRefs: z.array(z.string().min(1).max(2_000)).min(1).max(100), rationale: z.string().min(1).max(2_000),
  status: z.enum(['pending', 'approved', 'rejected', 'applied', 'reverted']), revision: z.number().int().positive(),
  idempotencyKey: z.string().min(1).max(200), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
}).strict()
const documentNode = z.object({
  id: z.uuid(), kind: z.enum(['section', 'entry', 'paragraph', 'table']), title: z.string().optional(),
  text: z.string(), sourceBlocks: z.array(z.number().int().nonnegative()), candidateFactIds: z.array(z.uuid()),
}).strict()
const document = z.object({
  id: z.uuid(), ownerId: z.string().min(1).max(200), sourceId: z.uuid(), nodes: z.array(documentNode),
  createdAt: z.iso.datetime(),
}).strict()
export const resumeVersionSchema = z.object({
  id: z.uuid(), ownerId: z.string().min(1).max(200), taskId: z.uuid(), baseResumeVersionId: z.uuid(),
  document, appliedPatchIds: z.array(z.uuid()), createdAt: z.iso.datetime(),
}).strict()
export const resumeOptimizerDomain = defineDomain({
  name: 'career_resume_optimizer', version: 1,
  tables: {
    tasks: domainTable<string, z.infer<typeof optimizationTaskSchema>>(optimizationTaskSchema),
    patches: domainTable<string, z.infer<typeof resumePatchSchema>>(resumePatchSchema),
    versions: domainTable<string, z.infer<typeof resumeVersionSchema>>(resumeVersionSchema),
  },
})

import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'

export const factTypeSchema = z.enum([
  'identity', 'contact', 'summary', 'skill', 'education', 'experience',
  'project', 'achievement', 'certification', 'language', 'other',
])
export const factSourceSchema = z.object({
  type: z.enum(['manual', 'resume', 'import']),
  referenceId: z.string().min(1).optional(),
  location: z.string().min(1).optional(),
}).strict()
export const candidateFactSchema = z.object({
  id: z.string().uuid(),
  type: factTypeSchema,
  label: z.string().trim().min(1).max(200),
  value: z.string().trim().min(1).max(20_000),
  source: factSourceSchema,
  confidence: z.number().min(0).max(1),
  status: z.enum(['unconfirmed', 'confirmed', 'rejected']),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict()
export const candidateProfileSchema = z.object({
  ownerId: z.string().trim().min(1).max(200),
  version: z.number().int().positive(),
  facts: z.array(candidateFactSchema).max(5_000),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict()
export const candidateProfileVersionSchema = z.object({
  ownerId: z.string().trim().min(1).max(200),
  version: z.number().int().positive(),
  facts: z.array(candidateFactSchema).max(5_000),
  createdAt: z.string().datetime(),
}).strict()
export const profileAggregateSchema = z.object({
  current: candidateProfileSchema,
  versions: z.array(candidateProfileVersionSchema).min(1),
}).strict()
export type ProfileAggregate = z.infer<typeof profileAggregateSchema>
export const candidateProfileDomain = defineDomain({
  name: 'candidate_profile',
  version: 1,
  tables: {
    profiles: domainTable<string, ProfileAggregate>(profileAggregateSchema),
  },
})

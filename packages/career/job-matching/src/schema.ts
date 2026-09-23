import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'

const shortList = z.array(z.string().min(1).max(200)).max(100)
export const jobPreferenceSchema = z.object({
  ownerId: z.string().min(1).max(200), locations: shortList,
  minimumSalary: z.number().nonnegative().optional(), educationLevels: shortList,
  minimumExperienceYears: z.number().nonnegative().max(80).optional(), desiredSkills: shortList,
  jobTypes: shortList.default([]), excludedConditions: shortList.default([]),
  updatedAt: z.iso.datetime(),
}).strict()
export const customizationTargetSchema = z.object({
  id: z.uuid(), ownerId: z.string().min(1).max(200), jobId: z.uuid(),
  jobSnapshotId: z.uuid(), baseResumeVersionId: z.uuid(), createdAt: z.iso.datetime(),
}).strict()
export const jobMatchingDomain = defineDomain({
  name: 'career_job_matching', version: 1,
  tables: {
    preferences: domainTable<string, z.infer<typeof jobPreferenceSchema>>(jobPreferenceSchema),
    targets: domainTable<string, z.infer<typeof customizationTargetSchema>>(customizationTargetSchema),
  },
})
export const matchAnalysisSchema = z.object({
  ownerId: z.string().min(1).max(200), jobId: z.uuid(), baseResumeVersionId: z.uuid(),
  profileVersion: z.number().int().nonnegative().optional(), preferenceUpdatedAt: z.iso.datetime(),
  jobUpdatedAt: z.iso.datetime(), score: z.number().int().min(0).max(100),
  recommendation: z.enum(['recommended', 'worth-trying', 'not-recommended']),
  hardFailures: shortList, evidence: shortList, gaps: shortList,
  missingInformation: shortList, uncertainties: shortList,
  explanation: z.string().min(1).max(5_000), calculatedAt: z.iso.datetime(),
  modelAnalyzed: z.literal(true),
}).strict()
export const jobMatchAnalysisDomain = defineDomain({
  name: 'career_job_match_analysis', version: 1,
  tables: { reports: domainTable<string, z.infer<typeof matchAnalysisSchema>>(matchAnalysisSchema) },
})

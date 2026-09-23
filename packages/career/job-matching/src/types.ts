export interface JobPreference {
  ownerId: string
  locations: string[]
  minimumSalary?: number | undefined
  educationLevels: string[]
  minimumExperienceYears?: number | undefined
  desiredSkills: string[]
  jobTypes: string[]
  excludedConditions: string[]
  updatedAt: string
}
export type MatchRecommendation = 'recommended' | 'worth-trying' | 'not-recommended'
export interface MatchReport {
  jobId: string
  score: number
  recommendation: MatchRecommendation
  hardFailures: string[]
  evidence: string[]
  gaps: string[]
  missingInformation: string[]
  uncertainties: string[]
  explanation: string
  profileVersion?: number | undefined
  preferenceUpdatedAt: string
  calculatedAt: string
  baseResumeVersionId?: string | undefined
  modelAnalyzed?: boolean | undefined
}
export interface ResumeCustomizationTarget {
  id: string
  ownerId: string
  jobId: string
  jobSnapshotId: string
  baseResumeVersionId: string
  createdAt: string
}
export interface JobPreferenceInput {
  locations?: string[] | undefined
  minimumSalary?: number | undefined
  educationLevels?: string[] | undefined
  minimumExperienceYears?: number | undefined
  desiredSkills?: string[] | undefined
  jobTypes?: string[] | undefined
  excludedConditions?: string[] | undefined
}

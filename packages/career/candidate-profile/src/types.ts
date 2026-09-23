export type CandidateFactStatus = 'unconfirmed' | 'confirmed' | 'rejected'
export type CandidateFactType =
  | 'identity' | 'contact' | 'summary' | 'skill' | 'education' | 'experience'
  | 'project' | 'achievement' | 'certification' | 'language' | 'other'
export interface CandidateFactSource {
  type: 'manual' | 'resume' | 'import'
  referenceId?: string | undefined
  location?: string | undefined
}
export interface CandidateFact {
  id: string
  type: CandidateFactType
  label: string
  value: string
  source: CandidateFactSource
  confidence: number
  status: CandidateFactStatus
  createdAt: string
  updatedAt: string
}
export interface CandidateProfile {
  ownerId: string
  version: number
  facts: CandidateFact[]
  createdAt: string
  updatedAt: string
}
export interface CandidateProfileVersion {
  ownerId: string
  version: number
  facts: CandidateFact[]
  createdAt: string
}
export interface CandidateFactInput {
  type: CandidateFactType
  label: string
  value: string
  source: CandidateFactSource
  confidence?: number
}
export interface CandidateProfilePatch extends Partial<CandidateFactInput> {
  expectedVersion: number
  factId: string
}

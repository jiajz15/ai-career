export type ArtifactFormat = 'docx' | 'pdf'
export type JobWorkspaceStatus = 'to-contact' | 'contacted' | 'to-apply' | 'applied' | 'interviewing' | 'offer' | 'rejected' | 'abandoned'

export interface JobWorkspace {
  id: string
  ownerId: string
  jobId: string
  jobSnapshotId: string
  matchResult?: { score: number; recommendation: string; calculatedAt: string } | undefined
  candidateProfileVersion: number
  baseResumeVersionId: string
  resumeVersionId?: string | undefined
  appliedPatchIds: string[]
  artifactIds: string[]
  originalUrl?: string | undefined
  company: string
  title: string
  city?: string | undefined
  status: JobWorkspaceStatus
  revision: number
  createdAt: string
  updatedAt: string
}

export interface GeneratedArtifact {
  id: string
  ownerId: string
  workspaceId: string
  jobSnapshotId: string
  candidateProfileVersion: number
  baseResumeVersionId: string
  resumeVersionId?: string | undefined
  appliedPatchIds: string[]
  format: ArtifactFormat
  version: number
  fileName: string
  mediaType: string
  bytes: number
  sha256: string
  createdAt: string
}

export interface ArtifactDownload extends GeneratedArtifact { content: Uint8Array }
export interface GenerateArtifactInput {
  jobSnapshotId: string
  candidateProfileVersion: number
  baseResumeVersionId: string
  resumeVersionId?: string | undefined
  format: ArtifactFormat
}

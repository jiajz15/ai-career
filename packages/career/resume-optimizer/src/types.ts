import type { ResumeDocument } from '@deepseek-ai/dsh-resume-parser'

export type OptimizationTaskStatus = 'draft' | 'applied' | 'reverted'
export type ResumePatchStatus = 'pending' | 'approved' | 'rejected' | 'applied' | 'reverted'
export type ResumePatchRisk = 'low' | 'medium' | 'high'
export type ResumePatchOperation =
  | { type: 'insert'; index: number; title?: string | undefined; text: string }
  | { type: 'replace'; targetNodeId: string; title?: string | undefined; text: string }
  | { type: 'delete'; targetNodeId: string }
  | { type: 'reorder'; targetNodeId: string; toIndex: number }
export interface OptimizationTask {
  id: string
  ownerId: string
  candidateProfileVersion: number
  baseResumeVersionId: string
  jobSnapshotId: string
  status: OptimizationTaskStatus
  revision: number
  idempotencyKey: string
  createdAt: string
  updatedAt: string
}
export interface ResumePatch {
  id: string
  ownerId: string
  taskId: string
  operation: ResumePatchOperation
  risk: ResumePatchRisk
  candidateFactIds: string[]
  jdRequirementRefs: string[]
  rationale: string
  status: ResumePatchStatus
  revision: number
  idempotencyKey: string
  createdAt: string
  updatedAt: string
}
export interface ResumeVersion {
  id: string
  ownerId: string
  taskId: string
  baseResumeVersionId: string
  document: ResumeDocument
  appliedPatchIds: string[]
  createdAt: string
}
export interface ResumePatchInput {
  operation: ResumePatchOperation
  candidateFactIds: string[]
  jdRequirementRefs: string[]
  rationale: string
  idempotencyKey: string
}

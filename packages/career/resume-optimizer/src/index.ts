import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-candidate-profile'
import type { CandidateFact } from '@deepseek-ai/dsh-candidate-profile'
import type {} from '@deepseek-ai/dsh-job-catalog'
import type {} from '@deepseek-ai/dsh-resume-parser'
import type { ResumeDocument, ResumeDocumentNode } from '@deepseek-ai/dsh-resume-parser'
import { optimizationTaskSchema, resumeOptimizerDomain, resumePatchSchema } from './schema.ts'
import type { OptimizationTask, ResumePatch, ResumePatchInput, ResumePatchRisk, ResumeVersion } from './types.ts'
export * from './schema.ts'
export type * from './types.ts'

export class ResumeOptimizerError extends Error {
  constructor(message: string, readonly code: 'INVALID_INPUT' | 'NOT_FOUND' | 'VERSION_CONFLICT' | 'INVALID_STATE' | 'POLICY_VIOLATION') {
    super(message); this.name = 'ResumeOptimizerError'
  }
}
declare module '@deepseek-ai/cordis' { interface Context { resumeOptimizer: ResumeOptimizerService } }
const copy = <T>(value: T): T => structuredClone(value)
const key = (value: string): string => {
  const result = value.trim()
  if (!result || result.length > 200) throw new ResumeOptimizerError('invalid idempotency key', 'INVALID_INPUT')
  return result
}

export class ResumeOptimizerService extends TypertRemoteService {
  static inject = ['storageDomain', 'candidateProfiles', 'jobCatalog', 'resumeParser']
  private tasks?: KvTable<string, OptimizationTask>
  private patches?: KvTable<string, ResumePatch>
  private versions?: KvTable<string, ResumeVersion>
  constructor(ctx: Context) { super(ctx, 'resumeOptimizer') }
  protected async [TypertRemoteService.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(resumeOptimizerDomain)
    this.ctx.effect(() => () => domain.close(), 'resumeOptimizer.domainClose')
    this.tasks = domain.table('tasks'); this.patches = domain.table('patches'); this.versions = domain.table('versions')
  }
  @Remote('createTask')
  async createTask(ownerId: string, input: {
    candidateProfileVersion: number
    baseResumeVersionId: string
    jobSnapshotId: string
    idempotencyKey: string
  }): Promise<OptimizationTask> {
    const requestKey = key(input.idempotencyKey)
    const existing = this.listTasks(ownerId).find(task => task.idempotencyKey === requestKey)
    if (existing !== undefined) return existing
    if (!this.ctx.candidateProfiles.versions(ownerId).some(item => item.version === input.candidateProfileVersion)) {
      throw new ResumeOptimizerError('candidate profile version not found', 'NOT_FOUND')
    }
    if (!this.ctx.resumeParser.listVersions(ownerId).some(item => item.id === input.baseResumeVersionId)) {
      throw new ResumeOptimizerError('base resume version not found', 'NOT_FOUND')
    }
    if (!this.ctx.jobCatalog.listSnapshots(ownerId).some(item => item.id === input.jobSnapshotId)) {
      throw new ResumeOptimizerError('job snapshot not found', 'NOT_FOUND')
    }
    const now = new Date().toISOString()
    const task = optimizationTaskSchema.parse({
      id: randomUUID(), ownerId, ...input, idempotencyKey: requestKey,
      status: 'draft', revision: 1, createdAt: now, updatedAt: now,
    })
    await this.taskTable().put(task.id, task)
    return copy(task)
  }
  @Remote('addPatch')
  async addPatch(ownerId: string, taskId: string, expectedTaskRevision: number, input: ResumePatchInput): Promise<ResumePatch> {
    const task = this.requireTask(ownerId, taskId); this.expectTask(task, expectedTaskRevision, 'draft')
    const requestKey = key(input.idempotencyKey)
    const existing = this.listPatches(ownerId, taskId).find(patch => patch.idempotencyKey === requestKey)
    if (existing !== undefined) return existing
    const validated = this.validatePatch(task, input)
    const now = new Date().toISOString()
    const patch = resumePatchSchema.parse({
      id: randomUUID(), ownerId, taskId, ...validated, idempotencyKey: requestKey,
      status: 'pending', revision: 1, createdAt: now, updatedAt: now,
    })
    await this.patchTable().put(patch.id, patch)
    return copy(patch)
  }
  @Remote('approvePatch')
  approvePatch(ownerId: string, patchId: string, expectedRevision: number): Promise<ResumePatch> {
    return this.transition(ownerId, patchId, expectedRevision, 'pending', 'approved')
  }
  @Remote('rejectPatch')
  rejectPatch(ownerId: string, patchId: string, expectedRevision: number): Promise<ResumePatch> {
    return this.transition(ownerId, patchId, expectedRevision, 'pending', 'rejected')
  }
  @Remote('resetPatch')
  async resetPatch(ownerId: string, patchId: string, expectedRevision: number): Promise<ResumePatch> {
    const patch = this.requirePatch(ownerId, patchId)
    if (patch.revision !== expectedRevision) throw new ResumeOptimizerError('patch version conflict', 'VERSION_CONFLICT')
    if (patch.status === 'pending') return patch
    const task = this.requireTask(ownerId, patch.taskId)
    const now = new Date().toISOString()
    // Exported versions stay immutable; reopening edits creates a new version on next export.
    if (task.status !== 'draft') {
      for (const other of this.listPatches(ownerId, task.id).filter(item => item.status === 'applied' && item.id !== patch.id)) {
        await this.patchTable().put(other.id, { ...other, status: 'approved', revision: other.revision + 1, updatedAt: now })
      }
      await this.taskTable().put(task.id, { ...task, status: 'draft', revision: task.revision + 1, updatedAt: now })
    }
    const next: ResumePatch = { ...patch, status: 'pending', revision: patch.revision + 1, updatedAt: now }
    await this.patchTable().put(next.id, next)
    return copy(next)
  }
  @Remote('saveDraft')
  async saveDraft(ownerId: string, taskId: string, expectedRevision: number): Promise<OptimizationTask> {
    const task = this.requireTask(ownerId, taskId)
    if (task.revision !== expectedRevision) throw new ResumeOptimizerError('task version conflict', 'VERSION_CONFLICT')
    const next = { ...task, revision: task.revision + 1, updatedAt: new Date().toISOString() }
    await this.taskTable().put(next.id, next)
    return copy(next)
  }
  @Remote('previewTask')
  previewTask(ownerId: string, taskId: string): ResumeDocument {
    const task = this.requireTask(ownerId, taskId)
    const base = this.ctx.resumeParser.listVersions(ownerId).find(item => item.id === task.baseResumeVersionId)
    if (!base) throw new ResumeOptimizerError('base resume version not found', 'NOT_FOUND')
    let document = copy(base.document)
    for (const patch of this.listPatches(ownerId, taskId).filter(item => item.status === 'approved' || item.status === 'applied')) document = applyPatch(document, patch)
    return document
  }
  @Remote('editPatch')
  async editPatch(ownerId: string, patchId: string, expectedRevision: number, input: ResumePatchInput): Promise<ResumePatch> {
    const current = this.requirePatch(ownerId, patchId)
    if (current.revision !== expectedRevision) throw new ResumeOptimizerError('patch version conflict', 'VERSION_CONFLICT')
    if (current.status !== 'pending') throw new ResumeOptimizerError('only pending patches can be edited', 'INVALID_STATE')
    const task = this.requireTask(ownerId, current.taskId)
    this.expectTask(task, task.revision, 'draft')
    const validated = this.validatePatch(task, input)
    const next = resumePatchSchema.parse({
      ...current, ...validated, idempotencyKey: current.idempotencyKey,
      revision: current.revision + 1, updatedAt: new Date().toISOString(),
    })
    await this.patchTable().put(next.id, next)
    return copy(next)
  }
  @Remote('applyTask')
  async applyTask(ownerId: string, taskId: string, expectedRevision: number): Promise<ResumeVersion> {
    const task = this.requireTask(ownerId, taskId)
    if (task.status === 'applied') {
      const existing = this.listVersions(ownerId).find(version => version.taskId === taskId)
      if (existing !== undefined) return existing
    }
    this.expectTask(task, expectedRevision, 'draft')
    const patches = this.listPatches(ownerId, taskId)
    if (patches.some(patch => patch.status === 'pending')) throw new ResumeOptimizerError('请先处理全部待审批建议，再生成文件', 'INVALID_STATE')
    const approved = patches.filter(patch => patch.status === 'approved')
    if (patches.length === 0) throw new ResumeOptimizerError('task has no suggestions to review', 'INVALID_STATE')
    const base = this.ctx.resumeParser.listVersions(ownerId).find(item => item.id === task.baseResumeVersionId)
    if (base === undefined) throw new ResumeOptimizerError('base resume version not found', 'NOT_FOUND')
    let document = copy(base.document)
    for (const patch of approved) document = applyPatch(document, patch)
    const version: ResumeVersion = {
      id: randomUUID(), ownerId, taskId, baseResumeVersionId: task.baseResumeVersionId,
      document: { ...document, id: randomUUID(), createdAt: new Date().toISOString() },
      appliedPatchIds: approved.map(patch => patch.id), createdAt: new Date().toISOString(),
    }
    await this.versionTable().put(version.id, version)
    for (const patch of approved) await this.patchTable().put(patch.id, { ...patch, status: 'applied', revision: patch.revision + 1, updatedAt: version.createdAt })
    await this.taskTable().put(task.id, { ...task, status: 'applied', revision: task.revision + 1, updatedAt: version.createdAt })
    return copy(version)
  }
  @Remote('undoTask')
  async undoTask(ownerId: string, taskId: string, expectedRevision: number): Promise<OptimizationTask> {
    const task = this.requireTask(ownerId, taskId); this.expectTask(task, expectedRevision, 'applied')
    const now = new Date().toISOString()
    for (const patch of this.listPatches(ownerId, taskId).filter(item => item.status === 'applied')) {
      await this.patchTable().put(patch.id, { ...patch, status: 'reverted', revision: patch.revision + 1, updatedAt: now })
    }
    const next: OptimizationTask = { ...task, status: 'reverted', revision: task.revision + 1, updatedAt: now }
    await this.taskTable().put(task.id, next)
    return copy(next)
  }
  @Remote('listTasks')
  listTasks(ownerId: string): OptimizationTask[] {
    return [...this.taskTable().entries()].flatMap(([, value]) => value.ownerId === ownerId ? [copy(value)] : [])
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  @Remote('listPatches')
  listPatches(ownerId: string, taskId: string): ResumePatch[] {
    return [...this.patchTable().entries()]
      .flatMap(([, value]) => value.ownerId === ownerId && value.taskId === taskId ? [copy(value)] : [])
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }
  @Remote('listVersions')
  listVersions(ownerId: string): ResumeVersion[] {
    return [...this.versionTable().entries()].flatMap(([, value]) => value.ownerId === ownerId ? [copy(value)] : [])
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  validateClaims(ownerId: string, taskId: string, input: ResumePatchInput): { valid: true; risk: ResumePatchRisk } {
    const task = this.requireTask(ownerId, taskId)
    return { valid: true, risk: this.validatePatch(task, input).risk }
  }
  private validatePatch(task: OptimizationTask, input: ResumePatchInput): ResumePatchInput & { risk: ResumePatchRisk } {
    const profile = this.ctx.candidateProfiles.versions(task.ownerId).find(item => item.version === task.candidateProfileVersion)
    const facts = profile?.facts.filter(fact => fact.status === 'confirmed') ?? []
    const referenced = input.candidateFactIds.map((id) => {
      const fact = facts.find(item => item.id === id)
      if (fact === undefined) throw new ResumeOptimizerError('patch references an unconfirmed or missing fact', 'POLICY_VIOLATION')
      return fact
    })
    if (referenced.length === 0) throw new ResumeOptimizerError('patch requires confirmed fact evidence', 'POLICY_VIOLATION')
    const snapshot = this.ctx.jobCatalog.listSnapshots(task.ownerId).find(item => item.id === task.jobSnapshotId)
    if (snapshot === undefined) throw new ResumeOptimizerError('job snapshot not found', 'NOT_FOUND')
    const requirements = [...snapshot.job.requirements, ...snapshot.job.mustHaveSkills, ...snapshot.job.responsibilities]
    if (input.jdRequirementRefs.length === 0 || input.jdRequirementRefs.some(ref => !requirements.includes(ref))) {
      throw new ResumeOptimizerError('patch requires valid JD requirement references', 'POLICY_VIOLATION')
    }
    const base = this.ctx.resumeParser.listVersions(task.ownerId).find(item => item.id === task.baseResumeVersionId)
    if (base === undefined) throw new ResumeOptimizerError('base resume version not found', 'NOT_FOUND')
    validateOperation(base.document, input.operation)
    return { ...input, rationale: input.rationale.trim(), risk: risk(input.operation, referenced) }
  }
  private transition(ownerId: string, patchId: string, expected: number, from: ResumePatch['status'], to: ResumePatch['status']): Promise<ResumePatch> {
    const current = this.requirePatch(ownerId, patchId)
    if (current.revision !== expected) throw new ResumeOptimizerError('patch version conflict', 'VERSION_CONFLICT')
    if (current.status !== from) throw new ResumeOptimizerError('invalid patch transition', 'INVALID_STATE')
    const task = this.requireTask(ownerId, current.taskId)
    this.expectTask(task, task.revision, 'draft')
    if (to === 'approved' && current.operation.type !== 'insert') {
      const target = current.operation.targetNodeId
      if (this.listPatches(ownerId, task.id).some(item => item.id !== current.id && item.status === 'approved' && item.operation.type !== 'insert' && item.operation.targetNodeId === target)) throw new ResumeOptimizerError('同一段落已有批准的修改，请先撤销该修改', 'INVALID_STATE')
    }
    const next: ResumePatch = { ...current, status: to, revision: current.revision + 1, updatedAt: new Date().toISOString() }
    return this.patchTable().put(next.id, next).then(() => copy(next))
  }
  private expectTask(task: OptimizationTask, revision: number, status: OptimizationTask['status']): void {
    if (task.revision !== revision) throw new ResumeOptimizerError('task version conflict', 'VERSION_CONFLICT')
    if (task.status !== status) throw new ResumeOptimizerError('invalid task state', 'INVALID_STATE')
  }
  private requireTask(ownerId: string, id: string): OptimizationTask {
    const value = this.taskTable().get(id)
    if (value?.ownerId !== ownerId) throw new ResumeOptimizerError('optimization task not found', 'NOT_FOUND')
    return copy(value)
  }
  private requirePatch(ownerId: string, id: string): ResumePatch {
    const value = this.patchTable().get(id)
    if (value?.ownerId !== ownerId) throw new ResumeOptimizerError('resume patch not found', 'NOT_FOUND')
    return copy(value)
  }
  private taskTable(): KvTable<string, OptimizationTask> { if (this.tasks === undefined) throw new Error('resume optimizer is not initialized'); return this.tasks }
  private patchTable(): KvTable<string, ResumePatch> { if (this.patches === undefined) throw new Error('resume optimizer is not initialized'); return this.patches }
  private versionTable(): KvTable<string, ResumeVersion> { if (this.versions === undefined) throw new Error('resume optimizer is not initialized'); return this.versions }
}
function validateOperation(document: ResumeDocument, operation: ResumePatch['operation']): void {
  if (operation.type === 'insert') {
    if (operation.index > document.nodes.length) throw new ResumeOptimizerError('insert index is outside the base resume', 'INVALID_INPUT')
    return
  }
  if (!document.nodes.some(node => node.id === operation.targetNodeId)) throw new ResumeOptimizerError('target node not found in base resume', 'INVALID_INPUT')
  if (operation.type === 'reorder' && operation.toIndex >= document.nodes.length) throw new ResumeOptimizerError('reorder index is outside the base resume', 'INVALID_INPUT')
}
function risk(operation: ResumePatch['operation'], facts: readonly CandidateFact[]): ResumePatchRisk {
  const content = operation.type === 'insert' || operation.type === 'replace' ? `${operation.title ?? ''} ${operation.text}` : ''
  if (/\d|\b(?:19|20)\d{2}\b/.test(content) || facts.some(fact => fact.type === 'skill' || fact.type === 'achievement')) return 'high'
  return operation.type === 'delete' || operation.type === 'reorder' ? 'medium' : 'low'
}
function applyPatch(document: ResumeDocument, patch: ResumePatch): ResumeDocument {
  const nodes = copy(document.nodes)
  const operation = patch.operation
  if (operation.type === 'insert') {
    const node: ResumeDocumentNode = { id: patch.id, kind: 'entry', ...(operation.title === undefined ? {} : { title: operation.title }), text: operation.text, sourceBlocks: [], candidateFactIds: copy(patch.candidateFactIds) }
    nodes.splice(operation.index, 0, node)
  } else {
    const index = nodes.findIndex(node => node.id === operation.targetNodeId)
    if (index < 0) throw new ResumeOptimizerError('patch target no longer exists', 'VERSION_CONFLICT')
    const current = nodes[index]
    if (current === undefined) throw new ResumeOptimizerError('patch target no longer exists', 'VERSION_CONFLICT')
    if (operation.type === 'replace') nodes[index] = {
      ...current, ...(operation.title === undefined ? {} : { title: operation.title }),
      text: operation.text, candidateFactIds: copy(patch.candidateFactIds),
    }
    if (operation.type === 'delete') nodes.splice(index, 1)
    if (operation.type === 'reorder') { const [node] = nodes.splice(index, 1); if (node !== undefined) nodes.splice(operation.toIndex, 0, node) }
  }
  return { ...document, nodes }
}
export default ResumeOptimizerService

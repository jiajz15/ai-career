import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-candidate-profile'
import type {} from '@deepseek-ai/dsh-job-catalog'
import type {} from '@deepseek-ai/dsh-job-matching'
import type {} from '@deepseek-ai/dsh-resume-optimizer'
import type {} from '@deepseek-ai/dsh-resume-parser'
import type { ResumeDocument } from '@deepseek-ai/dsh-resume-parser'
import JSZip from 'jszip'
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb } from 'pdf-lib'
import { generatedArtifactSchema, jobWorkspaceSchema, resumeRenderDomain } from './schema.ts'
import type { ArtifactDownload, ArtifactFormat, GenerateArtifactInput, GeneratedArtifact, JobWorkspace, JobWorkspaceStatus } from './types.ts'
export * from './schema.ts'
export type * from './types.ts'

export class ResumeRenderError extends Error {
  constructor(message: string, readonly code: 'INVALID_INPUT' | 'NOT_FOUND' | 'VERSION_CONFLICT' | 'INVALID_STATE') {
    super(message); this.name = 'ResumeRenderError'
  }
}
declare module '@deepseek-ai/cordis' { interface Context { resumeRender: ResumeRenderService } }
const copy = <T>(value: T): T => structuredClone(value)
const transitions: Record<JobWorkspaceStatus, JobWorkspaceStatus[]> = {
  'to-contact': ['contacted', 'abandoned'], contacted: ['to-apply', 'rejected', 'abandoned'],
  'to-apply': ['applied', 'abandoned'], applied: ['interviewing', 'rejected', 'abandoned'],
  interviewing: ['offer', 'rejected', 'abandoned'], offer: [], rejected: [], abandoned: [],
}

export class ResumeRenderService extends TypertRemoteService {
  static inject = ['storageDomain', 'candidateProfiles', 'jobCatalog', 'jobMatching', 'resumeParser', 'resumeOptimizer']
  private workspaces?: KvTable<string, JobWorkspace>
  private artifacts?: KvTable<string, GeneratedArtifact>
  private contents?: KvTable<string, { contentBase64: string }>
  constructor(ctx: Context) { super(ctx, 'resumeRender') }
  protected async [TypertRemoteService.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(resumeRenderDomain)
    this.ctx.effect(() => () => domain.close(), 'resumeRender.domainClose')
    this.workspaces = domain.table('workspaces'); this.artifacts = domain.table('artifacts'); this.contents = domain.table('contents')
  }
  @Remote('generate')
  async generate(ownerId: string, input: GenerateArtifactInput): Promise<{ workspace: JobWorkspace; artifact: GeneratedArtifact }> {
    if (!['docx', 'pdf'].includes(input.format)) throw new ResumeRenderError('invalid artifact format', 'INVALID_INPUT')
    const profile = this.ctx.candidateProfiles.versions(ownerId).find(item => item.version === input.candidateProfileVersion)
    if (profile === undefined) throw new ResumeRenderError('candidate profile version not found', 'NOT_FOUND')
    const base = this.ctx.resumeParser.listVersions(ownerId).find(item => item.id === input.baseResumeVersionId)
    if (base === undefined) throw new ResumeRenderError('base resume version not found', 'NOT_FOUND')
    const snapshot = this.ctx.jobCatalog.listSnapshots(ownerId).find(item => item.id === input.jobSnapshotId)
    if (snapshot === undefined) throw new ResumeRenderError('job snapshot not found', 'NOT_FOUND')
    const optimized = input.resumeVersionId === undefined ? undefined
      : this.ctx.resumeOptimizer.listVersions(ownerId).find(item => item.id === input.resumeVersionId)
    if (input.resumeVersionId !== undefined && optimized === undefined) throw new ResumeRenderError('optimized resume version not found', 'NOT_FOUND')
    if (optimized !== undefined && optimized.baseResumeVersionId !== base.id) throw new ResumeRenderError('resume version does not belong to base resume', 'INVALID_INPUT')
    const task = optimized === undefined ? undefined
      : this.ctx.resumeOptimizer.listTasks(ownerId).find(item => item.id === optimized.taskId)
    if (task !== undefined && task.jobSnapshotId !== snapshot.id) throw new ResumeRenderError('resume version does not belong to job snapshot', 'INVALID_INPUT')
    const document = optimized?.document ?? base.document
    const bytes = input.format === 'docx' ? await renderDocx(document) : await renderPdf(document)
    validateArtifact(input.format, bytes)
    let workspace = this.listWorkspaces(ownerId).find(item => item.jobSnapshotId === snapshot.id
      && item.baseResumeVersionId === base.id && item.resumeVersionId === optimized?.id)
    const now = new Date().toISOString()
    if (workspace === undefined) {
      const match = this.ctx.jobMatching.matchAll(ownerId).find(item => item.jobId === snapshot.jobId)
      workspace = jobWorkspaceSchema.parse({
        id: randomUUID(), ownerId, jobId: snapshot.jobId, jobSnapshotId: snapshot.id,
        ...(match === undefined ? {} : { matchResult: {
          score: match.score, recommendation: match.recommendation, calculatedAt: match.calculatedAt,
        } }),
        candidateProfileVersion: profile.version, baseResumeVersionId: base.id,
        ...(optimized === undefined ? {} : { resumeVersionId: optimized.id }), appliedPatchIds: optimized?.appliedPatchIds ?? [],
        artifactIds: [], ...(snapshot.job.source.originalUrl === undefined ? {} : { originalUrl: snapshot.job.source.originalUrl }),
        company: snapshot.job.company, title: snapshot.job.title, ...(snapshot.job.city === undefined ? {} : { city: snapshot.job.city }),
        status: 'to-contact', revision: 1, createdAt: now, updatedAt: now,
      })
      await this.workspaceTable().put(workspace.id, workspace)
    }
    const version = this.listArtifacts(ownerId, workspace.id).filter(item => item.format === input.format).length + 1
    const artifact = generatedArtifactSchema.parse({
      id: randomUUID(), ownerId, workspaceId: workspace.id, jobSnapshotId: snapshot.id,
      candidateProfileVersion: profile.version, baseResumeVersionId: base.id,
      ...(optimized === undefined ? {} : { resumeVersionId: optimized.id }), appliedPatchIds: optimized?.appliedPatchIds ?? [],
      format: input.format, version, fileName: safeFileName(`${snapshot.job.company}-${snapshot.job.title}-resume-v${version}.${input.format}`),
      mediaType: input.format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf',
      bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'), createdAt: now,
    })
    await this.contentTable().put(artifact.id, { contentBase64: Buffer.from(bytes).toString('base64') })
    await this.artifactTable().put(artifact.id, artifact)
    workspace = { ...workspace, artifactIds: [...workspace.artifactIds, artifact.id], revision: workspace.revision + 1, updatedAt: now }
    await this.workspaceTable().put(workspace.id, workspace)
    return { workspace: copy(workspace), artifact: copy(artifact) }
  }
  @Remote('listWorkspaces')
  listWorkspaces(ownerId: string): JobWorkspace[] {
    return [...this.workspaceTable().entries()].flatMap(([, value]) => value.ownerId === ownerId ? [copy(value)] : [])
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }
  @Remote('listArtifacts')
  listArtifacts(ownerId: string, workspaceId?: string): GeneratedArtifact[] {
    return [...this.artifactTable().entries()].flatMap(([, value]) => value.ownerId === ownerId
      && (workspaceId === undefined || value.workspaceId === workspaceId) ? [copy(value)] : [])
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  @Remote('readArtifact')
  readArtifact(ownerId: string, artifactId: string): ArtifactDownload {
    const artifact = this.artifactTable().get(artifactId)
    const content = this.contentTable().get(artifactId)
    if (artifact?.ownerId !== ownerId || content === undefined) throw new ResumeRenderError('artifact not found', 'NOT_FOUND')
    return { ...copy(artifact), content: new Uint8Array(Buffer.from(content.contentBase64, 'base64')) }
  }
  @Remote('updateStatus')
  async updateStatus(ownerId: string, workspaceId: string, expectedRevision: number, status: JobWorkspaceStatus): Promise<JobWorkspace> {
    const current = this.workspaceTable().get(workspaceId)
    if (current?.ownerId !== ownerId) throw new ResumeRenderError('job workspace not found', 'NOT_FOUND')
    if (current.revision !== expectedRevision) throw new ResumeRenderError('job workspace version conflict', 'VERSION_CONFLICT')
    if (!transitions[current.status].includes(status)) throw new ResumeRenderError('invalid job workspace status transition', 'INVALID_STATE')
    const next = jobWorkspaceSchema.parse({ ...current, status, revision: current.revision + 1, updatedAt: new Date().toISOString() })
    await this.workspaceTable().put(next.id, next)
    return copy(next)
  }
  private workspaceTable(): KvTable<string, JobWorkspace> { if (!this.workspaces) throw new Error('resume render is not initialized'); return this.workspaces }
  private artifactTable(): KvTable<string, GeneratedArtifact> { if (!this.artifacts) throw new Error('resume render is not initialized'); return this.artifacts }
  private contentTable(): KvTable<string, { contentBase64: string }> { if (!this.contents) throw new Error('resume render is not initialized'); return this.contents }
}

function safeFileName(value: string): string {
  const ext = value.toLowerCase().endsWith('.docx') ? '.docx' : '.pdf'
  const stem = value.slice(0, -ext.length).normalize('NFKC').replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '-').replace(/[. ]+$/g, '').replace(/-+/g, '-').trim()
  return (stem || 'career-resume').slice(0, 160) + ext
}
function validateArtifact(format: ArtifactFormat, value: Uint8Array): void {
  if (value.byteLength < 100) throw new ResumeRenderError('generated artifact is empty', 'INVALID_STATE')
  if (format === 'docx' && !(value[0] === 0x50 && value[1] === 0x4b)) throw new ResumeRenderError('generated DOCX is invalid', 'INVALID_STATE')
  if (format === 'pdf' && Buffer.from(value.subarray(0, 5)).toString('ascii') !== '%PDF-') throw new ResumeRenderError('generated PDF is invalid', 'INVALID_STATE')
}
const xml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
function paragraphXml(text: string, heading = false): string {
  return `<w:p><w:pPr>${heading ? '<w:keepNext/><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="1"/>' : '<w:spacing w:after="100" w:line="276" w:lineRule="auto"/>'}</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial Unicode MS" w:hAnsi="Arial Unicode MS" w:eastAsia="Arial Unicode MS"/><w:lang w:val="zh-CN" w:eastAsia="zh-CN"/><w:hint w:val="eastAsia"/>${heading ? '<w:b/><w:sz w:val="24"/>' : '<w:sz w:val="21"/>'}</w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`
}
async function renderDocx(document: ResumeDocument): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>')
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>')
  zip.file('word/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial Unicode MS" w:hAnsi="Arial Unicode MS" w:eastAsia="Arial Unicode MS"/><w:sz w:val="21"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>')
  const body = document.nodes.flatMap(node => [node.title ? paragraphXml(node.title, true) : '', ...node.text.split(/\r?\n/).filter(Boolean).map(line => paragraphXml(line))]).join('')
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708"/></w:sectPr></w:body></w:document>`)
  const now = new Date().toISOString()
  zip.file('docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Career Resume</dc:title><dc:creator>Career Copilot</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
function wrap(value: string, limit = 42): string[] {
  const result: string[] = []
  for (const raw of value.split(/\r?\n/)) for (let rest = raw.trim(); rest;) { result.push(rest.slice(0, limit)); rest = rest.slice(limit) }
  return result.length ? result : ['']
}
async function renderPdf(document: ResumeDocument): Promise<Uint8Array> {
  const fontPath = resolvePdfFont()
  if (fontPath === undefined) throw new ResumeRenderError(
    'PDF 中文字体不可用，请设置 CAREER_PDF_FONT_PATH 或先下载 DOCX', 'INVALID_STATE',
  )
  const pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit)
  const font = await pdf.embedFont(readFileSync(fontPath), { subset: true })
  let page = pdf.addPage([612, 792]); let y = 720
  const line = (text: string, size: number): void => {
    if (y < 72) { page = pdf.addPage([612, 792]); y = 720 }
    page.drawText(text, { x: 72, y, size, font, color: rgb(0.09, 0.09, 0.09), maxWidth: 468 })
    y -= size + 7
  }
  for (const node of document.nodes) {
    if (node.title) { y -= 4; line(node.title, 13) }
    for (const value of wrap(node.text)) line(value, 10.5)
    y -= 3
  }
  pdf.setTitle('Career Resume'); pdf.setCreator('Career Copilot')
  return pdf.save({ useObjectStreams: false })
}
function resolvePdfFont(): string | undefined {
  const configured = process.env.CAREER_PDF_FONT_PATH?.trim()
  const candidates = [
    configured,
    '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
  ]
  return candidates.find((value): value is string => value !== undefined && existsSync(value))
}
export default ResumeRenderService

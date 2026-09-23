import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { Service } from '@deepseek-ai/cordis'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import { resumeDomain } from './schema.ts'
import type {
  BaseResumeVersion, ParsedResume, ResumeParserProvider, ResumeSource,
  ResumeUpload,
} from './types.ts'

export * from './schema.ts'
export type * from './types.ts'

export class ResumeParserError extends Error {
  constructor(message: string, readonly code: string) {
    super(message)
    this.name = 'ResumeParserError'
  }
}
declare module '@deepseek-ai/cordis' {
  interface Context { resumeParser: ResumeParserService }
}
const copy = <T>(value: T): T => structuredClone(value)
const owner = (value: string): string => {
  const result = value.trim()
  if (!result || result.length > 200) throw new ResumeParserError('invalid ownerId', 'INVALID_INPUT')
  return result
}

export class ResumeParserService extends Service {
  static inject = ['storageDomain']
  private sources?: KvTable<string, ResumeSource>
  private versions?: KvTable<string, BaseResumeVersion>
  private readonly providers = new Map<string, ResumeParserProvider>()

  constructor(ctx: Context) { super(ctx, 'resumeParser') }
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(resumeDomain)
    this.ctx.effect(() => () => domain.close(), 'resumeParser.domainClose')
    this.sources = domain.table('sources')
    this.versions = domain.table('versions')
  }
  register(provider: ResumeParserProvider): () => void {
    if (this.providers.has(provider.mediaType)) {
      throw new ResumeParserError('resume parser already registered', 'DUPLICATE_PROVIDER')
    }
    this.providers.set(provider.mediaType, provider)
    return () => {
      if (this.providers.get(provider.mediaType) === provider) this.providers.delete(provider.mediaType)
    }
  }
  async upload(input: ResumeUpload): Promise<ResumeSource> {
    const ownerId = owner(input.ownerId)
    const fileName = input.fileName.trim()
    if (!fileName || fileName.length > 255) throw new ResumeParserError('invalid file name', 'INVALID_INPUT')
    if (!this.providers.has(input.mediaType)) {
      throw new ResumeParserError('unsupported resume media type', 'UNSUPPORTED_MEDIA_TYPE')
    }
    const bytes = decodeBase64(input.contentBase64)
    if (bytes.byteLength === 0 || bytes.byteLength > 10 * 1024 * 1024) {
      throw new ResumeParserError('resume must be between 1 byte and 10 MiB', 'FILE_SIZE')
    }
    validateSignature(bytes, input.mediaType)
    const now = new Date().toISOString()
    const source: ResumeSource = {
      id: randomUUID(),
      ownerId,
      fileName,
      mediaType: input.mediaType,
      bytes: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      contentBase64: Buffer.from(bytes).toString('base64'),
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    }
    await this.sourceTable().put(source.id, source)
    return copy(source)
  }
  getSource(ownerId: string, sourceId: string): ResumeSource | undefined {
    const value = this.sourceTable().get(sourceId)
    return value?.ownerId === owner(ownerId) ? copy(value) : undefined
  }
  listSources(ownerId: string): ResumeSource[] {
    const key = owner(ownerId)
    return [...this.sourceTable().entries()]
      .flatMap(([, value]) => value.ownerId === key ? [copy(value)] : [])
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  listVersions(ownerId: string): BaseResumeVersion[] {
    const key = owner(ownerId)
    return [...this.versionTable().entries()]
      .flatMap(([, value]) => value.ownerId === key ? [copy(value)] : [])
      .sort((a, b) => b.version - a.version)
  }
  async deleteSource(ownerId: string, sourceId: string): Promise<boolean> {
    const source = this.requireSource(ownerId, sourceId)
    if (source.status === 'running') {
      throw new ResumeParserError('running resume source cannot be deleted', 'INVALID_INPUT')
    }
    return await this.sourceTable().delete(source.id)
  }
  async extract(ownerId: string, sourceId: string, signal?: AbortSignal): Promise<ParsedResume> {
    const source = this.requireSource(ownerId, sourceId)
    const provider = this.providers.get(source.mediaType)
    if (!provider) throw new ResumeParserError('resume parser is unavailable', 'PROVIDER_UNAVAILABLE')
    await this.setStatus(source, 'running')
    try {
      const result = await provider.parse(Buffer.from(source.contentBase64, 'base64'), signal)
      if (result.scanned) throw new ResumeParserError('scanned PDF is not supported in P0', 'SCANNED_PDF')
      await this.setStatus(source, 'succeeded')
      return copy(result)
    } catch (error) {
      const failure = error instanceof ResumeParserError
        ? error
        : new ResumeParserError('resume parsing failed', 'PARSE_FAILED')
      await this.setStatus(source, 'failed', failure)
      throw failure
    }
  }
  async publishVersion(
    ownerId: string,
    sourceId: string,
    document: BaseResumeVersion['document'],
  ): Promise<BaseResumeVersion> {
    const source = this.requireSource(ownerId, sourceId)
    if (source.status !== 'succeeded') {
      throw new ResumeParserError('resume source has not parsed successfully', 'SOURCE_NOT_READY')
    }
    const next = this.listVersions(ownerId).reduce((max, item) => Math.max(max, item.version), 0) + 1
    const version: BaseResumeVersion = {
      id: randomUUID(),
      ownerId: source.ownerId,
      version: next,
      sourceId,
      document: copy(document),
      createdAt: new Date().toISOString(),
    }
    await this.versionTable().put(version.id, version)
    return copy(version)
  }
  private requireSource(ownerId: string, sourceId: string): ResumeSource {
    const source = this.getSource(ownerId, sourceId)
    if (!source) throw new ResumeParserError('resume source not found', 'NOT_FOUND')
    return source
  }
  private async setStatus(
    source: ResumeSource,
    status: ResumeSource['status'],
    error?: ResumeParserError,
  ): Promise<void> {
    await this.sourceTable().put(source.id, {
      ...source,
      status,
      updatedAt: new Date().toISOString(),
      ...(error
        ? { errorCode: error.code, errorMessage: error.message }
        : { errorCode: undefined, errorMessage: undefined }),
    })
  }
  private sourceTable(): KvTable<string, ResumeSource> {
    if (!this.sources) throw new Error('resume parser is not initialized')
    return this.sources
  }
  private versionTable(): KvTable<string, BaseResumeVersion> {
    if (!this.versions) throw new Error('resume parser is not initialized')
    return this.versions
  }
}
function decodeBase64(value: string): Uint8Array {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new ResumeParserError('resume content is not canonical base64', 'INVALID_BASE64')
  }
  return Buffer.from(value, 'base64')
}
function validateSignature(bytes: Uint8Array, mediaType: ResumeUpload['mediaType']): void {
  const pdf = Buffer.from(bytes.subarray(0, 5)).toString() === '%PDF-'
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b
  if ((mediaType === 'application/pdf' && !pdf)
    || (mediaType !== 'application/pdf' && !zip)) {
    throw new ResumeParserError('file signature does not match media type', 'SIGNATURE_MISMATCH')
  }
}
export default ResumeParserService

export type ResumeMediaType =
  | 'application/pdf'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
export type ResumeParseStatus = 'pending' | 'running' | 'succeeded' | 'failed'
export interface ResumeTextBlock {
  kind: 'paragraph' | 'heading' | 'table'
  text: string
  page?: number | undefined
  index: number
}
export interface ResumeSource {
  id: string
  ownerId: string
  fileName: string
  mediaType: ResumeMediaType
  bytes: number
  sha256: string
  contentBase64: string
  status: ResumeParseStatus
  errorCode?: string | undefined
  errorMessage?: string | undefined
  createdAt: string
  updatedAt: string
}
export interface ResumeDocumentNode {
  id: string
  kind: 'section' | 'entry' | 'paragraph' | 'table'
  title?: string | undefined
  text: string
  sourceBlocks: number[]
  candidateFactIds: string[]
}
export interface ResumeDocument {
  id: string
  ownerId: string
  sourceId: string
  nodes: ResumeDocumentNode[]
  createdAt: string
}
export interface BaseResumeVersion {
  id: string
  ownerId: string
  version: number
  sourceId: string
  document: ResumeDocument
  createdAt: string
}
export interface ParsedResume {
  blocks: ResumeTextBlock[]
  scanned: boolean
}
export interface ResumeUpload {
  ownerId: string
  fileName: string
  mediaType: ResumeMediaType
  contentBase64: string
}
export interface ResumeParserProvider {
  mediaType: ResumeMediaType
  parse(bytes: Uint8Array, signal?: AbortSignal): Promise<ParsedResume>
}

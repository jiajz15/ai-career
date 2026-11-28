import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { describe, expect, it } from 'vitest'
import {
  MemoryMediaPool,
  MemoryStorageBackend,
} from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import ResumeParserService, { ResumeParserError } from '../src/index.ts'
import type { ResumeDocument } from '../src/types.ts'

async function harness(pool = new MemoryMediaPool()) {
  const ctx = new Context()
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  await ctx.plugin(ResumeParserService)
  return { ctx, pool }
}

const pdf = Buffer.from('%PDF-1.7\nfixture').toString('base64')

describe('ResumeParserService', () => {
  it('validates uploads, isolates owners, and publishes immutable versions', async () => {
    const { ctx } = await harness()
    ctx.resumeParser.register({
      mediaType: 'application/pdf',
      parse: async () => ({
        blocks: [{ kind: 'paragraph', index: 0, text: 'TypeScript', page: 1 }],
        scanned: false,
      }),
    })
    const source = await ctx.resumeParser.upload({
      ownerId: 'owner-a', fileName: 'resume.pdf', mediaType: 'application/pdf', contentBase64: pdf,
    })
    expect(ctx.resumeParser.getSource('owner-b', source.id)).toBeUndefined()
    const parsed = await ctx.resumeParser.extract('owner-a', source.id)
    expect(parsed.blocks[0]?.page).toBe(1)

    const document: ResumeDocument = {
      id: 'document-1', ownerId: 'owner-a', sourceId: source.id,
      nodes: [], createdAt: new Date().toISOString(),
    }
    const first = await ctx.resumeParser.publishVersion('owner-a', source.id, document)
    document.nodes.push({
      id: 'later', kind: 'paragraph' as const, text: 'mutation',
      sourceBlocks: [], candidateFactIds: [],
    })
    expect(ctx.resumeParser.listVersions('owner-a')[0]?.document.nodes).toEqual([])
    expect(first.version).toBe(1)
  })

  it('rejects mismatched signatures and scanned PDFs with explicit status', async () => {
    const { ctx } = await harness()
    ctx.resumeParser.register({
      mediaType: 'application/pdf',
      parse: async () => ({ blocks: [], scanned: true }),
    })
    await expect(ctx.resumeParser.upload({
      ownerId: 'owner-a', fileName: 'bad.pdf', mediaType: 'application/pdf',
      contentBase64: Buffer.from('not a pdf').toString('base64'),
    })).rejects.toMatchObject({ code: 'SIGNATURE_MISMATCH' })
    const source = await ctx.resumeParser.upload({
      ownerId: 'owner-a', fileName: 'scan.pdf', mediaType: 'application/pdf', contentBase64: pdf,
    })
    await expect(ctx.resumeParser.extract('owner-a', source.id))
      .rejects.toEqual(new ResumeParserError('scanned PDF is not supported in P0', 'SCANNED_PDF'))
    expect(ctx.resumeParser.getSource('owner-a', source.id)).toMatchObject({
      status: 'failed', errorCode: 'SCANNED_PDF',
    })
  })

  it('deletes only the owning user resume upload record', async () => {
    const { ctx } = await harness()
    ctx.resumeParser.register({
      mediaType: 'application/pdf',
      parse: async () => ({ blocks: [], scanned: false }),
    })
    const source = await ctx.resumeParser.upload({
      ownerId: 'owner-a', fileName: 'old.pdf', mediaType: 'application/pdf', contentBase64: pdf,
    })
    await expect(ctx.resumeParser.deleteSource('owner-b', source.id))
      .rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(ctx.resumeParser.deleteSource('owner-a', source.id)).resolves.toBe(true)
    expect(ctx.resumeParser.getSource('owner-a', source.id)).toBeUndefined()
  })
})

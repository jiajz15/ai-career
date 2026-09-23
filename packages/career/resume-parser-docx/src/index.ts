import type { Context } from '@deepseek-ai/cordis'
import type { ResumeParserProvider, ResumeTextBlock } from '@deepseek-ai/dsh-resume-parser'
import JSZip from 'jszip'

export const name = 'resume-parser-docx'
export const inject = ['resumeParser']
const decodeXml = (value: string): string => value
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
const textOf = (xml: string): string => decodeXml(
  [...xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
    .map(match => match[1] ?? '')
    .join(''),
).trim()

export function apply(ctx: Context): void {
  const provider: ResumeParserProvider = {
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    async parse(bytes, signal) {
      signal?.throwIfAborted()
      const archive = await JSZip.loadAsync(bytes)
      const documentFile = archive.file('word/document.xml')
      if (!archive.file('[Content_Types].xml') || !documentFile) {
        throw new Error('invalid DOCX package')
      }
      const xml = await documentFile.async('string')
      signal?.throwIfAborted()
      const blocks: ResumeTextBlock[] = []
      const elements = xml.match(/<w:(?:p|tbl)(?:\s[^>]*)?>[\s\S]*?<\/w:(?:p|tbl)>/g) ?? []
      for (const element of elements) {
        const text = textOf(element)
        if (!text) continue
        const table = element.startsWith('<w:tbl')
        const heading = !table && /<w:pStyle[^>]+w:val="(?:Heading|标题)/i.test(element)
        blocks.push({
          kind: table ? 'table' : heading ? 'heading' : 'paragraph',
          text,
          index: blocks.length,
        })
      }
      return { blocks, scanned: false }
    },
  }
  ctx.effect(() => ctx.resumeParser.register(provider), 'resumeParser.docx')
}

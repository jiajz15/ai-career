import type { Context } from '@deepseek-ai/cordis'
import type { ResumeParserProvider, ResumeTextBlock } from '@deepseek-ai/dsh-resume-parser'

export const name = 'resume-parser-pdf'
export const inject = ['resumeParser']

export function apply(ctx: Context): void {
  const provider: ResumeParserProvider = {
    mediaType: 'application/pdf',
    async parse(bytes, signal) {
      signal?.throwIfAborted()
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
      // pdfjs-dist rejects Node.js Buffer even though Buffer extends Uint8Array.
      // Copy into a plain Uint8Array at the adapter boundary.
      const data = new Uint8Array(bytes.byteLength)
      data.set(bytes)
      const task = pdfjs.getDocument({ data, useWorkerFetch: false })
      const abort = () => { void task.destroy() }
      signal?.addEventListener('abort', abort, { once: true })
      try {
        const document = await task.promise
        const blocks: ResumeTextBlock[] = []
        for (let page = 1; page <= document.numPages; page++) {
          signal?.throwIfAborted()
          const content = await (await document.getPage(page)).getTextContent()
          const text = content.items
            .flatMap(item => 'str' in item ? [item.str] : [])
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim()
          if (text) blocks.push({ kind: 'paragraph', text, page, index: blocks.length })
        }
        return { blocks, scanned: blocks.length === 0 }
      } finally {
        signal?.removeEventListener('abort', abort)
        await task.destroy()
      }
    },
  }
  ctx.effect(() => ctx.resumeParser.register(provider), 'resumeParser.pdf')
}

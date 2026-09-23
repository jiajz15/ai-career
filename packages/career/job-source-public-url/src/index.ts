import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import type { IncomingHttpHeaders, IncomingMessage, RequestOptions } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { JobPosting } from '@deepseek-ai/dsh-job-catalog'
import type {} from '@deepseek-ai/dsh-job-source-manual'

export interface Config { maxBytes?: number; timeoutMs?: number; maxRedirects?: number }
export const Config: z<Config> = z.object({
  maxBytes: z.number().min(1).max(5_000_000).default(2_000_000),
  timeoutMs: z.number().min(100).max(60_000).default(12_000),
  maxRedirects: z.number().min(0).max(10).default(5),
})
declare module '@deepseek-ai/cordis' { interface Context { jobSourcePublicUrl: JobSourcePublicUrlService } }
export class PublicJobFetchError extends Error {
  constructor(message: string, readonly code: 'INVALID_URL' | 'BLOCKED_ADDRESS' | 'REDIRECT_LIMIT' | 'TIMEOUT' | 'RESPONSE_SIZE' | 'CONTENT_TYPE' | 'HTTP_STATUS' | 'NO_JOB_TEXT') {
    super(message); this.name = 'PublicJobFetchError'
  }
}
interface FetchResult { finalUrl: string; text: string; fetchedAt: string; publishedAt?: string }
type LookupCallback = (...args: [Error | null, string, 4 | 6] | [Error | null, Array<{ address: string; family: 4 | 6 }>]) => void

export class JobSourcePublicUrlService extends Service {
  static inject = ['jobSourceManual']
  constructor(ctx: Context, private readonly config: Config) { super(ctx, 'jobSourcePublicUrl') }
  async import(ownerId: string, url: string, signal?: AbortSignal): Promise<{ job: JobPosting; duplicate: boolean }> {
    const result = await fetchPublicJobText(url, this.config, signal)
    return await this.ctx.jobSourceManual.import(
      { ownerId, text: result.text, originalUrl: result.finalUrl },
      { type: 'public-url', originalUrl: result.finalUrl, fetchedAt: result.fetchedAt, ...(result.publishedAt ? { publishedAt: result.publishedAt } : {}) },
      signal,
    )
  }
}

export async function fetchPublicJobText(url: string, config: Config = {}, signal?: AbortSignal): Promise<FetchResult> {
  const maxBytes = config.maxBytes ?? 2_000_000
  const timeoutMs = config.timeoutMs ?? 12_000
  const maxRedirects = config.maxRedirects ?? 5
  let current = parseUrl(url)
  for (let redirects = 0; ; redirects++) {
    const addresses = await resolvePublic(current.hostname)
    const address = addresses[0]
    if (address === undefined) throw new PublicJobFetchError('public host did not resolve', 'BLOCKED_ADDRESS')
    const response = await request(current, address, timeoutMs, signal)
    if (response.status >= 300 && response.status < 400 && response.headers.location) {
      response.body.destroy()
      if (redirects >= maxRedirects) throw new PublicJobFetchError('public URL exceeded the redirect limit', 'REDIRECT_LIMIT')
      current = parseUrl(new URL(response.headers.location, current).toString())
      continue
    }
    if (response.status < 200 || response.status >= 300) {
      response.body.destroy()
      throw new PublicJobFetchError(`public URL returned HTTP ${response.status}`, 'HTTP_STATUS')
    }
    const contentType: unknown = response.headers['content-type']
    const header = typeof contentType === 'string' ? contentType : ''
    const type = header.split(';')[0]?.trim().toLowerCase() ?? ''
    if (type !== 'text/html' && type !== 'text/plain' && type !== 'application/xhtml+xml') {
      response.body.destroy()
      throw new PublicJobFetchError('public URL must return HTML or plain text', 'CONTENT_TYPE')
    }
    const html = await readBody(response.body, maxBytes, signal)
    const text = type === 'text/plain' ? cleanText(html) : htmlToText(html)
    if (text.length < 120) throw new PublicJobFetchError('no usable job text found; paste the job description instead', 'NO_JOB_TEXT')
    const publicationDate = publishedAt(html)
    return {
      finalUrl: current.toString(), text, fetchedAt: new Date().toISOString(),
      ...(publicationDate === undefined ? {} : { publishedAt: publicationDate }),
    }
  }
}
function parseUrl(value: string): URL {
  let url: URL
  try { url = new URL(value) } catch { throw new PublicJobFetchError('invalid public job URL', 'INVALID_URL') }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || !url.hostname) {
    throw new PublicJobFetchError('public job URL must use http or https without credentials', 'INVALID_URL')
  }
  return url
}
async function resolvePublic(hostname: string): Promise<string[]> {
  const dnsName = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
  if (dnsName.toLowerCase() === 'localhost' || dnsName.endsWith('.localhost')) {
    throw new PublicJobFetchError('local and private addresses are not allowed', 'BLOCKED_ADDRESS')
  }
  const literal = isIP(dnsName) ? [{ address: dnsName }] : await lookup(dnsName, { all: true, order: 'verbatim' })
  if (literal.length === 0 || literal.some(item => !isPublicAddress(item.address))) {
    throw new PublicJobFetchError('local and private addresses are not allowed', 'BLOCKED_ADDRESS')
  }
  return [...new Set(literal.map(item => item.address))]
}
export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const parts = address.split('.').map(Number)
    if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false
    const [a = 0, b = 0, c = 0, d = 0] = parts
    const value = (((a * 256 + b) * 256 + c) * 256 + d) >>> 0
    const inRange = (base: number, bits: number): boolean => bits === 0 || (value >>> (32 - bits)) === (base >>> (32 - bits))
    const ip = (a: number, b = 0, c = 0, d = 0): number => (((a * 256 + b) * 256 + c) * 256 + d) >>> 0
    const blocked: Array<readonly [number, number]> = [
      [ip(0), 8], [ip(10), 8], [ip(100, 64), 10], [ip(127), 8], [ip(169, 254), 16],
      [ip(172, 16), 12], [ip(192, 0), 24], [ip(192, 0, 2), 24], [ip(192, 168), 16],
      [ip(198, 18), 15], [ip(198, 51, 100), 24], [ip(203, 0, 113), 24], [ip(224), 3],
    ]
    return !blocked.some(([base, bits]) => inRange(base, bits))
  }
  if (isIP(address) === 6) {
    const value = address.toLowerCase().split('%')[0] ?? ''
    const bytes = ipv6Bytes(value)
    if (bytes === undefined) return false
    if (bytes.slice(0, 10).every(byte => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
      return isPublicAddress(bytes.slice(12).join('.'))
    }
    return value !== '::' && value !== '::1' && !/^f[cd]/.test(value)
      && !/^fe[89ab]/.test(value) && !/^ff/.test(value) && !/^2001:db8/.test(value)
      && !/^64:ff9b(?::|$)/.test(value) && !/^2002:/.test(value) && !/^2001:0*:/.test(value)
  }
  return false
}
function ipv6Bytes(address: string): number[] | undefined {
  const embedded = address.match(/(\d+\.\d+\.\d+\.\d+)$/)?.[1]
  let value = address
  if (embedded !== undefined) {
    const parts = embedded.split('.').map(Number)
    if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return undefined
    const [a = 0, b = 0, c = 0, d = 0] = parts
    value = value.slice(0, -embedded.length) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16)
  }
  const halves = value.split('::')
  if (halves.length > 2) return undefined
  const left = halves[0]?.split(':').filter(Boolean) ?? []
  const right = halves[1]?.split(':').filter(Boolean) ?? []
  const missing = 8 - left.length - right.length
  if ((halves.length === 1 && missing !== 0) || missing < 0) return undefined
  const groups = [...left, ...Array.from({ length: missing }, () => '0'), ...right]
  if (groups.length !== 8 || groups.some(group => !/^[0-9a-f]{1,4}$/i.test(group))) return undefined
  return groups.flatMap((group) => { const item = Number.parseInt(group, 16); return [item >> 8, item & 0xff] })
}
async function request(
  url: URL,
  address: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ status: number; headers: IncomingHttpHeaders; body: IncomingMessage }> {
  return await new Promise((resolve, reject) => {
    const options: RequestOptions = {
      protocol: url.protocol, hostname: url.hostname, port: url.port || undefined,
      path: `${url.pathname}${url.search}`, method: 'GET',
      headers: {
        accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
        'accept-encoding': 'identity',
        'user-agent': 'DeepSeek-Harness-Career/0.1',
      },
      lookup: ((_host: string, options: { all?: boolean }, callback: LookupCallback) => {
        const family = isIP(address) === 6 ? 6 : 4
        if (options.all === true) callback(null, [{ address, family }])
        else callback(null, address, family)
      }) as RequestOptions['lookup'],
      ...(url.protocol === 'https:' ? { servername: url.hostname } : {}),
    }
    const client = url.protocol === 'https:' ? httpsRequest : httpRequest
    const req = client(options, (body) => { resolve({ status: body.statusCode ?? 0, headers: body.headers, body }) })
    const timeout = setTimeout(() => req.destroy(new PublicJobFetchError('public URL fetch timed out', 'TIMEOUT')), timeoutMs)
    const abort = () => req.destroy(signal?.reason instanceof Error ? signal.reason : new Error('aborted'))
    signal?.addEventListener('abort', abort, { once: true })
    req.once('error', reject); req.once('close', () => { clearTimeout(timeout); signal?.removeEventListener('abort', abort) }); req.end()
  })
}
async function readBody(body: IncomingMessage, maxBytes: number, signal?: AbortSignal): Promise<string> {
  const chunks: Uint8Array[] = []; let bytes = 0
  for await (const chunk of body) {
    signal?.throwIfAborted(); const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); bytes += value.byteLength
    if (bytes > maxBytes) { body.destroy(); throw new PublicJobFetchError('public URL response is too large', 'RESPONSE_SIZE') }
    chunks.push(new Uint8Array(value))
  }
  return Buffer.concat(chunks).toString('utf8')
}
function htmlToText(html: string): string {
  return cleanText(html.replace(/<(script|style|noscript|svg|canvas)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--([\s\S]*?)-->/g, ' ').replace(/<\/?(?:p|div|li|br|h[1-6]|tr|section|article)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'"))
}
function cleanText(value: string): string { return value.replace(/\r/g, '').replace(/[\t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() }
function publishedAt(html: string): string | undefined {
  return html.match(/(?:datePublished|article:published_time)[^>]{0,200}(\d{4}-\d{2}-\d{2}(?:T[^"'< ]+)?)/i)?.[1]
}
export default JobSourcePublicUrlService

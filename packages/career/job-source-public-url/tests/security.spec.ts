import { describe, expect, it } from 'vitest'
import { fetchPublicJobText, isPublicAddress } from '../src/index.ts'

describe('public job URL boundary', () => {
  it('rejects private, link-local, documentation and metadata destinations', () => {
    for (const address of [
      '127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.2', '::1', 'fc00::1', '2001:db8::1',
      '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '::ffff:7f00:1',
    ]) {
      expect(isPublicAddress(address), address).toBe(false)
    }
    expect(isPublicAddress('8.8.8.8')).toBe(true)
    expect(isPublicAddress('2606:4700:4700::1111')).toBe(true)
  })

  it('rejects unsafe URL forms before issuing a request', async () => {
    await expect(fetchPublicJobText('file:///etc/passwd')).rejects.toMatchObject({ code: 'INVALID_URL' })
    await expect(fetchPublicJobText('http://user:pass@example.com/job')).rejects.toMatchObject({ code: 'INVALID_URL' })
    await expect(fetchPublicJobText('http://127.0.0.1/job')).rejects.toMatchObject({ code: 'BLOCKED_ADDRESS' })
    await expect(fetchPublicJobText('http://169.254.169.254/latest/meta-data')).rejects.toMatchObject({ code: 'BLOCKED_ADDRESS' })
  })
})

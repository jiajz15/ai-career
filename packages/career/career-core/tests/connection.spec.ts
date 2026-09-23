import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import { CareerService } from '../src/index.ts'

class ConnectionAdapter extends LlmAdapter {
  requests: GenerateOptions[] = []

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'CAREER_OK' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CAREER_OK' } }
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

describe('CareerService connection', () => {
  it('uses the Harness LLM runtime and returns a successful probe', async () => {
    const ctx = new Context()
    await ctx.plugin(LlmRuntime)
    const adapter = new ConnectionAdapter()
    ctx.llm.registerAdapter(['mock-career'], adapter)
    await ctx.plugin(CareerService, { provider: 'mock-career', model: 'career-model' })

    const result = await ctx.career.testConnection()

    expect(result).toMatchObject({ ok: true, provider: 'mock-career', model: 'career-model', response: 'CAREER_OK' })
    expect(adapter.requests).toHaveLength(1)
    expect(adapter.requests[0]?.system).toBe('Reply with exactly: CAREER_OK')
  })
})

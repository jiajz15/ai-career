import { describe, expect, it } from 'vitest'
import { fallbackOutput, parseOutput, summarizeOutputError } from '../src/index.ts'

const output = {
  facts: [{ type: 'skill', label: 'Skill', value: 'TypeScript', confidence: 1, sourceBlocks: [0] }],
}

describe('resume intake structured output', () => {
  it('accepts plain, fenced and lightly prefixed JSON', () => {
    expect(parseOutput(JSON.stringify(output))).toEqual(output)
    expect(parseOutput(`\`\`\`json\n${JSON.stringify(output)}\n\`\`\``)).toEqual(output)
    expect(parseOutput(`Result:\n${JSON.stringify(output)}\nDone`)).toEqual(output)
  })

  it('rejects responses that do not match the required schema', () => {
    expect(() => parseOutput('{"facts":[{"value":"missing fields"}]}')).toThrow()
  })

  it('summarizes validation errors without returning model output', () => {
    try {
      parseOutput('{"facts":[{"value":"private resume text"}]}')
    } catch (error) {
      const summary = summarizeOutputError(error)
      expect(summary).toContain('facts.0.type')
      expect(summary).not.toContain('private resume text')
    }
    expect(summarizeOutputError(new SyntaxError('private model output'))).toBe('invalid JSON syntax')
  })

  it('creates reviewable facts when the model returns invalid JSON syntax', () => {
    expect(fallbackOutput([
      { kind: 'heading', text: 'Education', index: 3 },
      { kind: 'paragraph', text: 'Example University', index: 4, page: 1 },
    ])).toEqual({ facts: [
      { type: 'other', label: '简历标题', value: 'Education', confidence: 0.5, sourceBlocks: [3] },
      { type: 'other', label: '简历段落 1', value: 'Example University', confidence: 0.5, sourceBlocks: [4] },
    ] })
  })

  it('splits a large parsed block instead of creating a full-resume aggregate fact', () => {
    const facts = fallbackOutput([
      { kind: 'paragraph', text: 'A'.repeat(1_700), index: 0, page: 1 },
    ]).facts
    expect(facts.map(fact => fact.label)).toEqual(['简历段落 1', '简历段落 2', '简历段落 3'])
    expect(facts.map(fact => fact.value.length)).toEqual([800, 800, 100])
    expect(facts.every(fact => fact.label !== '简历内容')).toBe(true)
  })
})

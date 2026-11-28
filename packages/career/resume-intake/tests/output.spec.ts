import { describe, expect, it } from 'vitest'
import { parseOutput, summarizeOutputError } from '../src/index.ts'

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

  it('rejects empty output and numbered paragraph fallback facts', () => {
    expect(() => parseOutput('{"facts":[]}')).toThrow()
    expect(() => parseOutput(JSON.stringify({ facts: [{ ...output.facts[0], type: 'other', label: '简历段落 1' }] }))).toThrow()
  })

  it('requires source references to identify real parsed blocks', () => {
    expect(parseOutput(JSON.stringify(output), [{ kind: 'paragraph', text: 'TypeScript', index: 0 }])).toEqual(output)
    expect(() => parseOutput(JSON.stringify(output), [{ kind: 'paragraph', text: 'TypeScript', index: 2 }])).toThrow()
  })
})

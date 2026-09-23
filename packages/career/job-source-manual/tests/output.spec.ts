import { describe, expect, it } from 'vitest'
import { fallbackOutput, parseOutput, summarizeOutputError } from '../src/index.ts'

const output = {
  title: '产品设计实习生', company: '示例公司', responsibilities: ['设计产品'],
  requirements: ['熟悉用户研究'], mustHaveSkills: ['Figma'], niceToHaveSkills: [],
}

describe('manual job structured output', () => {
  it('accepts plain, fenced and lightly prefixed JSON', () => {
    expect(parseOutput(JSON.stringify(output))).toEqual(output)
    expect(parseOutput(`\`\`\`json\n${JSON.stringify(output)}\n\`\`\``)).toEqual(output)
    expect(parseOutput(`Result:\n${JSON.stringify(output)}\nDone`)).toEqual(output)
  })

  it('rejects responses that do not match the required schema', () => {
    expect(() => parseOutput('{"title":"missing fields"}')).toThrow()
  })

  it('summarizes errors without returning job text', () => {
    expect(summarizeOutputError(new SyntaxError('private job text'))).toBe('invalid JSON syntax')
  })

  it('keeps the original JD reviewable when model output is invalid twice', () => {
    expect(fallbackOutput({
      untrustedJobText: '产品设计实习生\n负责产品设计',
      userProvidedMetadata: { company: '示例公司' },
    })).toEqual({
      title: '产品设计实习生', company: '示例公司',
      responsibilities: ['产品设计实习生', '负责产品设计'], requirements: [],
      mustHaveSkills: [], niceToHaveSkills: [],
    })
  })
})

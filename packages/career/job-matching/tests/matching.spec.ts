import { describe, expect, it } from 'vitest'
import type { CandidateFact } from '@deepseek-ai/dsh-candidate-profile'
import type { JobPosting } from '@deepseek-ai/dsh-job-catalog'
import { matchJob } from '../src/index.ts'

const preference = {
  ownerId: 'owner-a', locations: ['上海'], minimumSalary: 30_000,
  educationLevels: ['本科'], minimumExperienceYears: 3, desiredSkills: ['TypeScript'],
  jobTypes: [], excludedConditions: [],
  updatedAt: '2026-08-26T00:00:00.000Z',
}
const fact = (type: CandidateFact['type'], label: string, value: string): CandidateFact => ({
  id: crypto.randomUUID(), type, label, value, source: { type: 'manual' }, confidence: 1,
  status: 'confirmed', createdAt: '2026-08-26T00:00:00.000Z', updatedAt: '2026-08-26T00:00:00.000Z',
})
const job = (patch: Partial<JobPosting> = {}): JobPosting => ({
  id: crypto.randomUUID(), ownerId: 'owner-a', title: 'Senior Engineer', company: 'Acme', city: '上海',
  salary: '30k-50k', responsibilities: ['Build TypeScript services'], requirements: ['3 years experience', '本科'],
  mustHaveSkills: ['TypeScript'], niceToHaveSkills: ['Node.js'], rawText: 'job', contentHash: 'a'.repeat(64),
  status: 'active', source: { type: 'manual', importedAt: '2026-08-26T00:00:00.000Z' },
  createdAt: '2026-08-26T00:00:00.000Z', updatedAt: '2026-08-26T00:00:00.000Z', ...patch,
})
const facts = [fact('skill', '技能', 'TypeScript / Node.js'), fact('experience', '经历', '5 years'), fact('education', '学历', '本科')]

describe('matchJob', () => {
  it('returns stable rule evidence and a recommended result for a strong match', () => {
    const first = matchJob(job({ id: '00000000-0000-4000-8000-000000000001' }), preference, facts, 4)
    const second = matchJob(job({ id: '00000000-0000-4000-8000-000000000001' }), preference, facts, 4)
    expect(first).toMatchObject({ score: 100, recommendation: 'recommended', hardFailures: [], gaps: [] })
    expect(first.evidence).toContain('已确认档案覆盖必备技能：TypeScript')
    expect({ ...first, calculatedAt: '' }).toEqual({ ...second, calculatedAt: '' })
  })

  it('applies location, salary, education and experience hard filters', () => {
    const result = matchJob(job({ city: '北京', salary: '20k-25k', requirements: ['8 years experience'] }), preference, facts, 4)
    expect(result.recommendation).toBe('not-recommended')
    expect(result.score).toBeLessThan(40)
    expect(result.hardFailures).toEqual(expect.arrayContaining([
      '工作地点 北京 不符合偏好', '岗位最高薪资低于最低期望', '经验年限低于岗位要求的 8 年',
    ]))
  })

  it('reports missing information and skill gaps instead of guessing', () => {
    const result = matchJob(job({ city: undefined, salary: undefined, mustHaveSkills: ['Rust'] }), preference, [], undefined)
    expect(result.gaps).toContain('缺少必备技能证据：Rust')
    expect(result.missingInformation).toEqual(expect.arrayContaining([
      '岗位未注明工作地点', '岗位薪资无法用于硬性筛选', '没有已确认的候选人事实',
    ]))
  })

  it('treats recruitment type and excluded conditions as hard prerequisites', () => {
    const result = matchJob(job({
      rawText: '校园招聘，应届毕业生，工作安排包含长期出差',
    }), { ...preference, jobTypes: ['社招'], excludedConditions: ['长期出差'] }, facts, 4)
    expect(result.recommendation).toBe('not-recommended')
    expect(result.hardFailures).toEqual(expect.arrayContaining([
      '岗位招聘类型 校招 不符合偏好', '岗位包含不接受条件：长期出差',
    ]))
  })
})

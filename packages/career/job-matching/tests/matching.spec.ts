import { describe, expect, it } from 'vitest'
import type { CandidateFact } from '@deepseek-ai/dsh-candidate-profile'
import type { JobPosting } from '@deepseek-ai/dsh-job-catalog'
import { matchJob } from '../src/index.ts'
import { candidateExperience } from '../src/experience.ts'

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

describe('experience prerequisites and preference ranking', () => {
  it('caps a graduate far below a 5–10 year minimum even with matching skills', () => {
    const result = matchJob(job({ requirements: ['5-10年工作经验'] }), preference,
      [fact('identity', '求职身份', '应届毕业生'), fact('skill', '技能', 'TypeScript'), fact('education', '学历', '本科')])
    expect(result.score).toBeLessThanOrEqual(19)
    expect(result.recommendation).toBe('not-recommended')
    expect(result.hardFailures.join(' ')).toContain('5 年')
  })

  it('uses the lower bound of a range and treats preferred years as a soft condition', () => {
    const strong = matchJob(job({ requirements: ['3-5年工作经验'] }), preference, facts)
    expect(strong.hardFailures).toEqual([])
    const preferred = matchJob(job({ requirements: ['5年以上经验优先'] }), preference,
      [fact('identity', '身份', '应届生'), fact('skill', '技能', 'TypeScript'), fact('education', '学历', '本科')])
    expect(preferred.hardFailures).toEqual([])
    expect(preferred.uncertainties.join(' ')).toContain('优先项')
  })

  it('does not count internships, projects, education dates or age as formal employment', () => {
    const result = matchJob(job({ requirements: ['5年工作经验'] }), preference, [
      fact('experience', '实习经历', '2020.01—2026.01 设计实习生'),
      fact('project', '项目经历', '10年项目经验'), fact('education', '本科', '2018.09—2022.06'),
      fact('identity', '年龄', '25岁'),
    ])
    expect(result.missingInformation.join(' ')).toContain('缺少可核验的正式工作年限')
    expect(result.evidence.join(' ')).not.toContain('年要求')
  })

  it('merges overlapping employment dates instead of adding durations twice', () => {
    const result = matchJob(job({ requirements: ['6年工作经验'] }), preference, [
      fact('experience', '产品设计', '2020.01—2023.01 产品设计师'),
      fact('experience', '兼职设计', '2021.01—2024.01 界面设计师'), fact('skill', '技能', 'TypeScript'),
    ])
    expect(result.recommendation).not.toBe('recommended')
    expect(result.uncertainties.join(' ')).toContain('4 年')
  })

  it('reports missing JD years and salary as unknown rather than satisfied', () => {
    const result = matchJob(job({ requirements: ['本科'], salary: undefined }), preference, facts)
    expect(result.score).toBeLessThan(70)
    expect(result.missingInformation.join(' ')).toContain('未明确最低工作年限')
    expect(result.hardFailures).toEqual([])
  })
})

 describe('completed work years', () => {
  it.each([[0.9, 0], [1, 1], [1.9, 1], [2, 2]])('counts %s years as %s completed years', (value, expected) => {
    expect(candidateExperience([fact('experience', '正式工作', `${value}年工作经验`)]).years).toBe(expected)
  })
  it('combines months before rounding and does not count overlapping jobs twice', () => {
    const records = [fact('experience', '工作A', '2023.01-2023.09'), fact('experience', '工作B', '2023.05-2024.12'), fact('experience', '实习', '2020.01-2023.01')]
    expect(candidateExperience(records, new Date('2026-10-19')).years).toBe(1)
  })
})

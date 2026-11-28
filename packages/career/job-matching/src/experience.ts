/** Extract work experience without counting education, age, projects, or overlapping employment twice. */
import type { CandidateFact } from '@deepseek-ai/dsh-candidate-profile'

/** Job experience constraints; preferred experience does not constitute a hard prerequisite. */
export function jobExperience(value: string): { required?: number; preferred?: number } {
  const result: { required?: number; preferred?: number } = {}
  for (const clause of value.split(/[\n。；;,，]/u)) {
    if (/经验不限|不限经验|无需经验|无经验要求|no experience required/i.test(clause)) continue
    const match = clause.match(/(?<!\d)(\d{1,2}(?:\.\d+)?)\s*(?:[-–—~至到]\s*\d+(?:\.\d+)?)?\s*(?:年|years?)/iu)
    if (!match) continue
    if (!/经验|工作|experience|[-–—~至到]\s*\d+\s*年/i.test(clause)) continue
    const years = Number(match[1])
    const key = /优先|加分|preferred|nice.to.have/i.test(clause) ? 'preferred' : 'required'
    result[key] = Math.max(result[key] ?? 0, years)
  }
  return result
}

/** Read confirmed work durations, merging month ranges and excluding internships and projects. */
export function candidateExperience(facts: readonly CandidateFact[], now = new Date()): { years?: number; graduate: boolean } {
  const graduate = facts.some(fact => ['identity', 'summary', 'education', 'experience'].includes(fact.type)
    && /应届|在校生|尚无正式工作|无正式工作经验|fresh graduate/i.test(`${fact.label} ${fact.value}`))
  const work = facts.filter(fact => fact.type === 'experience' && !/实习|internship|\bintern\b/i.test(`${fact.label} ${fact.value}`))
  const explicit = work.flatMap(fact => {
    const match = `${fact.label} ${fact.value}`.match(/(?<!\d)(\d{1,2}(?:\.\d+)?)\s*(?:年|years?)/iu)
    return match ? [Number(match[1])] : []
  })
  const ranges: [number, number][] = []
  const currentMonth = now.getFullYear() * 12 + now.getMonth()
  for (const fact of work) {
    const pattern = /(20\d{2})[./年-](\d{1,2})月?\s*[-–—~至到]+\s*(?:(20\d{2})[./年-](\d{1,2})月?|至今|现在|present|current)/giu
    for (const match of `${fact.label} ${fact.value}`.matchAll(pattern)) {
      const month = Number(match[2]), endMonth = match[4] === undefined ? undefined : Number(match[4])
      if (month < 1 || month > 12 || (endMonth !== undefined && (endMonth < 1 || endMonth > 12))) continue
      const start = Number(match[1]) * 12 + month - 1
      const end = match[3] === undefined ? currentMonth : Math.min(currentMonth, Number(match[3]) * 12 + Number(match[4]) - 1)
      if (end > start) ranges.push([start, end])
    }
  }
  ranges.sort((a, b) => a[0] - b[0])
  let months = 0, start = -1, end = -1
  for (const range of ranges) {
    if (range[0] > end) { if (end >= 0) months += end - start; [start, end] = range }
    else end = Math.max(end, range[1])
  }
  if (end >= 0) months += end - start
  const values = [...explicit, ...(ranges.length ? [months / 12] : [])]
  return { ...(values.length ? { years: Math.floor(Math.max(...values)) } : graduate ? { years: 0 } : {}), graduate }
}

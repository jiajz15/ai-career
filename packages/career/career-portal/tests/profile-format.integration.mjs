/** Regression against the actual pinned JobFindsMe parser, without network job searches. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { jobfindsmeProfileText } from '../lib/index.js'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const python = process.env.JOBFINDSME_PYTHON ?? join(root, '.dsh-build/career-local/jobfindsme/runtime', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
test('real MCP accepts classified designer facts without relying on recognized programming skills', { skip: !existsSync(python) }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'career-profile-format-'))
  const facts = [
    { type: 'education', label: '示例大学硕士', value: '2020.09—2022.06 示例大学 设计创新专业硕士' },
    { type: 'experience', label: '示例公司产品设计师', value: '2023.01—2025.01 示例公司 产品设计师，负责用户研究与界面设计' },
    { type: 'project', label: '医疗服务小程序', value: '2024.01—2024.06 医疗服务小程序，负责交互流程与产品原型' },
  ]
  const client = new Client({ name: 'career-profile-regression', version: '1' })
  try {
    await client.connect(new StdioClientTransport({ command: python, args: ['-m', 'jobfindsme.mcp'], env: { JOBFINDSME_DB_PATH: join(home, 'jobs.sqlite3') } }))
    const path = join(home, 'profile.txt')
    const args = { resume_path: path, target_role: '产品设计师', mode: 'forget-source' }
    await writeFile(path, facts.map(f => `${f.label}: ${f.value}`).join('\n'))
    const broken = await client.callTool({ name: 'setup', arguments: args })
    assert.ok(broken.isError)
    assert.match(JSON.stringify(broken), /no supported profile facts/)
    await writeFile(path, jobfindsmeProfileText(facts))
    const fixed = await client.callTool({ name: 'setup', arguments: args })
    assert.ok(!fixed.isError, JSON.stringify(fixed))
    assert.deepEqual(fixed.structuredContent.fact_counts, { skill: 0, project: 1, experience: 1, education: 1 })
  } finally {
    await client.close()
    await rm(home, { recursive: true, force: true })
  }
})


test('pinned get_jobs handler serializes Pydantic details before registry JSON encoding', { skip: !existsSync(python) }, () => {
  const code = `
import json, runpy, sys
runpy.run_path(sys.argv[1], run_name='career_compat')
from jobfindsme.contracts import JobDetails, JobPosting
from jobfindsme.mcp.registry import ToolRegistry
class Core:
    def get_job_details(self, **kwargs):
        return JobDetails.model_construct(job=JobPosting.model_construct(job_id='fixture-job', title='Example', company='Example', description='3年工作经验'))
result = ToolRegistry(Core()).call('get_jobs', {'job_id':'fixture-job'})
assert not result['isError'], result
assert result['structuredContent']['job']['job_id'] == 'fixture-job'
assert json.loads(result['content'][0]['text'])['job']['description'] == '3年工作经验'
print('PASS')
`
  assert.equal(execFileSync(python, ['-c', code, join(root, 'packages/career/career-portal/runtime/mcp-entry.py')], { encoding: 'utf8' }).trim(), 'PASS')
})

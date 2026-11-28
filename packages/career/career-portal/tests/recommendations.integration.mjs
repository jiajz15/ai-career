/** Exercise recommendation start, background search, and process cancellation through the real application. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, writeFile, readFile, copyFile, chmod, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
const root = fileURLToPath(new URL('../../../../', import.meta.url))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

test('recommendation toggle imports jobs and kills an in-flight MCP search', { timeout: 45000, skip: process.platform === 'win32' }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'career-recommend-'))
  const fixture = join(home, 'jobfindsme.py')
  await copyFile(new URL('./fixtures/jobfindsme.py', import.meta.url), fixture)
  await chmod(fixture, 0o700)
  const profile = join(home, 'profiles/career')
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({ private: true, type: 'module', dsh: { profile: {
    bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-career-app'],
  } } }))
  await writeFile(join(profile, 'cordis.patch.yml'), '- id: jobfindsme-mcp\n  disabled: true\n- id: career-portal\n  config:\n    username: career\n    accessCode: career-local\n    recommendationIntervalMs: 1000\n')
  const probe = createServer().listen(0, '127.0.0.1'); await once(probe, 'listening')
  const port = probe.address().port; await new Promise(resolve => probe.close(resolve))
  const child = spawn(process.execPath, ['--import', 'tsx/esm', 'apps/cli/src/bin.ts', '--profile', 'career', '--no-open', '--port', String(port)], {
    cwd: root, env: { ...process.env, DSH_HOME: home, JOBFINDSME_PYTHON: fixture }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let logs = ''; child.stdout.on('data', data => { logs += data }); child.stderr.on('data', data => { logs += data })
  t.after(async () => { if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited } await rm(home, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${port}/career`
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) throw new Error(logs)
    try { if ((await (await fetch(base)).text()).includes('toggleRecommendations')) break } catch (error) { if (!(error instanceof TypeError)) throw error }
    await sleep(100)
  }
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'career', accessCode: 'career-local' }) })
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const post = async (path, body) => {
    const response = await fetch(base + '/api/' + path, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const value = await response.json(); assert.ok(response.ok, JSON.stringify(value)); return value
  }
  const state = async () => (await fetch(base + '/api/state', { headers: { Cookie: cookie } })).json()
  let p = await post('profile/create', {})
  p = await post('facts/add', { version: p.version, type: 'skill', label: '设计工具', value: 'Figma' })
  p = await post('facts/transition', { version: p.version, factId: p.facts[0].id, status: 'confirmed' })
  p = await post('facts/add', { version: p.version, type: 'identity', label: '求职身份', value: '应届毕业生' })
  await post('facts/transition', { version: p.version, factId: p.facts[1].id, status: 'confirmed' })
  await post('jobs/preference', { desiredSkills: ['产品设计师'], locations: ['上海'], educationLevels: [], jobTypes: [], excludedConditions: [] })
  assert.equal((await post('jobs/boss/connect', {})).status, 'connecting')
  await post('jobs/boss/connect', {})
  let completed = false
  for (let i = 0; i < 200; i++) {
    const s = await state(); assert.notEqual(s.jobDiscovery.status, 'failed', s.jobDiscovery.error)
    if (s.jobDiscovery.status === 'succeeded') { completed = true; assert.equal(s.jobDiscovery.enabled, false); assert.equal(s.jobDiscovery.progress, 100); assert.equal(s.bossConnection.status, 'ready'); break }
    await sleep(100)
  }
  assert.ok(completed, logs)
  await sleep(1200)
  assert.equal(await readFile(join(home, 'searches'), 'utf8'), '1', 'one click must not schedule another search')
  await post('jobs/recommendations', { enabled: true })
  for (let i = 0; i < 200; i++) {
    if (Number(await readFile(join(home, 'searches'), 'utf8')) >= 2) break
    await sleep(100)
  }
  assert.match(await readFile(join(home, 'snapshot'), 'utf8'), /Figma/)
  const before = await state(); assert.equal(before.jobs.length, 1)
  assert.equal(before.jobDiscovery.progress, 20)
  assert.ok(Number.isFinite(Date.parse(before.jobDiscovery.stageStartedAt)))
  assert.ok(before.matchReports[0].score <= 19)
  assert.equal(before.matchReports[0].recommendation, 'not-recommended')
  assert.match(before.matchReports[0].hardFailures.join(' '), /5 年/)
  const updated = await post('jobs/preference', { desiredSkills: ['产品设计师'], locations: ['上海'], minimumSalary: 12000, educationLevels: [], jobTypes: ['校招'], excludedConditions: ['长期出差'] })
  assert.equal(updated.discovery.enabled, true)
  for (let i = 0; i < 200; i++) {
    if (Number(await readFile(join(home, 'searches'), 'utf8')) >= 3) break
    await sleep(100)
  }
  const changed = await state()
  assert.equal(changed.jobPreference.minimumSalary, 12000)
  assert.deepEqual(changed.jobPreference.jobTypes, ['校招'])
  assert.deepEqual(changed.jobPreference.excludedConditions, ['长期出差'])
  const stopped = await post('jobs/recommendations', { enabled: false })
  assert.equal(stopped.enabled, false); assert.equal(stopped.status, 'stopped')
  await sleep(1500)
  assert.equal((await state()).jobs.length, 1)
  assert.equal(await readFile(join(home, 'searches'), 'utf8'), '3')
  assert.equal(await readFile(join(home, 'stopped'), 'utf8'), 'stopped')
})

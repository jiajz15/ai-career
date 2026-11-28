/** Verify a manually configured model through the assembled Career HTTP application. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

test('manual model configuration and classified resume intake through the assembled application', { timeout: 60000 }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'career-model-'))
  const requests = []
  let upstreamText = 'CAREER_OK'
  const upstream = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ url: req.url, body: JSON.parse(body), authorization: req.headers.authorization })
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const delta of [{ role: 'assistant', content: upstreamText }, {}]) {
      res.write('data: ' + JSON.stringify({
        id: 'local-test', object: 'chat.completion.chunk', created: 1,
        model: 'DeepSeek-V4.1-Flash-1017',
        choices: [{ index: 0, delta, finish_reason: delta.content ? null : 'stop' }],
      }) + '\n\n')
    }
    res.end('data: [DONE]\n\n')
  })
  const upstreamPort = await listen(upstream)
  const probe = createServer()
  const port = await listen(probe)
  await new Promise(resolve => probe.close(resolve))
  const profile = join(home, 'profiles/career')
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    private: true, type: 'module', dsh: { profile: {
      bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-career-app'],
    } },
  }))
  await writeFile(join(profile, 'cordis.patch.yml'), '- id: jobfindsme-mcp\n  disabled: true\n')
  let child = spawn(process.execPath, [
    '--import', 'tsx/esm', 'apps/cli/src/bin.ts', '--profile', 'career', '--no-open', '--port', String(port),
  ], { cwd: root, env: { ...process.env, DSH_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.on('data', data => { output += data })
  t.after(async () => {
    const exited = once(child, 'exit')
    if (child.exitCode === null) { child.kill('SIGTERM'); await exited }
    await new Promise(resolve => upstream.close(resolve))
    await rm(home, { recursive: true, force: true })
  })
  const base = `http://127.0.0.1:${port}/career`
  let ready = false
  for (let attempt = 0; attempt < 300; attempt++) {
    if (child.exitCode !== null) throw new Error(output)
    try {
      const response = await fetch(base)
      if (response.ok && (await response.text()).includes('id="onboardingModel"')) { ready = true; break }
    } catch (error) {
      // Connection refusal is expected until the local HTTP listener starts.
      if (!(error instanceof TypeError)) throw error
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.ok(ready, output)
  const page = await (await fetch(base)).text()
  assert.match(page, /<input id="onboardingModel"/)
  assert.match(page, /<input id="onboardingProvider"/)
  assert.doesNotMatch(page, /id="onboardingDiscoverModels"/)
  const login = await fetch(base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'career', accessCode: 'career-local' }),
  })
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const config = {
    provider: 'aliyun-manual', model: 'DeepSeek-V4.1-Flash-1017', apiKey: 'local-test-key',
    baseURL: `http://127.0.0.1:${upstreamPort}/v1`,
  }
  const response = await fetch(base + '/api/model/test', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(config),
  })
  const result = await response.json()
  assert.equal(response.status, 200, JSON.stringify(result))
  assert.equal(requests[0].body.model, config.model)
  assert.equal(requests[0].url, '/v1/chat/completions')
  assert.equal(requests[0].authorization, 'Bearer local-test-key')
  const stateText = await (await fetch(base + '/api/state', { headers: { Cookie: cookie } })).text()
  const state = JSON.parse(stateText)
  assert.equal(state.modelConfig.model, config.model)
  assert.equal(state.modelConfig.provider, config.provider)
  assert.equal(state.modelConfig.baseURL, config.baseURL)
  assert.ok(state.modelConfig.credentialConfigured)
  assert.ok(!stateText.includes(config.apiKey))
  const post = async (path, body) => {
    const response = await fetch(base + '/api/' + path, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    return { status: response.status, body: await response.json() }
  }
  const facts = [
    ['identity', '姓名', '测试候选人'], ['education', '示例大学·硕士', '示例大学硕士'],
    ['experience', '示例公司·产品设计师', '示例公司产品设计师'], ['project', '健康服务小程序', '健康服务小程序'],
    ['skill', '设计工具', 'Figma'], ['language', '语言能力', '英语'], ['certification', '设计证书', '设计证书'],
  ].map(([type, label, value]) => ({ type, label, value, confidence: 1, sourceBlocks: [0] }))
  const upload = await post('resumes/upload', {
    fileName: 'classified.docx', mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    contentBase64: 'UEsDBBQAAAAAAEouU13HHBc8CAAAAAgAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbDxUeXBlcy8+UEsDBBQAAAAAAEouU13DMoAyYAEAAGABAAARAAAAd29yZC9kb2N1bWVudC54bWw8dzpkb2N1bWVudCB4bWxuczp3PSJodHRwOi8vc2NoZW1hcy5vcGVueG1sZm9ybWF0cy5vcmcvd29yZHByb2Nlc3NpbmdtbC8yMDA2L21haW4iPjx3OmJvZHk+PHc6cD48dzpyPjx3OnQ+5aeT5ZCN77ya5rWL6K+V5YCZ6YCJ5Lq644CC5pWZ6IKy57uP5Y6G77ya56S65L6L5aSn5a2m56GV5aOr44CC5bel5L2c57uP5Y6G77ya56S65L6L5YWs5Y+45Lqn5ZOB6K6+6K6h5biI44CC6aG555uu57uP5Y6G77ya5YGl5bq35pyN5Yqh5bCP56iL5bqP44CC5oqA6IO977yaRmlnbWHjgILor63oqIDvvJroi7Hor63jgILor4HkuabvvJrorr7orqHor4HkuabjgII8L3c6dD48L3c6cj48L3c6cD48L3c6Ym9keT48L3c6ZG9jdW1lbnQ+UEsBAhQDFAAAAAAASi5TXcccFzwIAAAACAAAABMAAAAAAAAAAAAAAIABAAAAAFtDb250ZW50X1R5cGVzXS54bWxQSwECFAMUAAAAAABKLlNdwzKAMmABAABgAQAAEQAAAAAAAAAAAAAAgAE5AAAAd29yZC9kb2N1bWVudC54bWxQSwUGAAAAAAIAAgCAAAAAyAEAAAAA',
  })
  assert.equal(upload.status, 200)
  upstreamText = JSON.stringify({ facts })
  const processed = await post('resumes/process', { sourceId: upload.body.id })
  assert.equal(processed.status, 200, JSON.stringify(processed.body))
  const after = await (await fetch(base + '/api/state', { headers: { Cookie: cookie } })).json()
  assert.deepEqual(after.profile.facts.map(fact => ({ type: fact.type, label: fact.label, status: fact.status })),
    facts.map(fact => ({ type: fact.type, label: fact.label, status: 'unconfirmed' })))
  assert.equal(after.versions.length, 1)
  assert.ok(requests.at(-1).body.messages.some(message => String(message.content).includes('basic information')))
  upstreamText = 'invalid JSON'
  const failed = await post('resumes/process', { sourceId: upload.body.id })
  assert.notEqual(failed.status, 200)
  assert.match(failed.body.error, /简历分类提取失败/)
  const unchanged = await (await fetch(base + '/api/state', { headers: { Cookie: cookie } })).json()
  assert.equal(unchanged.profile.facts.length, facts.length)
  assert.equal(unchanged.versions.length, 1)
  // Exercise the workbench against real storage, parser, optimizer and DOCX renderer.
  const readState = async () => (await fetch(base + '/api/state', { headers: { Cookie: cookie } })).json()
  let fresh = await readState()
  const evidence = fresh.profile.facts.find(f => f.type === 'experience')
  const confirmed = await post('facts/transition', { version: fresh.profile.version, factId: evidence.id, status: 'confirmed' })
  assert.equal(confirmed.status, 200)
  const imported = await post('jobs/manual', { title: '产品设计师', company: 'Example', text: '岗位职责：产品设计，设计用户界面。岗位要求：有产品设计经验。' })
  assert.equal(imported.status, 200, JSON.stringify(imported.body))
  fresh = await readState()
  const job = fresh.jobs[0]
  const snapshot = await post('jobs/snapshot', { jobId: job.id })
  const created = await post('optimizer/tasks', { candidateProfileVersion: fresh.profile.version, baseResumeVersionId: fresh.versions[0].id, jobSnapshotId: snapshot.body.id, idempotencyKey: 'workbench-flow' })
  const task = created.body
  assert.equal(created.status, 200)
  const node = fresh.versions[0].document.nodes[0]
  const input = { operation: { type: 'replace', targetNodeId: node.id, text: evidence.value }, candidateFactIds: [evidence.id], jdRequirementRefs: [snapshot.body.job.requirements[0] || snapshot.body.job.responsibilities[0]], rationale: '使已确认产品设计经验对应岗位要求' }
  upstreamText = JSON.stringify({ patches: [input, { ...input, candidateFactIds: [crypto.randomUUID()] }] })
  const invalidBatch = await post('optimizer/generate', { taskId: task.id })
  assert.notEqual(invalidBatch.status, 200)
  assert.equal((await readState()).optimizationPatches.length, 0, 'invalid evidence must not publish a partial batch')
  upstreamText = JSON.stringify({ patches: [input] })
  const generated = await post('optimizer/generate', { taskId: task.id })
  assert.equal(generated.status, 200, JSON.stringify(generated.body))
  fresh = await readState()
  let proposal = fresh.optimizationPatches[0]
  assert.equal(proposal.status, 'pending')
  assert.equal(fresh.optimizationProfiles[0].facts.length, 1)
  assert.deepEqual(fresh.optimizationPreviews[0].document.nodes, fresh.versions[0].document.nodes)
  assert.notEqual((await post('optimizer/apply', { taskId: task.id, expectedRevision: task.revision })).status, 200)
  await post('optimizer/patches/transition', { patchId: proposal.id, expectedRevision: proposal.revision, status: 'approved' })
  fresh = await readState()
  assert.equal(fresh.optimizationPreviews[0].document.nodes[0].text, evidence.value)
  proposal = fresh.optimizationPatches[0]
  await post('optimizer/patches/reset', { patchId: proposal.id, expectedRevision: proposal.revision })
  fresh = await readState(); proposal = fresh.optimizationPatches[0]
  assert.equal(fresh.optimizationPreviews[0].document.nodes[0].text, node.text)
  const edited = await post('optimizer/patches/edit', { ...proposal, patchId: proposal.id, expectedRevision: proposal.revision, operation: { ...proposal.operation, text: evidence.value + '。' }, rationale: '手动调整标点' })
  assert.equal(edited.status, 200)
  assert.equal(edited.body.status, 'pending')
  await post('optimizer/patches/transition', { patchId: proposal.id, expectedRevision: edited.body.revision, status: 'approved' })
  const saved = await post('optimizer/save', { taskId: task.id, expectedRevision: task.revision })
  const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited
  child = spawn(process.execPath, ['--import', 'tsx/esm', 'apps/cli/src/bin.ts', '--profile', 'career', '--no-open', '--port', String(port)], { cwd: root, env: { ...process.env, DSH_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', data => { output += data }); child.stderr.on('data', data => { output += data })
  let resumed
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) throw new Error(output)
    try { resumed = await readState(); if (resumed.optimizationTasks) break } catch {}
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.equal(resumed.optimizationTasks[0].revision, saved.body.revision)
  assert.equal(resumed.optimizationPatches[0].status, 'approved')
  assert.equal(resumed.optimizationPreviews[0].document.nodes[0].text, evidence.value + '。')
  const applied = await post('optimizer/apply', { taskId: task.id, expectedRevision: saved.body.revision })
  assert.equal(applied.status, 200, JSON.stringify(applied.body))
  const file = await post('artifacts/generate', { jobSnapshotId: task.jobSnapshotId, candidateProfileVersion: task.candidateProfileVersion, baseResumeVersionId: task.baseResumeVersionId, resumeVersionId: applied.body.id, format: 'docx' })
  assert.equal(file.status, 200, JSON.stringify(file.body))
  const download = await fetch(base + '/api/artifacts/' + file.body.artifact.id + '/download', { headers: { Cookie: cookie } })
  assert.equal(download.status, 200)
  assert.equal(Buffer.from(await download.arrayBuffer()).subarray(0, 2).toString(), 'PK')
  fresh = await readState(); proposal = fresh.optimizationPatches[0]
  await post('optimizer/patches/reset', { patchId: proposal.id, expectedRevision: proposal.revision })
  fresh = await readState(); proposal = fresh.optimizationPatches[0]
  await post('optimizer/patches/transition', { patchId: proposal.id, expectedRevision: proposal.revision, status: 'rejected' })
  fresh = await readState()
  assert.equal(fresh.optimizationPreviews[0].document.nodes[0].text, node.text)
  assert.equal(fresh.optimizedResumeVersions.find(v => v.id === applied.body.id).document.nodes[0].text, evidence.value + '。')

})

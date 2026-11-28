import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { generateOptimization } from './optimizer-generation.ts'
import { bossBrowser } from './boss-browser.ts'
import * as mcpClient from '@deepseek-ai/dsh-mcp-client'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { ensureJobfindsmeRuntime } from './jobfindsme-runtime.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { CallId } from '@deepseek-ai/dsh-llm'
import { settingsNamespace } from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-career-core'
import type {} from '@deepseek-ai/dsh-candidate-profile'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-job-catalog'
import type {} from '@deepseek-ai/dsh-job-matching'
import type {} from '@deepseek-ai/dsh-job-source-manual'
import type {} from '@deepseek-ai/dsh-job-source-public-url'
import type { JobPreference } from '@deepseek-ai/dsh-job-matching'
import type { JsonValue, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-resume-intake'
import type { ResumePatchInput } from '@deepseek-ai/dsh-resume-optimizer'
import type { ArtifactFormat, JobWorkspaceStatus } from '@deepseek-ai/dsh-resume-render'
import type {} from '@deepseek-ai/dsh-resume-render'
import type {} from '@deepseek-ai/dsh-resume-parser'

export const name = 'career-portal'
export const inject = [
  'webServer', 'credentials', 'settings', 'llm', 'career', 'candidateProfiles', 'resumeParser', 'resumeIntake',
  'jobCatalog', 'jobMatching', 'jobSourceManual', 'jobSourcePublicUrl', 'resumeOptimizer', 'resumeRender', 'tools',
]
export interface Config { username?: string; accessCode: string; recommendationIntervalMs?: number }
export const Config: z<Config> = z.object({
  username: z.string().default('career'),
  accessCode: z.string().required(),
  recommendationIntervalMs: z.number().min(1000).default(900_000),
})
const MAX_BODY = 14 * 1024 * 1024

export function apply(ctx: Context, config: Config): void {
  const username = config.username?.trim() || 'career'
  if (config.accessCode.length < 8) throw new Error('career portal accessCode must contain at least 8 characters')
  const sessionToken = signedSession(username, config.accessCode)
  const page = readFile(new URL('../assets/index.html', import.meta.url), 'utf8')
  let lastDiscovery: JobDiscoveryStatus = { status: 'idle', enabled: false }
  let controller: AbortController | undefined
  let activeRun: Promise<void> | undefined
  let disconnect: (() => Promise<void>) | undefined
  let bossConnection = { status: 'idle', message: '连接BOSS后可扩展岗位来源' }
  const bossController = new AbortController()
  const optimizationRuns = new Map<string, Promise<void>>()
  const optimizationController = new AbortController()
  ctx.effect(() => async () => { optimizationController.abort(); await Promise.allSettled(optimizationRuns.values()) }, 'career optimization generation shutdown')
  let bossTask: Promise<void> | undefined
  function connectBoss(ownerId: string): void {
    if (bossTask) return
    bossConnection = { status: 'connecting', message: '正在准备BOSS浏览器连接…' }
    bossTask = (async () => {
      try {
        const signal = bossController.signal
        const home = resolveDshHome()
        const python = await ensureJobfindsmeRuntime(home, signal, message => { bossConnection = { status: 'connecting', message } })
        const opened = await bossBrowser(python, home, 'connect', signal)
        if (!opened.ok) throw new Error(opened.message)
        bossConnection = { status: 'awaiting-login', message: opened.message }
        for (let attempt = 0; attempt < 24; attempt++) {
          await delay(5000, undefined, { signal })
          const checked = await bossBrowser(python, home, 'check', signal)
          if (checked.ok) {
            bossConnection = { status: 'ready', message: 'BOSS连接成功，已开始搜索。搜索期间请保持专用浏览器打开。' }
            startRecommendations(ownerId)
            return
          }
          bossConnection = { status: 'awaiting-login', message: '等待BOSS登录或验证完成，正在自动检测…' }
        }
        bossConnection = { status: 'failed', message: '尚未确认BOSS可检索。请完成浏览器登录或验证，再点击连接BOSS重试。' }
      } catch (error) {
        if (!bossController.signal.aborted) bossConnection = { status: 'failed', message: error instanceof Error ? error.message : String(error) }
      } finally { bossTask = undefined }
    })()
  }
  ctx.effect(() => async () => { bossController.abort(); await bossTask }, 'career BOSS connection shutdown')

  async function stopRecommendations(): Promise<void> {
    controller?.abort(new Error('用户已停止推荐'))
    lastDiscovery = { ...lastDiscovery, enabled: false, status: 'stopped', message: '推荐已关闭' }
    await disconnect?.()
    disconnect = undefined
    await activeRun
    controller = undefined
    activeRun = undefined
  }
  function startRecommendations(ownerId: string): void {
    if (activeRun !== undefined) return
    if (!ctx.jobMatching.getPreference(ownerId).desiredSkills[0]?.trim()) throw new Error('请先在岗位偏好中填写目标职位')
    if (ctx.candidateProfiles.confirmedFacts(ownerId).length === 0) throw new Error('请先确认档案事实后开启推荐')
    const current = new AbortController()
    controller = current
    lastDiscovery = { status: 'installing', enabled: true, progress: 0, stageStartedAt: new Date().toISOString(), message: '正在检查推荐服务…' }
    activeRun = (async () => {
      try {
        const home = resolveDshHome()
        const python = await ensureJobfindsmeRuntime(home, current.signal, message => {
          if (!current.signal.aborted) lastDiscovery = { ...lastDiscovery, status: 'installing', enabled: true, progress: 2, stageStartedAt: new Date().toISOString(), message }
        })
        current.signal.throwIfAborted()
        lastDiscovery = { status: 'connecting', enabled: true, progress: 5, stageStartedAt: new Date().toISOString(), message: '正在连接 JobFindsMe MCP…' }
        if (ctx.tools.get('mcp__jobfindsme__search_jobs') === undefined) {
          const fiber = ctx.plugin(mcpClient, {
            transport: 'stdio', serverName: 'jobfindsme', command: python,
            args: [fileURLToPath(new URL('../runtime/mcp-entry.py', import.meta.url))], env: { JOBFINDSME_DB_PATH: join(home, 'jobfindsme/jobs.sqlite3') },
            cwd: home, toolCallTimeoutMs: 180_000, failOnStartupError: true, reconnect: { enabled: false },
          })
          disconnect = async () => { await fiber.dispose() }
          await fiber
        }
        current.signal.throwIfAborted()
        {
          lastDiscovery = { ...lastDiscovery, status: 'searching', enabled: true, progress: 10, stageStartedAt: new Date().toISOString(), message: '正在准备档案和岗位偏好…' }
          const result = await discoverJobs(ctx, ownerId, ctx.jobMatching.getPreference(ownerId), current.signal, (progress, message) => {
            if (!current.signal.aborted) lastDiscovery = { ...lastDiscovery, progress, message, stageStartedAt: new Date().toISOString() }
          })
          current.signal.throwIfAborted()
          if (result.status === 'failed') throw new Error(result.error ?? '岗位搜索失败')
          lastDiscovery = { ...result, status: 'succeeded', enabled: false, progress: 100, stageStartedAt: new Date().toISOString(), message: '本轮搜索完成' }
        }
      } catch (error) {
        if (!current.signal.aborted) lastDiscovery = { status: 'failed', enabled: false, error: error instanceof Error ? error.message : String(error) }
      } finally {
        await disconnect?.()
        disconnect = undefined
        if (!current.signal.aborted) { activeRun = undefined; controller = undefined }
      }
    })()
  }
  ctx.effect(() => stopRecommendations, 'career recommendations shutdown')
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/career',
    async handler(req, res) {
      try {
        const url = new URL(req.url ?? '/career', 'http://localhost')
        if (req.method === 'GET' && (url.pathname === '/career' || url.pathname === '/career/')) {
          html(res, await page); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/login') {
          const body = await jsonBody(req)
          if (body['username'] !== username || body['accessCode'] !== config.accessCode) {
            json(res, 401, { error: '用户名或访问码错误' }); return
          }
          res.setHeader(
            'Set-Cookie',
            'career_session=' + sessionToken
              + '; Path=/career; HttpOnly; SameSite=Strict; Max-Age=2592000',
          )
          json(res, 200, { ok: true }); return
        }
        const token = cookie(req, 'career_session')
        if (!token || !equalToken(token, sessionToken)) { json(res, 401, { error: '请先登录' }); return }
        const ownerId = 'local:' + username
        if (req.method === 'POST' && url.pathname === '/career/api/logout') {
          res.setHeader(
            'Set-Cookie',
            'career_session=; Path=/career; HttpOnly; SameSite=Strict; Max-Age=0',
          )
          json(res, 200, { ok: true }); return
        }
        if (req.method === 'GET' && url.pathname === '/career/api/state') {
          const selection = ctx.career.currentModel()
          const selectedDirectory = ctx.llm.listConfigurableProviders()
            .find(entry => entry.provider === selection.provider)
          const credential = await ctx.credentials.describe(credentialForProvider(ctx, selection.provider, selectedDirectory))
          const active = new Set(ctx.llm.listProviders().map(provider => provider.id))
          json(res, 200, {
            modelConfig: {
              ...selection,
              baseURL: providerSettings(ctx, selectedDirectory)?.['baseURL'],
              credentialConfigured: credential.configured, credentialSource: credential.source,
              credentialWritable: credential.writable,
            },
            modelProviders: ctx.llm.listConfigurableProviders().map(provider => ({
              provider: provider.provider,
              displayName: provider.displayName,
              active: active.has(provider.provider),
            })),
            profile: ctx.candidateProfiles.get(ownerId),
            sources: ctx.resumeParser.listSources(ownerId).map(({ contentBase64: _, ...source }) => source),
            versions: ctx.resumeParser.listVersions(ownerId),
            jobs: ctx.jobCatalog.list(ownerId),
            jobSnapshots: ctx.jobCatalog.listSnapshots(ownerId),
            jobPreference: ctx.jobMatching.getPreference(ownerId),
            matchReports: ctx.jobMatching.matchAll(ownerId),
            jobDiscovery: lastDiscovery,
            bossConnection,
            customizationTargets: ctx.jobMatching.listCustomizationTargets(ownerId),
            optimizationTasks: ctx.resumeOptimizer.listTasks(ownerId),
            optimizationPatches: ctx.resumeOptimizer.listTasks(ownerId)
              .flatMap(task => ctx.resumeOptimizer.listPatches(ownerId, task.id)),
            optimizedResumeVersions: ctx.resumeOptimizer.listVersions(ownerId),
            optimizationPreviews: ctx.resumeOptimizer.listTasks(ownerId).map(task => {
              try { return { taskId: task.id, document: ctx.resumeOptimizer.previewTask(ownerId, task.id) } }
              catch (error) { return { taskId: task.id, error: error instanceof Error ? error.message : '预览失败' } }
            }),
            optimizationProfiles: ctx.resumeOptimizer.listTasks(ownerId).map(task => ({ taskId: task.id, facts: ctx.candidateProfiles.versions(ownerId).find(profile => profile.version === task.candidateProfileVersion)?.facts.filter(fact => fact.status === 'confirmed') ?? [] })),
            jobWorkspaces: ctx.resumeRender.listWorkspaces(ownerId),
            generatedArtifacts: ctx.resumeRender.listArtifacts(ownerId),
          }); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/model/discover') {
          const body = await jsonBody(req)
          const provider = string(body, 'provider')
          const baseURL = optionalString(body, 'baseURL')
          const apiKey = optionalString(body, 'apiKey')
          const directory = ctx.llm.listConfigurableProviders().find(entry => entry.provider === provider)
          if (directory === undefined) { json(res, 400, { error: '该 Provider 未在 Harness 中注册' }); return }
          const active = ctx.llm.listProviders().some(entry => entry.id === provider)
          const models = directory.settingsNs === 'llm-deepseek' || (active && baseURL === undefined && apiKey === undefined)
            ? await ctx.llm.listModels(provider)
            : await ctx.llm.discoverModels(directory.settingsNs, {
              provider,
              ...(baseURL === undefined ? {} : { baseURL }),
              ...(apiKey === undefined ? {} : { apiKey }),
            })
          json(res, 200, { models: models.map(model => ({ id: model.id, name: model.name ?? model.id })) })
          return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/model/test') {
          const body = await jsonBody(req)
          const provider = string(body, 'provider')
          const model = string(body, 'model')
          const baseURL = optionalString(body, 'baseURL')
          const apiKey = typeof body['apiKey'] === 'string' ? body['apiKey'].trim() : ''
          const directory = ctx.llm.listConfigurableProviders().find(entry => entry.provider === provider)
          const credential = credentialForProvider(ctx, provider, directory)
          if (directory?.settingsNs !== 'llm-deepseek' && baseURL === undefined) {
            json(res, 400, { error: '请填写 OpenAI 兼容接口的 Base URL' }); return
          }
          if (apiKey) await ctx.credentials.set(credential, apiKey)
          if (directory?.settingsNs === 'llm-deepseek') {
            await ctx.settings.mutate(settingsNamespace(directory.settingsNs), [
              { op: 'set', path: ['apiKeyEnv'], value: credential },
              baseURL === undefined
                ? { op: 'unset', path: ['baseURL'] }
                : { op: 'set', path: ['baseURL'], value: baseURL },
            ])
          } else {
            await ctx.settings.mutate(settingsNamespace('llm-pi-ai'), [{
              op: 'set', path: ['providers', provider], value: {
                displayName: provider, api: 'openai-completions', baseURL,
                apiKeyEnv: credential, models: [{ id: model, name: model }],
              },
            }])
          }
          await ctx.career.selectModel({ provider, model })
          const result = await ctx.career.testConnection()
          json(res, result.ok ? 200 : 400, result.ok
            ? { ok: true, provider: result.provider, model: result.model, latencyMs: result.latencyMs }
            : { error: result.error ?? '模型没有返回有效响应' })
          return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/profile/create') {
          json(res, 200, await ctx.candidateProfiles.create(ownerId)); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/facts/add') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.candidateProfiles.addFact(ownerId, number(body, 'version'), {
            type: string(body, 'type') as 'other',
            label: string(body, 'label'),
            value: string(body, 'value'),
            source: { type: 'manual' },
          })); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/facts/transition') {
          const body = await jsonBody(req)
          const method = body['status'] === 'confirmed' ? 'confirmFact' : 'rejectFact'
          json(
            res,
            200,
            await ctx.candidateProfiles[method](
              ownerId,
              number(body, 'version'),
              string(body, 'factId'),
            ),
          ); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/facts/correct') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.candidateProfiles.correctFact(ownerId, {
            expectedVersion: number(body, 'version'),
            factId: string(body, 'factId'),
            label: string(body, 'label'),
            value: string(body, 'value'),
          })); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/facts/delete') {
          const body = await jsonBody(req)
          const factId = string(body, 'factId')
          const fact = ctx.candidateProfiles.get(ownerId)?.facts.find(item => item.id === factId)
          if (fact === undefined) { json(res, 404, { error: '事实不存在' }); return }
          if (fact.status === 'unconfirmed') {
            json(res, 400, { error: '待确认事实不能作为历史操作删除' }); return
          }
          json(res, 200, await ctx.candidateProfiles.deleteFact(
            ownerId,
            number(body, 'version'),
            factId,
          )); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/resumes/upload') {
          const body = await jsonBody(req)
          const source = await ctx.resumeParser.upload({
            ownerId,
            fileName: string(body, 'fileName'),
            mediaType: string(body, 'mediaType') as 'application/pdf',
            contentBase64: string(body, 'contentBase64'),
          })
          json(res, 200, { ...source, contentBase64: undefined }); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/resumes/process') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.resumeIntake.process(ownerId, string(body, 'sourceId'))); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/resumes/delete') {
          const body = await jsonBody(req)
          json(res, 200, {
            deleted: await ctx.resumeParser.deleteSource(ownerId, string(body, 'sourceId')),
          }); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/jobs/manual') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.jobSourceManual.import({
            ownerId, text: string(body, 'text'),
            ...optionalStrings(body, ['company', 'title', 'city', 'salary', 'originalUrl']),
          })); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/jobs/public-url') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.jobSourcePublicUrl.import(ownerId, string(body, 'url'))); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/jobs/status') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.jobCatalog.setStatus(
            ownerId, string(body, 'jobId'), string(body, 'status') as 'active',
          )); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/jobs/delete') {
          const body = await jsonBody(req)
          json(res, 200, { deleted: await ctx.jobCatalog.delete(ownerId, string(body, 'jobId')) }); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/jobs/preference') {
          const body = await jsonBody(req)
          const currentPreference = ctx.jobMatching.getPreference(ownerId)
          const restartRecommendations = lastDiscovery.enabled === true
          const preference = await ctx.jobMatching.savePreference(ownerId, {
            locations: strings(body, 'locations'), educationLevels: strings(body, 'educationLevels'),
            desiredSkills: strings(body, 'desiredSkills'),
            jobTypes: body['jobTypes'] === undefined ? currentPreference.jobTypes : strings(body, 'jobTypes'),
            excludedConditions: body['excludedConditions'] === undefined ? currentPreference.excludedConditions : strings(body, 'excludedConditions'),
            ...optionalNumber(body, 'minimumSalary'), ...optionalNumber(body, 'minimumExperienceYears'),
          })
          if (restartRecommendations) {
            await stopRecommendations()
            if (preference.desiredSkills[0]?.trim()) startRecommendations(ownerId)
          }
          json(res, 200, { preference, discovery: lastDiscovery }); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/jobs/boss/connect') {
          connectBoss(ownerId)
          json(res, 200, bossConnection); return
        }
        if (req.method === 'POST' && (url.pathname === '/career/api/jobs/recommendations' || url.pathname === '/career/api/jobs/discover')) {
          const body = await jsonBody(req)
          if (body['enabled'] === false) await stopRecommendations()
          else startRecommendations(ownerId)
          json(res, 200, lastDiscovery); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/jobs/analyze') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.jobMatching.analyze(
            ownerId, string(body, 'jobId'), string(body, 'baseResumeVersionId'),
          )); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/jobs/customize') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.jobMatching.createCustomizationTarget(
            ownerId, string(body, 'jobId'), string(body, 'baseResumeVersionId'),
          )); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/optimizer/tasks') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.resumeOptimizer.createTask(ownerId, {
            candidateProfileVersion: number(body, 'candidateProfileVersion'),
            baseResumeVersionId: string(body, 'baseResumeVersionId'),
            jobSnapshotId: string(body, 'jobSnapshotId'), idempotencyKey: string(body, 'idempotencyKey'),
          })); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/optimizer/generate') {
          const body = await jsonBody(req)
          const taskId = string(body, 'taskId')
          let run = optimizationRuns.get(taskId)
          if (!run) {
            run = generateOptimization(ctx, ownerId, taskId, optimizationController.signal).finally(() => optimizationRuns.delete(taskId))
            optimizationRuns.set(taskId, run)
          }
          await run
          json(res, 200, { ok: true }); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/optimizer/save') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.resumeOptimizer.saveDraft(ownerId, string(body, 'taskId'), number(body, 'expectedRevision'))); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/optimizer/patches/reset') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.resumeOptimizer.resetPatch(ownerId, string(body, 'patchId'), number(body, 'expectedRevision'))); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/optimizer/patches') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.resumeOptimizer.addPatch(
            ownerId, string(body, 'taskId'), number(body, 'expectedTaskRevision'), patchInput(body),
          )); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/optimizer/patches/transition') {
          const body = await jsonBody(req)
          const method = body['status'] === 'approved' ? 'approvePatch' : 'rejectPatch'
          json(res, 200, await ctx.resumeOptimizer[method](
            ownerId, string(body, 'patchId'), number(body, 'expectedRevision'),
          )); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/optimizer/patches/edit') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.resumeOptimizer.editPatch(
            ownerId, string(body, 'patchId'), number(body, 'expectedRevision'), patchInput(body),
          )); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/optimizer/apply') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.resumeOptimizer.applyTask(
            ownerId, string(body, 'taskId'), number(body, 'expectedRevision'),
          )); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/optimizer/undo') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.resumeOptimizer.undoTask(
            ownerId, string(body, 'taskId'), number(body, 'expectedRevision'),
          )); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/artifacts/generate') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.resumeRender.generate(ownerId, {
            jobSnapshotId: string(body, 'jobSnapshotId'),
            candidateProfileVersion: number(body, 'candidateProfileVersion'),
            baseResumeVersionId: string(body, 'baseResumeVersionId'),
            ...(typeof body['resumeVersionId'] === 'string' && body['resumeVersionId'].trim()
              ? { resumeVersionId: body['resumeVersionId'].trim() } : {}),
            format: string(body, 'format') as ArtifactFormat,
          })); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/workspaces/status') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.resumeRender.updateStatus(
            ownerId, string(body, 'workspaceId'), number(body, 'expectedRevision'),
            string(body, 'status') as JobWorkspaceStatus,
          )); return
        }
        const artifactDownload = req.method === 'GET'
          ? /^\/career\/api\/artifacts\/([0-9a-f-]+)\/download$/.exec(url.pathname) : null
        if (artifactDownload?.[1]) {
          const artifact = ctx.resumeRender.readArtifact(ownerId, artifactDownload[1])
          res.writeHead(200, {
            'content-type': artifact.mediaType,
            'content-length': String(artifact.content.byteLength),
            'content-disposition': contentDisposition(artifact.fileName),
            'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
          })
          res.end(Buffer.from(artifact.content)); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/jobs/snapshot') {
          const body = await jsonBody(req)
          json(res, 200, await ctx.jobCatalog.createSnapshot(ownerId, string(body, 'jobId'))); return
        }
        json(res, 404, { error: '接口不存在' })
      } catch (error) {
        if (res.headersSent) throw error
        json(res, 400, { error: error instanceof Error ? error.message : '请求失败' })
      }
    },
  }), 'career portal routes')
}

interface JobDiscoveryStatus {
  status: 'idle' | 'installing' | 'connecting' | 'searching' | 'waiting' | 'stopped' | 'succeeded' | 'failed'
  enabled?: boolean
  progress?: number
  stageStartedAt?: string
  message?: string
  nextSearchAt?: string
  searchedAt?: string
  discovered?: number
  imported?: number
  duplicates?: number
  analyzed?: number
  analysisFailed?: number
  sourceSummary?: string
  error?: string
}

async function discoverJobs(ctx: Context, ownerId: string, preference: JobPreference, signal: AbortSignal, progress: (percent: number, message: string) => void): Promise<JobDiscoveryStatus> {
  const targetRole = preference.desiredSkills[0]?.trim()
  if (!targetRole) return { status: 'failed', error: '请先填写目标职位，系统才能自动寻找岗位' }
  const searchedAt = new Date().toISOString()
  try {
    signal.throwIfAborted()
    const snapshotDir = join(resolveDshHome(), 'jobfindsme')
    await mkdir(snapshotDir, { recursive: true, mode: 0o700 })
    const snapshot = join(snapshotDir, `confirmed-${randomUUID()}.txt`)
    await writeFile(snapshot, jobfindsmeProfileText(ctx.candidateProfiles.confirmedFacts(ownerId)), { mode: 0o600, flag: 'wx' })
    try {
      await callJobfindsme(ctx, 'setup', {
      resume_path: snapshot,
      mode: 'forget-source',
      target_role: targetRole,
      locations: preference.locations,
      ...(preference.minimumSalary === undefined
        ? {} : { salary_min_k: Math.max(0, Math.floor(preference.minimumSalary / 1_000)) }),
      ...(preference.minimumExperienceYears === undefined
        ? {} : { experience_min_years: preference.minimumExperienceYears }),
      ...jobTypeFilters(preference.jobTypes ?? []),
      exclusions: preference.excludedConditions ?? [],
    }, signal)
    } finally { await rm(snapshot, { force: true }) }
    signal.throwIfAborted()
    progress(20, '正在根据档案和偏好寻找岗位…')
    const structured = await callJobfindsme(ctx, 'search_jobs', {
      limit: 20,
      include_seen: false,
      use_profile: true,
      refresh_mode: 'live',
      allow_cache_fallback: true,
      allow_browser_sources: true,
    }, signal)
    signal.throwIfAborted()
    const jobs = array(record(structured)['jobs']).map(record)
    progress(55, `已收到 ${jobs.length} 个岗位，正在读取详情…`)
    let processed = 0
    let imported = 0
    let duplicates = 0
    const discoveredJobIds = new Set<string>()
    for (const match of jobs) {
      signal.throwIfAborted()
      const summary = record(match['job'])
      const upstreamId = optionalStringValue(summary['job_id'])
      const detail = upstreamId !== undefined && ctx.tools.get('mcp__jobfindsme__get_jobs') !== undefined
        ? record(record(await callJobfindsme(ctx, 'get_jobs', { job_id: upstreamId }, signal))['job']) : {}
      const job = { ...summary, ...detail }
      const evidence = record(match['evidence'])
      const title = requiredString(job['title'], 'job title')
      const company = requiredString(job['company'], 'job company')
      const originalUrl = requiredString(job['apply_url'], 'job apply URL')
      const sourceName = requiredString(job['source_name'], 'job source')
      const locations = stringList(job['locations'])
      const salary = recordOrUndefined(job['salary'])
      const description = optionalStringValue(job['description']) ?? optionalStringValue(job['description_excerpt'])
      const matchedSkills = stringList(evidence['matched_profile_skills'])
      const missingSkills = stringList(evidence['missing_job_skills'])
      const missingRequiredSkills = stringList(evidence['missing_required_skills'])
      const reasons = stringList(evidence['reasons'])
      const warnings = stringList(evidence['warnings'])
      const minimumYears = numberValue(job['experience_min_years'])
      const recruitment = job['recruitment_track'] === 'campus' ? '校招' : job['recruitment_track'] === 'social' ? '社招' : undefined
      const employment = job['employment_type'] === 'internship' ? '实习' : undefined
      const metadata = [minimumYears === undefined ? undefined : `工作经验要求：${minimumYears}年`, recruitment, employment].filter((item): item is string => item !== undefined)
      const rawText = [description, ...metadata, ...reasons, ...warnings].filter(Boolean).join('\n').slice(0, 100_000) || `${title}\n${company}`
      const result = await ctx.jobCatalog.import({
        ownerId,
        title,
        company,
        ...(locations[0] === undefined ? {} : { city: locations.join('、') }),
        ...(salary === undefined || optionalStringValue(salary['raw_text']) === undefined
          ? {} : { salary: optionalStringValue(salary['raw_text']) }),
        responsibilities: description === undefined ? [] : [description.slice(0, 2000)],
        requirements: [...metadata, ...reasons, ...warnings].slice(0, 100),
        mustHaveSkills: [...new Set([...matchedSkills, ...missingSkills, ...missingRequiredSkills])].slice(0, 100),
        niceToHaveSkills: stringList(evidence['matched_terms']).slice(0, 100),
        rawText,
        source: { type: 'jobfindsme', originalUrl, sourceName, fetchedAt: searchedAt },
      })
      discoveredJobIds.add(result.job.id)
      if (result.duplicate) duplicates += 1
      else imported += 1
      processed += 1
      progress(55 + Math.round(25 * processed / Math.max(1, jobs.length)), `正在整理岗位 ${processed}/${jobs.length}…`)
    }
    const baseResumeVersionId = ctx.resumeParser.listVersions(ownerId)[0]?.id
    let analyzed = 0
    let analysisFailed = 0
    if (baseResumeVersionId !== undefined) {
      const reports = new Map(ctx.jobMatching.matchAll(ownerId).map(report => [report.jobId, report]))
      const jobIds = [...discoveredJobIds].filter((jobId) => {
        const report = reports.get(jobId)
        return report?.modelAnalyzed !== true || report.baseResumeVersionId !== baseResumeVersionId
      })
      progress(80, `正在分析 ${jobIds.length} 个岗位的匹配度…`)
      for (let index = 0; index < jobIds.length; index += 3) {
        signal.throwIfAborted()
        const results = await Promise.allSettled(jobIds.slice(index, index + 3).map(jobId =>
          ctx.jobMatching.analyze(ownerId, jobId, baseResumeVersionId, signal),
        ))
        analyzed += results.filter(result => result.status === 'fulfilled').length
        analysisFailed += results.filter(result => result.status === 'rejected').length
        progress(80 + Math.round(19 * Math.min(index + 3, jobIds.length) / Math.max(1, jobIds.length)), `正在分析岗位 ${Math.min(index + 3, jobIds.length)}/${jobIds.length}…`)
      }
    }
    const diagnostic = recordOrUndefined(record(structured)['diagnostic_summary'])
    const sourceSummary = diagnostic === undefined ? undefined : optionalStringValue(diagnostic['source_summary'])
    return {
      status: 'succeeded', searchedAt,
      discovered: numberValue(record(structured)['count']) ?? jobs.length,
      imported, duplicates, analyzed, analysisFailed,
      ...(sourceSummary === undefined ? {} : { sourceSummary }),
    }
  } catch (error) {
    return { status: 'failed', searchedAt, error: error instanceof Error ? error.message : String(error) }
  }
}

/** Serialize confirmed facts with the section headings required by JobFindsMe's parser. */
export function jobfindsmeProfileText(facts: readonly { type: string; label: string; value: string }[]): string {
  const sections: [string, string[]][] = [
    ['基本信息', ['identity', 'contact', 'summary']],
    ['教育经历', ['education']],
    ['工作经历', ['experience']],
    ['项目经历', ['project']],
    ['专业技能', ['skill', 'language']],
    ['证书', ['achievement', 'certification', 'other']],
  ]
  return sections.flatMap(([heading, types]) => {
    const entries = facts.filter(fact => types.includes(fact.type))
    return entries.length === 0 ? [] : [heading, ...entries.map(fact => `${fact.label}: ${fact.value.replace(/\s+/gu, ' ').trim()}`), '']
  }).join('\n')
}

function jobTypeFilters(jobTypes: readonly string[]): Record<string, string> {
  const social = jobTypes.includes('社招')
  const campus = jobTypes.includes('校招')
  const internship = jobTypes.includes('实习')
  return {
    ...(social === campus ? {} : { recruitment_track: social ? 'social' : 'campus' }),
    ...(internship && !social && !campus
      ? { employment_type: 'internship' }
      : !internship && (social || campus) ? { employment_type: 'full_time' } : {}),
  }
}

async function callJobfindsme(ctx: Context, tool: 'setup' | 'search_jobs' | 'get_jobs', args: JsonValue, signal: AbortSignal): Promise<JsonValue> {
  const result: ToolExecutionResult = await ctx.tools.execute({
    callId: CallId(`career-jobfindsme-${randomUUID()}`),
    name: `mcp__jobfindsme__${tool}`,
    arguments: args,
    signal,
  })
  if (result.isError) {
    const message = result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('').trim()
    throw new Error(message || `jobfindsme ${tool} 调用失败`)
  }
  const value = record(result.value)
  if (value['structuredContent'] === undefined) throw new Error(`jobfindsme ${tool} 没有返回结构化数据`)
  return value['structuredContent']
}

function record(value: JsonValue | undefined): Record<string, JsonValue> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('jobfindsme 返回了无效对象')
  return value
}
function recordOrUndefined(value: JsonValue | undefined): Record<string, JsonValue> | undefined {
  return value === undefined || value === null ? undefined : record(value)
}
function array(value: JsonValue | undefined): JsonValue[] {
  if (!Array.isArray(value)) throw new Error('jobfindsme 返回了无效岗位列表')
  return value
}
function optionalStringValue(value: JsonValue | undefined): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
function requiredString(value: JsonValue | undefined, field: string): string {
  const result = optionalStringValue(value)
  if (result === undefined) throw new Error(`jobfindsme ${field} 缺失`)
  return result
}
function stringList(value: JsonValue | undefined): string[] {
  return Array.isArray(value) ? value.flatMap(item => typeof item === 'string' && item.trim() ? [item.trim()] : []) : []
}
function numberValue(value: JsonValue | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function signedSession(username: string, accessCode: string): string {
  const identity = Buffer.from(username).toString('base64url')
  const signature = createHmac('sha256', accessCode).update(identity).digest('base64url')
  return identity + '.' + signature
}

function equalToken(actual: string, expected: string): boolean {
  const left = Buffer.from(actual), right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}
async function jsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Uint8Array[] = []
  let bytes = 0
  for await (const chunk of req) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += value.byteLength
    if (bytes > MAX_BODY) throw new Error('request body is too large')
    chunks.push(new Uint8Array(value))
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('request body must be an object')
  }
  return parsed as Record<string, unknown>
}
function string(value: Record<string, unknown>, key: string): string {
  const result = value[key]
  if (typeof result !== 'string' || !result.trim()) throw new Error('invalid ' + key)
  return result.trim()
}
function number(value: Record<string, unknown>, key: string): number {
  const result = value[key]
  if (!Number.isSafeInteger(result)) throw new Error('invalid ' + key)
  return result as number
}
function optionalStrings(value: Record<string, unknown>, keys: string[]): Record<string, string> {
  return Object.fromEntries(keys.flatMap((key) => {
    const item = value[key]
    return typeof item === 'string' && item.trim() ? [[key, item.trim()]] : []
  }))
}
function strings(value: Record<string, unknown>, key: string): string[] {
  const result = value[key]
  if (!Array.isArray(result) || result.some(item => typeof item !== 'string')) throw new Error('invalid ' + key)
  return result.map(item => String(item).trim()).filter(Boolean)
}
function optionalNumber(value: Record<string, unknown>, key: string): Record<string, number> {
  const result = value[key]
  if (result === undefined || result === null || result === '') return {}
  if (typeof result !== 'number' || !Number.isFinite(result)) throw new Error('invalid ' + key)
  return { [key]: result }
}
function patchInput(body: Record<string, unknown>): ResumePatchInput {
  const operation = body['operation']
  if (typeof operation !== 'object' || operation === null || Array.isArray(operation)) throw new Error('invalid operation')
  return {
    operation: operation as ResumePatchInput['operation'],
    candidateFactIds: strings(body, 'candidateFactIds'), jdRequirementRefs: strings(body, 'jdRequirementRefs'),
    rationale: string(body, 'rationale'), idempotencyKey: string(body, 'idempotencyKey'),
  }
}
function cookie(req: IncomingMessage, name: string): string | undefined {
  return req.headers.cookie?.split(';').map(item => item.trim())
    .find(item => item.startsWith(name + '='))?.slice(name.length + 1)
}
function html(res: ServerResponse, body: string): undefined {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
  return undefined
}
function json(res: ServerResponse, status: number, body: unknown): undefined {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
  return undefined
}
function contentDisposition(fileName: string): string {
  const fallback = fileName.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+/, '') || 'career-resume'
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}
/** Read the selected provider settings without returning credential values. */
function providerSettings(
  ctx: Context,
  directory?: ReturnType<Context['llm']['listConfigurableProviders']>[number],
): Record<string, unknown> | undefined {
  if (directory === undefined) return undefined
  let value: unknown = ctx.settings.describe().find(item => item.ns === directory.settingsNs)?.value
  for (const segment of directory.settingsPath) {
    value = typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)[segment] : undefined
  }
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
}

function credentialForProvider(
  ctx: Context,
  provider: string,
  directory?: ReturnType<Context['llm']['listConfigurableProviders']>[number],
): ReturnType<typeof credentialRef> {
  if (directory !== undefined) {
    const descriptor = ctx.settings.describe().find(item => item.ns === directory.settingsNs)
    let profile: unknown = descriptor?.value
    for (const segment of directory.settingsPath) {
      profile = typeof profile === 'object' && profile !== null
        ? (profile as Record<string, unknown>)[segment] : undefined
    }
    const existing = typeof profile === 'object' && profile !== null
      ? (profile as Record<string, unknown>)['apiKeyEnv'] : undefined
    if (typeof existing === 'string') return credentialRef(existing)
  }
  if (provider === 'deepseek-official') return credentialRef('DEEPSEEK_API_KEY')
  return credentialRef(`CAREER_${provider.toUpperCase().replace(/[^A-Z0-9_]/g, '_')}_API_KEY`)
}
function optionalString(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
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
export interface Config { username?: string; accessCode: string }
export const Config: z<Config> = z.object({
  username: z.string().default('career'),
  accessCode: z.string().required(),
})
const MAX_BODY = 14 * 1024 * 1024

export function apply(ctx: Context, config: Config): void {
  const username = config.username?.trim() || 'career'
  if (config.accessCode.length < 8) throw new Error('career portal accessCode must contain at least 8 characters')
  const sessionToken = signedSession(username, config.accessCode)
  const page = readFile(new URL('../assets/index.html', import.meta.url), 'utf8')
  let lastDiscovery: JobDiscoveryStatus = { status: 'idle' }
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
            customizationTargets: ctx.jobMatching.listCustomizationTargets(ownerId),
            optimizationTasks: ctx.resumeOptimizer.listTasks(ownerId),
            optimizationPatches: ctx.resumeOptimizer.listTasks(ownerId)
              .flatMap(task => ctx.resumeOptimizer.listPatches(ownerId, task.id)),
            optimizedResumeVersions: ctx.resumeOptimizer.listVersions(ownerId),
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
          if (directory === undefined) { json(res, 400, { error: '该 Provider 未在 Harness 中注册' }); return }
          const credential = credentialForProvider(ctx, provider, directory)
          if (apiKey) await ctx.credentials.set(credential, apiKey)
          if (directory.settingsNs === 'llm-deepseek') {
            await ctx.settings.mutate(settingsNamespace(directory.settingsNs), [
              { op: 'set', path: ['apiKeyEnv'], value: credential },
              baseURL === undefined
                ? { op: 'unset', path: ['baseURL'] }
                : { op: 'set', path: ['baseURL'], value: baseURL },
            ])
          } else {
            await ctx.settings.mutate(settingsNamespace(directory.settingsNs), [
              { op: 'set', path: [...directory.settingsPath, 'apiKeyEnv'], value: credential },
              { op: 'set', path: [...directory.settingsPath, 'displayName'], value: directory.displayName },
              ...(baseURL === undefined ? [] : [{
                op: 'set' as const, path: [...directory.settingsPath, 'baseURL'], value: baseURL,
              }]),
            ])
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
          const preference = await ctx.jobMatching.savePreference(ownerId, {
            locations: strings(body, 'locations'), educationLevels: strings(body, 'educationLevels'),
            desiredSkills: strings(body, 'desiredSkills'),
            jobTypes: strings(body, 'jobTypes'), excludedConditions: strings(body, 'excludedConditions'),
            ...optionalNumber(body, 'minimumSalary'), ...optionalNumber(body, 'minimumExperienceYears'),
          })
          lastDiscovery = await discoverJobs(ctx, ownerId, preference)
          json(res, 200, { preference, discovery: lastDiscovery }); return
        }
        if (req.method === 'POST' && url.pathname === '/career/api/jobs/discover') {
          lastDiscovery = await discoverJobs(ctx, ownerId, ctx.jobMatching.getPreference(ownerId))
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
  status: 'idle' | 'succeeded' | 'failed'
  searchedAt?: string
  discovered?: number
  imported?: number
  duplicates?: number
  analyzed?: number
  analysisFailed?: number
  sourceSummary?: string
  error?: string
}

async function discoverJobs(ctx: Context, ownerId: string, preference: JobPreference): Promise<JobDiscoveryStatus> {
  const targetRole = preference.desiredSkills[0]?.trim()
  if (!targetRole) return { status: 'failed', error: '请先填写目标职位，系统才能自动寻找岗位' }
  const searchedAt = new Date().toISOString()
  try {
    await callJobfindsme(ctx, 'setup', {
      target_role: targetRole,
      locations: preference.locations,
      ...(preference.minimumSalary === undefined
        ? {} : { salary_min_k: Math.max(0, Math.floor(preference.minimumSalary / 1_000)) }),
      ...(preference.minimumExperienceYears === undefined
        ? {} : { experience_min_years: preference.minimumExperienceYears }),
      ...jobTypeFilters(preference.jobTypes ?? []),
      exclusions: preference.excludedConditions ?? [],
    })
    const structured = await callJobfindsme(ctx, 'search_jobs', {
      limit: 20,
      include_seen: true,
      use_profile: false,
      refresh_mode: 'live',
      allow_cache_fallback: true,
      allow_browser_sources: true,
    })
    const jobs = array(record(structured)['jobs']).map(record)
    let imported = 0
    let duplicates = 0
    const discoveredJobIds = new Set<string>()
    for (const match of jobs) {
      const job = record(match['job'])
      const evidence = record(match['evidence'])
      const title = requiredString(job['title'], 'job title')
      const company = requiredString(job['company'], 'job company')
      const originalUrl = requiredString(job['apply_url'], 'job apply URL')
      const sourceName = requiredString(job['source_name'], 'job source')
      const locations = stringList(job['locations'])
      const salary = recordOrUndefined(job['salary'])
      const description = optionalStringValue(job['description_excerpt'])
      const matchedSkills = stringList(evidence['matched_profile_skills'])
      const missingSkills = stringList(evidence['missing_job_skills'])
      const missingRequiredSkills = stringList(evidence['missing_required_skills'])
      const reasons = stringList(evidence['reasons'])
      const warnings = stringList(evidence['warnings'])
      const rawText = [description, ...reasons, ...warnings].filter(Boolean).join('\n') || `${title}\n${company}`
      const result = await ctx.jobCatalog.import({
        ownerId,
        title,
        company,
        ...(locations[0] === undefined ? {} : { city: locations.join('、') }),
        ...(salary === undefined || optionalStringValue(salary['raw_text']) === undefined
          ? {} : { salary: optionalStringValue(salary['raw_text']) }),
        responsibilities: description === undefined ? [] : [description],
        requirements: [...reasons, ...warnings].slice(0, 100),
        mustHaveSkills: [...new Set([...matchedSkills, ...missingSkills, ...missingRequiredSkills])].slice(0, 100),
        niceToHaveSkills: stringList(evidence['matched_terms']).slice(0, 100),
        rawText,
        source: { type: 'jobfindsme', originalUrl, sourceName, fetchedAt: searchedAt },
      })
      discoveredJobIds.add(result.job.id)
      if (result.duplicate) duplicates += 1
      else imported += 1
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
      for (let index = 0; index < jobIds.length; index += 3) {
        const results = await Promise.allSettled(jobIds.slice(index, index + 3).map(jobId =>
          ctx.jobMatching.analyze(ownerId, jobId, baseResumeVersionId),
        ))
        analyzed += results.filter(result => result.status === 'fulfilled').length
        analysisFailed += results.filter(result => result.status === 'rejected').length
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

async function callJobfindsme(ctx: Context, tool: 'setup' | 'search_jobs', args: JsonValue): Promise<JsonValue> {
  const result: ToolExecutionResult = await ctx.tools.execute({
    callId: CallId(`career-jobfindsme-${randomUUID()}`),
    name: `mcp__jobfindsme__${tool}`,
    arguments: args,
    signal: new AbortController().signal,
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

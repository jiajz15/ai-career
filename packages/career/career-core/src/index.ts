import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { BlockAssembler, createUserMessage, deepFreeze } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { installSettingsSection, settingsNamespace } from '@deepseek-ai/dsh-settings'
export type * from './models.ts'
export const name = 'career-core'
export const inject = ['llm']
export interface Config { provider: string; model: string; timeoutMs?: number }
export const Config: z<Config> = z.object({
  provider: z.string().required(),
  model: z.string().required(),
  timeoutMs: z.number().min(1).default(15_000),
})
export interface CareerConnectionResult {
  ok: boolean
  provider: string
  model: string
  latencyMs: number
  response?: string
  error?: string
}
export interface CareerModelSelection { provider: string; model: string }
export const CAREER_SETTINGS_NAMESPACE = settingsNamespace('career')
declare module '@deepseek-ai/cordis' { interface Context { career: CareerService } }
export class CareerService extends Service {
  private source: () => Config
  constructor(ctx: Context, public readonly config: Config) {
    super(ctx, 'career')
    this.source = () => config
    installSettingsSection(ctx, CAREER_SETTINGS_NAMESPACE, Config, config, {
      setSource: current => { this.source = current },
      onChange: () => {},
    })
  }
  currentModel(): CareerModelSelection {
    const { provider, model } = this.source()
    return { provider, model }
  }
  async selectModel(selection: CareerModelSelection): Promise<void> {
    const provider = selection.provider.trim(), model = selection.model.trim()
    if (!provider || !model) throw new Error('provider and model are required')
    const settings = this.ctx.get('settings')
    if (settings === undefined) throw new Error('settings service is unavailable')
    await settings.update(CAREER_SETTINGS_NAMESPACE, { provider, model })
  }
  async testConnection(signal?: AbortSignal): Promise<CareerConnectionResult> {
    const selection = this.currentModel()
    const started = Date.now(), controller = new AbortController()
    const timer = setTimeout(
      () => controller.abort(new Error('career LLM connection test timed out')),
      this.config.timeoutMs ?? 15_000,
    )
    const abort = () => controller.abort(signal?.reason)
    signal?.addEventListener('abort', abort, { once: true })
    try {
      const request: GenerateOptions = deepFreeze({
        provider: selection.provider,
        model: selection.model,
        system: 'Reply with exactly: CAREER_OK',
        messages: [createUserMessage({
          content: [{ type: 'text', text: 'Connection check.' }],
          source: { kind: 'plugin', plugin: name },
        })],
        maxTokens: 256,
        signal: controller.signal,
      })
      const assembler = new BlockAssembler()
      for await (const chunk of this.ctx.llm.stream(request)) assembler.push(chunk)
      const finish = assembler.finish
      if (finish.kind === 'error') throw new Error(`LLM provider error: ${finish.failure.message}`)
      const blocks = assembler.blocks()
      const response = blocks.flatMap(block => block.type === 'text' ? [block.text] : []).join('').trim()
        || blocks.flatMap(block => block.type === 'reasoning' ? [block.text] : []).join('').trim()
      if (!response) {
        throw new Error(finish.kind === 'max-tokens'
          ? 'LLM reached the output limit without returning usable content'
          : 'LLM returned an empty response')
      }
      return {
        ok: true,
        provider: selection.provider,
        model: selection.model,
        latencyMs: Date.now() - started,
        response,
      }
    } catch (error) {
      return {
        ok: false,
        provider: selection.provider,
        model: selection.model,
        latencyMs: Date.now() - started,
        error: error instanceof Error ? error.message : String(error),
      }
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
  }
}
export function apply(ctx: Context, config: Config): void { ctx.plugin(CareerService, config) }

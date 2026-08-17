/**
 * Transparent vision support for dsh model routes.
 *
 * The plugin does not register providers or models. It advertises image
 * admission on the existing route and intercepts the single LLM stream entry:
 * native multimodal models receive the original request, while text-only
 * models receive image blocks converted to descriptions in the background.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { assertUsableApiKey, contentHasImage } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { installSettingsSection, settingsNamespace } from '@deepseek-ai/dsh-settings'
import { VisionBridge } from './bridge.ts'
import { Config, SETTINGS_NS, VISION_TOOL_NAME } from './config.ts'
import { mountVisionUi } from './routes.ts'
import { applyVisionTool } from './tool.ts'
import { applyFileVisionTool } from './file-tool.ts'
import { describeImageViaEndpoint, isLoopbackEndpoint } from './vision-llm.ts'

export const name = 'dsh-vision'
export const inject = ['llm']

export { Config, SETTINGS_NS, VISION_TOOL_NAME } from './config.ts'

/** Whether the owning adapter explicitly declares native image input. */
export function supportsNativeImage(info: Pick<LlmResolvedModelInfo, 'inputModalities'>): boolean {
  return info.inputModalities?.includes('image') === true
}

/** Advertise image admission without changing route identity or other metadata. */
export function augmentModelInfo(info: LlmResolvedModelInfo): LlmResolvedModelInfo {
  if (supportsNativeImage(info)) return info
  const modalities = info.inputModalities === undefined
    ? ['text', 'image']
    : [...new Set([...info.inputModalities, 'image'])]
  return { ...info, inputModalities: modalities }
}

/** Minimal bridge surface used by the stream decorator and its tests. */
export interface VisionRequestBridge {
  convert(options: GenerateOptions): Promise<GenerateOptions>
}

/**
 * Decorate the LLM service for this plugin fiber.
 *
 * dsh currently has no request-transform middleware before adapter dispatch,
 * so this lifecycle-safe decoration is the narrowest extension point. It
 * leaves the adapter registry untouched and runs the official stream
 * waterfall exactly once. Both dispatch entries are covered: the agent loop
 * streams through `prepareCall().stream()` (its primary path) while direct
 * callers use `stream()`. Cleanup restores the prior method shape.
 */
export function installVisionMiddleware(ctx: Context, bridge: VisionRequestBridge): void {
  const llm = ctx.llm
  const hadOwnResolve = Object.prototype.hasOwnProperty.call(llm, 'resolveModelInfo')
  const hadOwnPrepare = Object.prototype.hasOwnProperty.call(llm, 'prepareCall')
  const hadOwnStream = Object.prototype.hasOwnProperty.call(llm, 'stream')
  const originalResolve = llm.resolveModelInfo
  const originalPrepare = llm.prepareCall
  const originalStream = llm.stream

  const resolveModelInfo: typeof llm.resolveModelInfo = async (provider, model, signal) => {
    const info = await originalResolve.call(llm, provider, model, signal)
    return augmentModelInfo(info)
  }

  /**
   * Forward one image-bearing request through `dispatch` — unchanged when the
   * resolved route natively carries images, converted to text otherwise.
   * @param options - the fully assembled request.
   * @param dispatch - the concrete stream entry the converted request goes to.
   * @returns the dispatched chunk stream.
   */
  async function* convertOrPass(
    options: GenerateOptions,
    dispatch: (next: GenerateOptions) => AsyncIterable<StreamChunk>,
  ): AsyncGenerator<StreamChunk> {
    // Use the original resolver: the public decorator intentionally makes
    // every existing route image-admissible to the host.
    const nativeInfo = await originalResolve.call(llm, options.provider, options.model, options.signal)
    if (supportsNativeImage(nativeInfo)) {
      yield * dispatch(options)
      return
    }
    yield * dispatch(await bridge.convert(options))
  }

  const stream: typeof llm.stream = (options: GenerateOptions): AsyncIterable<StreamChunk> => {
    const hasImage = options.messages.some(message => contentHasImage(message.content))
    if (!hasImage) return originalStream.call(llm, options)
    return convertOrPass(options, next => originalStream.call(llm, next))
  }

  const prepare: typeof llm.prepareCall = async (config, signal) => {
    const prepared = await originalPrepare.call(llm, config, signal)
    const dispatchPrepared = prepared.stream
    return {
      ...prepared,
      stream: (options: GenerateOptions): AsyncIterable<StreamChunk> => {
        const hasImage = options.messages.some(message => contentHasImage(message.content))
        if (!hasImage) return dispatchPrepared(options)
        return convertOrPass(options, next => dispatchPrepared(next))
      },
    }
  }

  llm.resolveModelInfo = resolveModelInfo
  llm.prepareCall = prepare
  llm.stream = stream
  ctx.effect(() => () => {
    // Do not clobber a decorator mounted after ours.
    if (llm.resolveModelInfo === resolveModelInfo) {
      if (hadOwnResolve) llm.resolveModelInfo = originalResolve
      else delete (llm as Partial<typeof llm>).resolveModelInfo
    }
    if (llm.prepareCall === prepare) {
      if (hadOwnPrepare) llm.prepareCall = originalPrepare
      else delete (llm as Partial<typeof llm>).prepareCall
    }
    if (llm.stream === stream) {
      if (hadOwnStream) llm.stream = originalStream
      else delete (llm as Partial<typeof llm>).stream
    }
  }, 'dsh-vision: transparent LLM middleware')
}

/** Mount transparent conversion, optional tool, and settings routes. */
export function apply(ctx: Context, config: Config): void {
  const namespace = settingsNamespace(SETTINGS_NS)
  // Read the resolved namespace value straight from the settings seam on
  // every call; the composition entry is only the fallback when the seam is
  // absent. The seam's own resolved value is the single source of truth — it
  // updates live as the Settings page writes, and it does not depend on the
  // installSettingsSection source-thunk wiring, which proved unreliable on
  // some dsh builds.
  const current = (): Config => {
    const settings = ctx.get('settings')
    if (settings === undefined) return config
    const value = settings.get(namespace)
    return (value as Config | undefined) ?? config
  }
  installSettingsSection(ctx, namespace, Config, config, {
    setSource: () => {},
    onChange: () => {},
  })

  const resolveVisionKey = async (cfg: Config): Promise<string> => {
    const ref = credentialRef(cfg.visionApiKeyEnv)
    const credentials = ctx.get('credentials')
    if (credentials !== undefined) {
      const hit = await credentials.resolve(ref)
      if (hit !== undefined) return assertUsableApiKey(hit.value, 'dsh-vision', ref)
    }
    const ambient = launchEnvironmentOf(ctx).get(cfg.visionApiKeyEnv)
    if (ambient !== undefined && ambient.value.length > 0) {
      return assertUsableApiKey(ambient.value, 'dsh-vision', ref)
    }
    // Loopback endpoints (local Ollama and friends) normally need no key and
    // ignore the header anyway; anything remote without a key is a mistake.
    if (isLoopbackEndpoint(cfg.visionBaseUrl)) return ''
    throw new Error(
      `dsh-vision: no vision API key; store ${cfg.visionApiKeyEnv} on the Vision settings page`
      + ' or export it in the launching environment',
    )
  }

  const describe = async (ref: ImageAttachmentRef, signal: AbortSignal | undefined, question?: string): Promise<string> => {
    const cfg = current()
    const baseUrl = cfg.visionBaseUrl.trim()
    const model = cfg.visionModel.trim()
    if (baseUrl.length === 0 || model.length === 0) {
      throw new Error('dsh-vision: set the vision base URL and model in Settings → Vision')
    }
    if (cfg.visionMaxTokens > cfg.visionContextWindow) {
      throw new Error('dsh-vision: output tokens cannot exceed the vision context window')
    }
    const stored = await ctx.get('attachments')?.readImage(ref, signal)
    if (stored === undefined) {
      throw new Error('dsh-vision: no attachment service is mounted in this composition')
    }
    return describeImageViaEndpoint({
      baseUrl,
      model,
      apiKey: await resolveVisionKey(cfg),
      system: cfg.visionSystemPrompt,
      ...question === undefined ? {} : { question },
      maxTokens: cfg.visionMaxTokens,
      timeoutMs: cfg.visionTimeoutMs,
      mediaType: stored.ref.mediaType,
      data: stored.data,
    }, signal)
  }

  const bridge = new VisionBridge({
    readConfig: current,
    describe,
    warn: (message, error) => {
      ctx.logger.warn(message)
      if (error !== undefined) ctx.logger.warn(error)
    },
  })
  installVisionMiddleware(ctx, bridge)

  ctx.inject(['tools'], toolsCtx => {
    applyVisionTool(toolsCtx, { readConfig: current, describe })
    applyFileVisionTool(toolsCtx, { readConfig: current, describe })
  })
  ctx.inject(['webServer'], webCtx => {
    const prefix = '/' + current().routePrefix.replace(/^\/+|\/+$/g, '')
    mountVisionUi(webCtx, { readConfig: current }, prefix)
  })
}

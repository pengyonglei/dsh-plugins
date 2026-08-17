/**
 * The vision bridge: turns one assembled model request into its text-only
 * form by replacing every image block with model-facing prose.
 *
 * Every image is converted automatically into an inline description produced
 * by the plugin's own OpenAI-compatible endpoint. Descriptions are cached per
 * attachment id + endpoint + model so per-step history derivation does not
 * repeatedly spend vision tokens. Endpoint failures are surfaced to the model
 * request: without a working vision endpoint a text-only route cannot safely
 * consume the image.
 *
 * @module dsh-vision/bridge
 */

import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { VISION_TOOL_NAME, visionModelLabel } from './config.ts'
import type { Config } from './config.ts'
import { convertRequest, visionDescription } from './convert.ts'

/** Service access this bridge needs; supplied by the plugin fiber. */
export interface VisionBridgeDeps {
  /** Current validated config (settings section or composition entry). */
  readConfig: () => Config
  /** Describe one image through the configured vision endpoint (plugin-owned). */
  describe: (ref: ImageAttachmentRef, signal: AbortSignal | undefined) => Promise<string>
  /** Contained failure diagnostics (an image-description failure never kills a turn). */
  warn: (message: string, error?: unknown) => void
}

/** Maximum cached descriptions; FIFO eviction keeps memory bounded. */
const CACHE_CAPACITY = 256

/**
 * Owns automatic conversion and the per-process description cache.
 * One instance lives per plugin fiber, so cache entries unwind with the
 * plugin.
 */
export class VisionBridge {
  private readonly cache = new Map<string, string>()

  constructor(private readonly deps: VisionBridgeDeps) {}

  /**
   * Convert one request automatically. Returns the same object when no image
   * is present (fast path); otherwise a converted copy — never a mutation.
   * @param options - the fully assembled, possibly frozen request.
   * @returns the request to hand to the text-only adapter.
   */
  async convert(options: GenerateOptions): Promise<GenerateOptions> {
    return convertRequest(options, (ref, signal) => this.autoReplacement(ref, signal))
  }

  /** Automatic replacement for one image block, with caching. */
  private async autoReplacement(
    ref: ImageAttachmentRef,
    signal: AbortSignal | undefined,
  ): Promise<string> {
    if (signal?.aborted) throw signal.reason ?? new Error('vision request aborted')
    const config = this.deps.readConfig()
    const modelLabel = visionModelLabel(config)
    // The endpoint identity is part of the key: reconfiguring base URL or
    // model invalidates every cached description automatically.
    const cacheKey = `${config.visionBaseUrl}|${modelLabel}|${String(ref.attachmentId)}`
    const cached = this.cache.get(cacheKey)
    if (cached !== undefined) {
      return visionDescription(ref, modelLabel, cached, VISION_TOOL_NAME)
    }
    try {
      const description = await this.deps.describe(ref, signal)
      this.remember(cacheKey, description)
      return visionDescription(ref, modelLabel, description, VISION_TOOL_NAME)
    } catch (error: unknown) {
      this.deps.warn('dsh-vision: automatic image description failed', error)
      throw error
    }
  }

  /** Cache one description with bounded FIFO eviction. */
  private remember(key: string, value: string): void {
    if (this.cache.size >= CACHE_CAPACITY) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) this.cache.delete(oldest)
    }
    this.cache.set(key, value)
  }
}

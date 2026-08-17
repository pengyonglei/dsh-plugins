/**
 * dsh-vision configuration. The vision engine is a plugin-owned,
 * OpenAI-compatible endpoint. It is used automatically only when the routed
 * dsh model does not itself declare image input.
 *
 * @module dsh-vision/config
 */

import z from '@deepseek-ai/schemastery'
import { DEFAULT_VISION_SYSTEM_PROMPT } from './vision-llm.ts'

/** dsh-vision plugin configuration. */
export interface Config {
  /** Host route prefix for the Vision settings JSON API. */
  routePrefix: string
  /** Vision endpoint base URL; `/chat/completions` is appended. */
  visionBaseUrl: string
  /** Vision model id accepted by the endpoint. */
  visionModel: string
  /** Credential reference for the write-only vision API key. */
  visionApiKeyEnv: string
  /** Declared context capacity of the configured vision model, in tokens. */
  visionContextWindow: number
  /** Whole-request timeout in milliseconds for one vision call. */
  visionTimeoutMs: number
  /** Maximum number of output tokens requested from the vision model. */
  visionMaxTokens: number
  /** System prompt handed to the vision model. */
  visionSystemPrompt: string
}

/** Schemastery configuration for the dsh-vision plugin. */
export const Config: z<Config> = z.object({
  routePrefix: z.string().default('/dsh-vision'),
  visionBaseUrl: z.string().default(''),
  visionModel: z.string().default(''),
  visionApiKeyEnv: z.string().role('credential-ref').default('VISION_API_KEY'),
  visionContextWindow: z.number().step(1).min(1).default(128_000),
  visionTimeoutMs: z.number().step(1).min(1).default(120_000),
  visionMaxTokens: z.number().step(1).min(1).default(1024),
  visionSystemPrompt: z.string().default(DEFAULT_VISION_SYSTEM_PROMPT),
})

/** Model-facing name of the optional follow-up vision tool. */
export const VISION_TOOL_NAME = 'vision'

/** The effective vision model id, used in provenance and cache keys. */
export function visionModelLabel(config: Config): string {
  return config.visionModel
}

/** Settings namespace shared by the Host and browser halves. */
export const SETTINGS_NS = 'dsh-vision'

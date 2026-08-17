/**
 * Same-origin JSON routes for the vision settings UI, mounted on the
 * webserver that serves the GUI (balance-view precedent):
 *
 * - `GET  {prefix}/config` — the editable vision-settings view plus its
 *   write facts (writable, revision), read through the settings seam.
 * - `POST {prefix}/config` — persist one set of field writes through the
 *   settings seam with optimistic-revision conflict handling. The namespace
 *   is deliberately NOT exposed through the standard settings RPCs (no
 *   configurable-provider directory entry), so this route is the one write
 *   path for the Vision page.
 * - `POST {prefix}/test`  — describe a tiny 1x1 PNG through the drafted
 *   `{baseUrl, model, apiKey}` endpoint selection using the same path real
 *   vision calls use; the draft is never written anywhere.
 * - `GET/POST {prefix}/key` — state of the vision key through the
 *   credentials seam, and its one-directional write.
 *
 * @module dsh-vision/routes
 */

import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { SettingsConflictError, settingsNamespace } from '@deepseek-ai/dsh-settings'
import { describeImageViaEndpoint, isLoopbackEndpoint } from './vision-llm.ts'
import { SETTINGS_NS } from './config.ts'
import type { Config as VisionConfig } from './config.ts'

/** Live config access the routes need. */
export interface VisionUiDeps {
  readConfig: () => VisionConfig
}

/** The editable vision-settings fields the Settings → Vision page renders. */
export interface VisionConfigView {
  visionBaseUrl: string
  visionModel: string
  visionContextWindow: number
  visionTimeoutMs: number
  visionMaxTokens: number
}

/** The config view plus the write facts a form needs. */
export interface VisionConfigResult {
  value: VisionConfigView
  writable: boolean
  revision?: number
}

/** One config write outcome. */
export type VisionConfigWrite =
  | { ok: true }
  | { ok: false; code: 'conflict' | 'rejected'; message: string }

/** Project the editable subset out of the effective config. */
export function visionConfigView(config: VisionConfig): VisionConfigView {
  return {
    visionBaseUrl: config.visionBaseUrl,
    visionModel: config.visionModel,
    visionContextWindow: config.visionContextWindow,
    visionTimeoutMs: config.visionTimeoutMs,
    visionMaxTokens: config.visionMaxTokens,
  }
}

/**
 * Read the config view the Settings → Vision page edits, plus its write
 * facts. The value comes from the live config thunk (settings-scope resolved
 * value, or the composition entry); the revision and writability come from
 * the settings seam when it is mounted.
 * @param ctx - context carrying the optional settings service.
 * @param readConfig - the plugin's live config thunk.
 * @returns the view and write facts.
 */
export async function readVisionConfig(
  ctx: Context,
  readConfig: () => VisionConfig,
): Promise<VisionConfigResult> {
  const settings = ctx.get('settings')
  if (settings === undefined) {
    return { value: visionConfigView(readConfig()), writable: false }
  }
  const ns = settingsNamespace(SETTINGS_NS)
  const descriptor = settings.describe({ redactSecrets: true })
    .find(candidate => candidate.ns === ns)
  if (descriptor === undefined) {
    return { value: visionConfigView(readConfig()), writable: false }
  }
  // The descriptor's resolved value is the authoritative section (schema
  // defaults + composition base + user layer); the readConfig thunk is only
  // the fallback for compositions without a settings seam.
  return {
    value: visionConfigView(descriptor.value as VisionConfig),
    writable: settings.writable,
    revision: descriptor.revision,
  }
}

/**
 * Persist one set of field writes as path ops through the settings seam.
 * A stale revision surfaces as `conflict`; schema or storage refusals as
 * `rejected` — the seam validates the resolved candidate against the plugin
 * schema before anything is persisted.
 * @param ctx - context carrying the optional settings service.
 * @param fields - the fields to write, keyed by their section path names.
 * @param expectedRevision - the revision the reader last saw.
 * @returns the write outcome.
 */
export async function writeVisionConfig(
  ctx: Context,
  current: VisionConfig,
  fields: Record<string, unknown>,
  expectedRevision?: number,
): Promise<VisionConfigWrite> {
  const settings = ctx.get('settings')
  if (settings === undefined) {
    return { ok: false, code: 'rejected', message: 'no settings service is mounted in this composition' }
  }
  const editable = new Set<keyof VisionConfigView>([
    'visionBaseUrl',
    'visionModel',
    'visionContextWindow',
    'visionTimeoutMs',
    'visionMaxTokens',
  ])
  for (const field of Object.keys(fields)) {
    if (!editable.has(field as keyof VisionConfigView)) {
      return { ok: false, code: 'rejected', message: `field "${field}" is not editable here` }
    }
  }
  const candidate = { ...visionConfigView(current), ...fields }
  for (const field of ['visionContextWindow', 'visionTimeoutMs', 'visionMaxTokens'] as const) {
    const value = candidate[field]
    if (!Number.isSafeInteger(value) || value <= 0) {
      return { ok: false, code: 'rejected', message: `${field} must be a positive integer` }
    }
  }
  if (candidate.visionMaxTokens > candidate.visionContextWindow) {
    return { ok: false, code: 'rejected', message: 'visionMaxTokens cannot exceed visionContextWindow' }
  }
  const ns = settingsNamespace(SETTINGS_NS)
  const ops = Object.entries(fields).map(([field, value]) => ({
    op: 'set' as const,
    path: [field],
    value,
  }))
  try {
    await settings.mutate(ns, ops, expectedRevision)
    return { ok: true }
  } catch (error) {
    if (error instanceof SettingsConflictError) {
      return { ok: false, code: 'conflict', message: error.message }
    }
    return { ok: false, code: 'rejected', message: error instanceof Error ? error.message : String(error) }
  }
}

/** 1x1 transparent PNG for the connection test. */
const TEST_PNG = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
))

/** Send one JSON response body with a status code. */
function sendJson(res: Parameters<WebRoute['handler']>[1], status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

/**
 * Run one endpoint connection test: describe the 1x1 PNG straight through
 * the drafted endpoint with the same request shape real vision calls use.
 * The draft is never persisted anywhere; when it carries no typed key, the
 * stored credential for the configured reference is used instead.
 * @param ctx - context carrying the optional credentials service.
 * @param config - live plugin config (timeout, output cap, system prompt).
 * @param draft - the {baseUrl, model, apiKey} selection under test.
 * @returns the sample description.
 */
export async function testVisionEndpoint(
  ctx: Context,
  config: VisionConfig,
  draft: {
    baseUrl: string
    model: string
    apiKey: string
    contextWindow?: number
    maxTokens?: number
    timeoutMs?: number
  },
): Promise<string> {
  const baseUrl = draft.baseUrl.trim()
  const model = draft.model.trim()
  let apiKey = draft.apiKey.trim()
  if (baseUrl.length === 0 || model.length === 0) {
    throw new Error('base URL and model are required')
  }
  if (apiKey.length === 0) {
    const credentials = ctx.get('credentials')
    if (credentials !== undefined) {
      const stored = await credentials.resolve(credentialRef(config.visionApiKeyEnv)).catch(() => undefined)
      apiKey = stored?.value ?? ''
    }
  }
  if (apiKey.length === 0 && !isLoopbackEndpoint(baseUrl)) {
    throw new Error('API key is required for an endpoint test')
  }
  const contextWindow = draft.contextWindow ?? config.visionContextWindow
  const maxTokens = draft.maxTokens ?? config.visionMaxTokens
  const timeoutMs = draft.timeoutMs ?? config.visionTimeoutMs
  if (![contextWindow, maxTokens, timeoutMs].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new Error('context window, output tokens, and timeout must be positive integers')
  }
  if (maxTokens > contextWindow) throw new Error('output tokens cannot exceed context window')
  return describeImageViaEndpoint({
    baseUrl,
    model,
    apiKey,
    system: config.visionSystemPrompt,
    question: 'This is a connection test. Answer with exactly: OK',
    maxTokens: Math.min(maxTokens, 64),
    timeoutMs,
    mediaType: 'image/png',
    data: TEST_PNG,
  })
}

/** Credential state of the vision key, as the key route serves it. */
export interface VisionKeyState {
  configured: boolean
  writable: boolean
}

/**
 * Read the vision key's state from the credentials seam. Absent seam or
 * unknown reference reports unconfigured; `writable` says whether a write can
 * affect the reference (the environment layer shadows it otherwise).
 * @param ctx - context carrying the optional credentials service.
 * @param config - live plugin config (names the credential reference).
 * @returns the key state.
 */
export async function readVisionKeyState(ctx: Context, config: VisionConfig): Promise<VisionKeyState> {
  const credentials = ctx.get('credentials')
  if (credentials === undefined) return { configured: false, writable: false }
  try {
    const info = await credentials.describe(credentialRef(config.visionApiKeyEnv))
    return { configured: info.configured, writable: info.writable }
  } catch {
    return { configured: false, writable: false }
  }
}

/**
 * Store the vision key through the credentials seam. The literal never
 * touches the settings section or any response.
 * @param ctx - context carrying the optional credentials service.
 * @param config - live plugin config (names the credential reference).
 * @param value - the typed key.
 * @returns the write outcome.
 */
export async function writeVisionKey(
  ctx: Context,
  config: VisionConfig,
  value: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const credentials = ctx.get('credentials')
  if (credentials === undefined) {
    return { ok: false, message: 'no credentials service is mounted in this composition' }
  }
  const trimmed = value.trim()
  if (trimmed.length === 0) return { ok: false, message: 'the API key must be a non-empty string' }
  try {
    await credentials.set(credentialRef(config.visionApiKeyEnv), trimmed)
    return { ok: true }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Register the JSON routes through an optional webserver inject, so
 * compositions without a webserver (headless spines, ACP) still load the
 * plugin.
 * @param ctx - registrant context carrying the webServer service.
 * @param deps - live config access.
 * @param prefix - normalized route prefix (leading slash, no trailing slash).
 */
export function mountVisionUi(ctx: Context, deps: VisionUiDeps, prefix: string): void {
  const testRoute: WebRoute = {
    kind: 'exact',
    path: `${prefix}/test`,
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST' })
        res.end()
        return
      }
      try {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        const raw = Buffer.concat(chunks).toString('utf8')
        const body = JSON.parse(raw.length > 0 ? raw : '{}') as {
          baseUrl?: unknown
          model?: unknown
          apiKey?: unknown
          contextWindow?: unknown
          maxTokens?: unknown
          timeoutMs?: unknown
        }
        const config = deps.readConfig()
        const sample = await testVisionEndpoint(ctx, config, {
          baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '',
          model: typeof body.model === 'string' ? body.model.trim() : '',
          apiKey: typeof body.apiKey === 'string' ? body.apiKey.trim() : '',
          contextWindow: typeof body.contextWindow === 'number' ? body.contextWindow : undefined,
          maxTokens: typeof body.maxTokens === 'number' ? body.maxTokens : undefined,
          timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
        })
        sendJson(res, 200, { ok: true, sample })
      } catch (error) {
        sendJson(res, 200, {
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        })
      }
    },
  }

  // GET and POST share one route: the webserver keys its route table by
  // (kind, path), so two handlers on the same path would collide — the
  // handler dispatches on the request method itself.
  const configRoute: WebRoute = {
    kind: 'exact',
    path: `${prefix}/config`,
    handler: async (req, res) => {
      if (req.method === 'POST') {
        try {
          const chunks: Buffer[] = []
          for await (const chunk of req) chunks.push(chunk as Buffer)
          const raw = Buffer.concat(chunks).toString('utf8')
          const body = JSON.parse(raw.length > 0 ? raw : '{}') as {
            fields?: unknown
            expectedRevision?: unknown
          }
          if (typeof body.fields !== 'object' || body.fields === null || Array.isArray(body.fields)) {
            sendJson(res, 400, { ok: false, code: 'rejected', message: 'fields must be an object' })
            return
          }
          const expectedRevision = typeof body.expectedRevision === 'number'
            ? body.expectedRevision
            : undefined
          const outcome = await writeVisionConfig(
            ctx,
            deps.readConfig(),
            body.fields as Record<string, unknown>,
            expectedRevision,
          )
          sendJson(res, outcome.ok ? 200 : 409, outcome)
        } catch (error) {
          sendJson(res, 500, { ok: false, code: 'rejected', message: error instanceof Error ? error.message : String(error) })
        }
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { allow: 'GET, HEAD, POST' })
        res.end()
        return
      }
      try {
        const result = await readVisionConfig(ctx, deps.readConfig)
        sendJson(res, 200, result)
      } catch (error) {
        sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
      }
    },
  }

  // Vision API key: state read and one-directional write through the
  // credentials seam; the literal never rides a response.
  const keyRoute: WebRoute = {
    kind: 'exact',
    path: `${prefix}/key`,
    handler: async (req, res) => {
      if (req.method === 'POST') {
        try {
          const chunks: Buffer[] = []
          for await (const chunk of req) chunks.push(chunk as Buffer)
          const raw = Buffer.concat(chunks).toString('utf8')
          const body = JSON.parse(raw.length > 0 ? raw : '{}') as { value?: unknown }
          const outcome = await writeVisionKey(ctx, deps.readConfig(), typeof body.value === 'string' ? body.value : '')
          sendJson(res, outcome.ok ? 200 : 400, outcome)
        } catch (error) {
          sendJson(res, 500, { ok: false, message: error instanceof Error ? error.message : String(error) })
        }
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { allow: 'GET, HEAD, POST' })
        res.end()
        return
      }
      try {
        const state = await readVisionKeyState(ctx, deps.readConfig())
        sendJson(res, 200, state)
      } catch (error) {
        sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
      }
    },
  }

  ctx.effect(() => ctx.webServer.register(testRoute), 'dsh-vision: vision test route')
  ctx.effect(() => ctx.webServer.register(configRoute), 'dsh-vision: vision config route')
  ctx.effect(() => ctx.webServer.register(keyRoute), 'dsh-vision: vision key route')
}

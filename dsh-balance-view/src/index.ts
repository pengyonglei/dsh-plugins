/**
 * Out-of-tree dsh plugin: portable DeepSeek account-balance viewer.
 *
 * Registers two same-origin routes on the webserver that serves the GUI:
 * `GET {routePrefix}/api` returns the current balance as JSON (with the fetch
 * timestamp), and every other `{routePrefix}/*` path serves the static
 * viewer from the built page root (`lib/page/`). Open `{routePrefix}/` in a
 * browser tab to see the account balance; the page polls the JSON API itself.
 *
 * The balance endpoint and response vocabulary follow the DeepSeek API docs
 * (https://api-docs.deepseek.com/api/get-user-balance/): the response carries
 * `is_available` plus `balance_infos`, each with `currency`,
 * `total_balance`, `granted_balance`, and `topped_up_balance` (string
 * decimals). Balance values are preserved as strings in the API payload.
 *
 * The API key is resolved per request through the `credentials` service when
 * it is mounted (the managed `~/.dsh/.credentials.yaml` / env provider), with
 * a `process.env` fallback, so a deployment that only exports the key into
 * the process environment still works.
 *
 * @module dsh-balance-view
 */

import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
// Type-only: pulls the ctx.webServer declaration merge (runtime service comes
// from the composition, never imported here).
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { serveStatic } from '@deepseek-ai/dsh-host-frontend-static'

export const name = 'dsh-balance-view'

/** dsh-balance-view plugin configuration. */
export interface Config {
  /**
   * Environment variable holding the DeepSeek API key used for the balance
   * request. Defaults to `DEEPSEEK_API_KEY`.
   */
  apiKeyEnv: string
  /**
   * Balance API base URL. The balance endpoint is
   * `{baseUrl}/user/balance`. Defaults to `https://api.deepseek.com`.
   */
  baseUrl: string
  /**
   * Abort timeout in milliseconds for one balance request.
   * Defaults to 10000.
   */
  timeoutMs: number
  /**
   * Route prefix for the viewer page and JSON API, e.g. `/balance-view`.
   * Leading and trailing slashes are normalized away. Defaults to
   * `/balance-view`. Set it to `/balance-monitor` on a GUI whose web bundle
   * ships the `ui-balance-monitor` overlay shell (it iframes that path).
   */
  routePrefix: string
}

/** Schemastery configuration for the dsh-balance-view plugin. */
export const Config: z<Config> = z.object({
  apiKeyEnv: z.string().default('DEEPSEEK_API_KEY'),
  baseUrl: z.string().default('https://api.deepseek.com'),
  timeoutMs: z.number().step(1).min(1).default(10000),
  routePrefix: z.string().min(2).default('/balance-view'),
})

/** One parsed balance entry from the DeepSeek balance API. */
export interface BalanceInfo {
  readonly currency: string
  readonly totalBalance: string
  readonly grantedBalance: string
  readonly toppedUpBalance: string
}

/** The complete normalized balance snapshot returned by the API route. */
export interface BalanceSnapshot {
  readonly isAvailable: boolean
  readonly balances: BalanceInfo[]
}

/** The raw response body of `GET /user/balance`. */
interface RawBalanceResponse {
  readonly is_available: boolean
  readonly balance_infos: ReadonlyArray<{
    readonly currency: string
    readonly total_balance: string
    readonly granted_balance: string
    readonly topped_up_balance: string
  }>
}

/**
 * Validate a raw balance API response body and normalize it into the
 * canonical snapshot. Throws a descriptive error on a malformed body so a
 * provider drift fails loud instead of rendering a false balance.
 * @param raw - the parsed JSON body of the balance endpoint.
 * @returns the normalized snapshot.
 */
export function parseBalanceResponse(raw: unknown): BalanceSnapshot {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('deepseek balance: response body is not an object')
  }
  const body = raw as Partial<RawBalanceResponse>
  if (typeof body.is_available !== 'boolean') {
    throw new Error('deepseek balance: response missing boolean is_available')
  }
  if (!Array.isArray(body.balance_infos)) {
    throw new Error('deepseek balance: response missing balance_infos array')
  }
  const balances = body.balance_infos.map((info) => {
    if (typeof info.currency !== 'string' || typeof info.total_balance !== 'string') {
      throw new Error('deepseek balance: malformed balance_infos entry')
    }
    return {
      currency: info.currency,
      totalBalance: info.total_balance,
      grantedBalance: info.granted_balance,
      toppedUpBalance: info.topped_up_balance,
    }
  })
  return { isAvailable: body.is_available, balances }
}

/**
 * Fetch and normalize the current balance from the DeepSeek API.
 * @param baseUrl - API base URL; the endpoint is `{baseUrl}/user/balance`.
 * @param apiKey - the bearer API key.
 * @param signal - optional abort signal (request timeout or cancellation).
 * @returns the normalized balance snapshot.
 */
export async function fetchBalance(
  baseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<BalanceSnapshot> {
  const url = `${baseUrl.replace(/\/+$/, '')}/user/balance`
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    signal,
  })
  if (!response.ok) {
    throw new Error(`deepseek balance: HTTP ${response.status} from ${url}`)
  }
  return parseBalanceResponse(await response.json())
}

/**
 * Resolve the API key for one request: the `credentials` service first (the
 * managed `~/.dsh/.credentials.yaml` and env providers), then the raw
 * process environment as a fallback.
 * @param ctx - registrant context carrying the optional credentials service.
 * @param envName - the credential/environment variable name.
 * @returns the key, or `undefined` when neither source provides it.
 */
async function resolveApiKey(ctx: Context, envName: string): Promise<string | undefined> {
  const credentials = ctx.get('credentials')
  if (credentials !== undefined) {
    try {
      const resolved = await credentials.resolve(envName as Parameters<typeof credentials.resolve>[0])
      if (resolved !== undefined) return resolved.value
    } catch {
      // A failing credential source falls back to the process environment.
    }
  }
  return process.env[envName]
}

/**
 * Absolute path of the built standalone page's index.html
 * (`lib/page/` — the complete served static root: tsdown emits
 * `src/viewer/page.tsx` -> `lib/page/viewer.js` and scripts/copy-page.mjs
 * copies `src/viewer/index.html` + `src/viewer/style.css` beside it).
 * Resolved relative to the module so both layouts agree: `lib/index.mjs` ->
 * `lib/page/...`, and the legacy tsx source load (`src/index.ts`) reaches the
 * same package-level `lib/page/...` after a build.
 */
const distIndex = fileURLToPath(new URL('../lib/page/index.html', import.meta.url))
/** Absolute directory of the built standalone page. */
const webRoot = dirname(distIndex)

/**
 * Register the same-origin Web UI: `GET {prefix}/api` serves the balance
 * JSON, and every other `{prefix}/*` path serves the static UI from the
 * built page root (`lib/page/`). Registered through an optional inject so
 * compositions without the webserver service (headless spines, ACP) still
 * load the plugin.
 * @param ctx - registrant context carrying the webServer service.
 * @param config - deployment configuration.
 * @param prefix - normalized route prefix (leading slash, no trailing slash).
 */
function mountBalanceUi(ctx: Context, config: Config, prefix: string): void {
  const api: WebRoute = {
    kind: 'exact',
    path: `${prefix}/api`,
    handler: async (_req, res) => {
      try {
        const apiKey = await resolveApiKey(ctx, config.apiKeyEnv)
        if (!apiKey) {
          res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: `missing ${config.apiKeyEnv}` }))
          return
        }
        const snapshot = await fetchBalance(config.baseUrl, apiKey, AbortSignal.timeout(config.timeoutMs))
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({
          is_available: snapshot.isAvailable,
          fetched_at: new Date().toISOString(),
          balances: snapshot.balances.map((b) => ({
            currency: b.currency,
            total_balance: b.totalBalance,
            granted_balance: b.grantedBalance,
            topped_up_balance: b.toppedUpBalance,
          })),
        }))
      } catch (error) {
        res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
      }
    },
  }
  const staticFiles: WebRoute = {
    kind: 'prefix',
    path: prefix,
    handler: async (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405)
        res.end()
        return
      }
      /* v8 ignore next -- node:http always sets url on server requests */
      const rawPath = new URL(req.url ?? '/', 'http://x').pathname
      // The prefix route receives the full pathname; strip it so serveStatic
      // resolves relative to the web root (SPA fallback renders index.html).
      const rest = rawPath.slice(prefix.length) || '/'
      await serveStatic(rest, res, webRoot, distIndex, async () => readFile(distIndex, 'utf8'))
    },
  }
  ctx.effect(() => ctx.webServer.register(api), 'dsh-balance-view: balance api route')
  ctx.effect(() => ctx.webServer.register(staticFiles), 'dsh-balance-view: static ui route')
}

/**
 * Mount the balance viewer when a webserver is present in the composition.
 * @param ctx - registrant context.
 * @param config - deployment configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const prefix = '/' + config.routePrefix.replace(/^\/+|\/+$/g, '')
  ctx.inject(['webServer'], (webCtx) => mountBalanceUi(webCtx, config, prefix))
}

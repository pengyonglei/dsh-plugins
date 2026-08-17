/**
 * The Vision settings store: the browser-side controller over the plugin's
 * own same-origin JSON routes (`{prefix}/config`, `{prefix}/test`,
 * `{prefix}/key`).
 *
 * The `dsh-vision` settings namespace is deliberately NOT exposed through the
 * standard settings RPCs (the plugin owns no configurable-provider directory
 * entry, so it stays off the Models page), so reads and writes travel the
 * plugin's routes: the Host reads through the settings seam itself and
 * persists with optimistic-revision conflict handling. The test button
 * drives `POST {prefix}/test` through the drafted endpoint — the draft is
 * never written anywhere by the test.
 * @module dsh-vision/client/store
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'

/** Route prefix of this plugin's Host JSON routes (Host config default). */
export const DEFAULT_ROUTE_PREFIX = '/dsh-vision'

/** The editable fields of the vision config, as the config route serves them. */
export interface VisionConfigValue {
  visionBaseUrl?: string
  visionModel?: string
  visionContextWindow?: number
  visionTimeoutMs?: number
  visionMaxTokens?: number
}

/** One connection test outcome. */
export interface TestResult {
  running: boolean
  ok?: boolean
  sample?: string
  message?: string
}

/** Vision key state served by the key route. */
export interface VisionKeyState {
  configured: boolean
  writable: boolean
  saving?: boolean
  error?: string
}

/** The complete snapshot the Vision settings section renders. */
export interface VisionSettingsState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  error?: string
  writable: boolean
  value?: VisionConfigValue
  revision?: number
  saving: boolean
  saved?: boolean
  saveError?: string
  test?: TestResult
  key?: VisionKeyState
}

/** Host answer of the config routes. */
interface ConfigGetBody {
  value?: VisionConfigValue
  writable?: boolean
  revision?: number
  error?: string
}

/** Host answer of a config write. */
interface ConfigPostBody {
  ok: boolean
  code?: string
  message?: string
}

/** Host answer of the test route. */
interface TestRouteBody {
  ok: boolean
  sample?: string
  message?: string
}

/** Host answer of the key state route. */
interface KeyGetBody {
  configured?: boolean
  writable?: boolean
  error?: string
}

/** Host answer of a key write. */
interface KeyPostBody {
  ok: boolean
  message?: string
}

/**
 * Owns the plugin-route transport for the Vision section. Subscribers observe
 * snapshot replacements; the section renders from `store` directly.
 */
export class VisionSettingsStore {
  readonly store: SnapshotStore<VisionSettingsState>

  constructor(private readonly prefix: string = DEFAULT_ROUTE_PREFIX) {
    this.store = createSnapshotStore<VisionSettingsState>({
      status: 'idle',
      writable: false,
      saving: false,
    })
  }

  /**
   * Refresh the config snapshot, then the key state. A failure keeps the
   * last good snapshot and surfaces the error.
   */
  async load(): Promise<void> {
    this.store.update(draft => {
      if (draft.status === 'idle') draft.status = 'loading'
    })
    try {
      const response = await fetch(`${this.prefix}/config`)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const body = (await response.json()) as ConfigGetBody
      if (body.error !== undefined) throw new Error(body.error)
      this.store.update(draft => {
        draft.status = 'ready'
        draft.error = undefined
        draft.value = body.value
        draft.revision = body.revision
        draft.writable = body.writable === true
      })
    } catch (error) {
      this.store.update(draft => {
        draft.status = 'error'
        draft.error = error instanceof Error ? error.message : String(error)
      })
      return
    }
    void this.loadKey()
  }

  /**
   * Persist one set of field writes through the config route with the last
   * known revision. A `conflict` surfaces as a save error the section shows;
   * every other refusal message is shown verbatim.
   * @param fields - the fields to write, keyed by their section path names.
   * @returns true when the write landed.
   */
  async save(fields: Record<string, unknown>): Promise<boolean> {
    const revision = this.store.getSnapshot().revision
    this.store.update(draft => {
      draft.saving = true
      draft.saved = false
      draft.saveError = undefined
    })
    try {
      const response = await fetch(`${this.prefix}/config`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fields,
          ...revision === undefined ? {} : { expectedRevision: revision },
        }),
      })
      const body = (await response.json()) as ConfigPostBody
      if (!body.ok) {
        this.store.update(draft => {
          draft.saving = false
          draft.saveError = body.code === 'conflict' ? 'settings-conflict' : body.message ?? 'save failed'
        })
        return false
      }
      this.store.update(draft => {
        draft.saving = false
        draft.saved = true
      })
      await this.load()
      return true
    } catch (error) {
      this.store.update(draft => {
        draft.saving = false
        draft.saveError = error instanceof Error ? error.message : String(error)
      })
      return false
    }
  }

  /**
   * Run one connection test through the drafted endpoint. The draft is never
   * persisted; the Host routes it straight into a one-shot vision call.
   * @param selection - the draft under test: endpoint base URL, model id and
   *   the typed key (empty falls back to the stored credential).
   */
  async test(selection: {
    baseUrl: string
    model: string
    apiKey: string
    contextWindow: number
    maxTokens: number
    timeoutMs: number
  }): Promise<void> {
    this.store.update(draft => {
      draft.test = { running: true }
    })
    try {
      const response = await fetch(`${this.prefix}/test`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(selection),
      })
      if (!response.ok) {
        this.store.update(draft => {
          draft.test = { running: false, ok: false, message: `HTTP ${response.status}` }
        })
        return
      }
      const body = (await response.json()) as TestRouteBody
      this.store.update(draft => {
        draft.test = body.ok
          ? { running: false, ok: true, sample: body.sample }
          : { running: false, ok: false, message: body.message }
      })
    } catch (error) {
      this.store.update(draft => {
        draft.test = {
          running: false,
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        }
      })
    }
  }

  /**
   * Refresh the vision key state (configured/writable) from the key route. A
   * failure keeps the last known state.
   */
  async loadKey(): Promise<void> {
    try {
      const response = await fetch(`${this.prefix}/key`)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const body = (await response.json()) as KeyGetBody
      if (body.error !== undefined) throw new Error(body.error)
      this.store.update(draft => {
        draft.key = {
          configured: body.configured === true,
          writable: body.writable === true,
          error: undefined,
        }
      })
    } catch (error) {
      this.store.update(draft => {
        draft.key = {
          configured: false,
          writable: false,
          error: error instanceof Error ? error.message : String(error),
        }
      })
    }
  }

  /**
   * Store the vision key through the key route. The literal is write-only —
   * it never appears in any response.
   * @param value - the typed key.
   * @returns whether the write landed.
   */
  async saveKey(value: string): Promise<boolean> {
    this.store.update(draft => {
      draft.key = { ...(draft.key ?? { configured: false, writable: false }), saving: true, error: undefined }
    })
    try {
      const response = await fetch(`${this.prefix}/key`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ value }),
      })
      const body = (await response.json()) as KeyPostBody
      if (!body.ok) {
        this.store.update(draft => {
          draft.key = { ...(draft.key ?? { configured: false, writable: false }), saving: false, error: body.message ?? 'key save failed' }
        })
        return false
      }
      await this.loadKey()
      return true
    } catch (error) {
      this.store.update(draft => {
        draft.key = {
          ...(draft.key ?? { configured: false, writable: false }),
          saving: false,
          error: error instanceof Error ? error.message : String(error),
        }
      })
      return false
    }
  }
}

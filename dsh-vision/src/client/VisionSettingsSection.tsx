/**
 * The Vision settings section: the vision engine configuration.
 *
 * The vision engine is FULLY self-contained (modlens-style): one
 * OpenAI-compatible endpoint (base URL + model id + API key) managed here,
 * with no dependency on any provider configured in dsh. The key is
 * write-only through the credentials seam. The call budget and connection
 * test (which drives the drafted endpoint through
 * a one-shot vision call) complete the form.
 * @module dsh-vision/client/VisionSettingsSection
 */

import { useEffect, useSyncExternalStore, useState } from 'react'
import type { ReactElement } from 'react'
import type { VisionSettingsStore } from './store.ts'
import type { VisionKey } from './locales.ts'

/** Injected dependencies of the Vision section (slot `inject`). */
export interface VisionSectionInjected {
  /** The section store (settings transport + test). */
  controller: VisionSettingsStore
  /** Bound section copy. */
  t: (key: VisionKey) => string
}

/** Props delivered by the slot outlet plus the shell-owned `close`. */
export type VisionSectionProps = Partial<VisionSectionInjected & { close: () => void }>

/** Shared inline styles (self-contained; no shell primitives required). */
const styles = {
  section: { display: 'flex', flexDirection: 'column', gap: 14, padding: '4px 0', font: '13px/1.5 system-ui, sans-serif' } as const,
  title: { margin: 0, font: '600 15px/1.4 system-ui, sans-serif' } as const,
  intro: { margin: 0, color: '#5c6470' } as const,
  field: { display: 'flex', flexDirection: 'column', gap: 4 } as const,
  label: { fontWeight: 600 } as const,
  input: {
    font: '13px/1.4 system-ui, sans-serif',
    padding: '6px 8px',
    border: '1px solid rgba(128,128,128,.4)',
    borderRadius: 6,
    background: '#ffffff',
    color: '#23272f',
  } as const,
  hint: { color: '#5c6470' } as const,
  error: { color: '#c0392b' } as const,
  saved: { color: '#1e7d46' } as const,
  row: { display: 'flex', gap: 8, alignItems: 'center' } as const,
  button: {
    font: '600 13px/1.4 system-ui, sans-serif',
    padding: '6px 12px',
    borderRadius: 6,
    border: 'none',
    background: 'linear-gradient(135deg, #7db3ff 0%, #2f6bff 100%)',
    color: '#ffffff',
    cursor: 'pointer',
  } as const,
  buttonSecondary: {
    font: '600 13px/1.4 system-ui, sans-serif',
    padding: '6px 12px',
    borderRadius: 6,
    border: '1px solid rgba(128,128,128,.4)',
    background: '#ffffff',
    color: '#23272f',
    cursor: 'pointer',
  } as const,
} as const

/** The editable form draft (strings; numbers validated on save). */
interface Draft {
  visionBaseUrl: string
  visionModel: string
  visionContextWindow: string
  visionTimeoutMs: string
  visionMaxTokens: string
  apiKey: string
}

/**
 * Render the Vision settings section.
 * @param props - slot-delivered injected dependencies and shell chrome.
 * @returns the section, or null while the shell has not injected yet.
 */
export function VisionSettingsSection(props: VisionSectionProps): ReactElement | null {
  const { controller, t } = props
  if (controller === undefined || t === undefined) return null
  return <Loaded controller={controller} t={t} />
}

function Loaded({ controller, t }: VisionSectionInjected): ReactElement {
  const state = useSyncExternalStore(controller.store.subscribe, controller.store.getSnapshot)
  const [draft, setDraft] = useState<Draft>(() => ({
    visionBaseUrl: '',
    visionModel: '',
    visionContextWindow: '',
    visionTimeoutMs: '',
    visionMaxTokens: '',
    apiKey: '',
  }))
  // The section loads its snapshot lazily on first render (saves re-read
  // through the store's own load).
  useEffect(() => {
    if (state.status === 'idle') void controller.load()
  }, [state.status, controller])
  // Seed the draft once the first ready snapshot arrives, and re-seed after
  // every saved write so the form reflects the authoritative value.
  const [seededRevision, setSeededRevision] = useState<number | undefined>(undefined)

  useEffect(() => {
    const value = state.value
    if (state.status !== 'ready' || value === undefined) return
    if (state.saving || seededRevision === state.revision) return
    setDraft({
      visionBaseUrl: value.visionBaseUrl ?? '',
      visionModel: value.visionModel ?? '',
      visionContextWindow: value.visionContextWindow === undefined ? '' : String(value.visionContextWindow),
      visionTimeoutMs: value.visionTimeoutMs === undefined ? '' : String(value.visionTimeoutMs),
      visionMaxTokens: value.visionMaxTokens === undefined ? '' : String(value.visionMaxTokens),
      apiKey: '',
    })
    setSeededRevision(state.revision)
  }, [state.status, state.value, state.revision, state.saving, seededRevision])

  const numberFieldsValid = (): boolean => {
    for (const raw of [draft.visionContextWindow, draft.visionTimeoutMs, draft.visionMaxTokens]) {
      if (raw.trim().length === 0) return false
      const value = Number(raw)
      if (!Number.isInteger(value) || value <= 0) return false
    }
    return Number(draft.visionMaxTokens) <= Number(draft.visionContextWindow)
  }

  const save = (): void => {
    if (!numberFieldsValid()) {
      controller.store.update(current => {
        current.saveError = 'invalid-number'
      })
      return
    }
    void controller.save({
      visionBaseUrl: draft.visionBaseUrl,
      visionModel: draft.visionModel,
      visionContextWindow: Number(draft.visionContextWindow),
      visionTimeoutMs: Number(draft.visionTimeoutMs),
      visionMaxTokens: Number(draft.visionMaxTokens),
    })
  }

  const test = (): void => {
    void controller.test({
      baseUrl: draft.visionBaseUrl,
      model: draft.visionModel,
      apiKey: draft.apiKey,
      contextWindow: Number(draft.visionContextWindow),
      maxTokens: Number(draft.visionMaxTokens),
      timeoutMs: Number(draft.visionTimeoutMs),
    })
  }

  const saveKey = (): void => {
    void controller.saveKey(draft.apiKey).then((ok) => {
      if (ok) setDraft(current => ({ ...current, apiKey: '' }))
    })
  }

  const endpointReady = draft.visionBaseUrl.trim().length > 0 && draft.visionModel.trim().length > 0

  const saveError = state.saveError === undefined
    ? null
    : state.saveError === 'settings-conflict'
      ? <p style={styles.error}>{t('conflict')}</p>
      : state.saveError === 'invalid-number'
        ? <p style={styles.error}>{t('invalidNumber')}</p>
        : <p style={styles.error}>{`${t('saveError')} ${state.saveError}`}</p>

  const testResult = state.test?.running
    ? <p style={styles.hint}>{t('testing')}</p>
    : state.test?.ok === true
      ? (
        <p style={styles.saved}>
          {t('testOk')} {state.test.sample === undefined ? '' : state.test.sample.slice(0, 200)}
        </p>
      )
      : state.test?.ok === false
        ? <p style={styles.error}>{`${t('testFailed')} ${state.test.message ?? ''}`}</p>
        : null

  const keyState = state.key
  const keyLabel = keyState?.saving === true
    ? t('apiKeySaving')
    : keyState?.configured === true
      ? t('apiKeyStored')
      : t('apiKeyUnset')

  return (
    <div style={styles.section}>
      <h2 style={styles.title}>{t('title')}</h2>
      <p style={styles.intro}>{t('intro')}</p>
      {/*<p style={{ ...styles.hint, background: '#fff7e6', border: '1px solid #ffd591', borderRadius: 6, padding: '6px 8px' }}>*/}
      {/*  {t('sessionHint')}*/}
      {/*</p>*/}
      {!state.writable ? <p style={styles.error}>{t('readOnly')}</p> : null}
      {state.status === 'error' ? <p style={styles.error}>{state.error ?? ''}</p> : null}

      <div style={styles.field}>
        <span style={styles.label}>{t('baseUrl')}</span>
        <input
          style={styles.input}
          type="text"
          value={draft.visionBaseUrl}
          placeholder={t('baseUrlPlaceholder')}
          disabled={!state.writable || state.saving}
          onChange={(event) => { setDraft(current => ({ ...current, visionBaseUrl: event.target.value })) }}
        />
      </div>
      <div style={styles.field}>
        <span style={styles.label}>{t('model')}</span>
        <input
          style={styles.input}
          type="text"
          value={draft.visionModel}
          placeholder={t('modelPlaceholder')}
          disabled={!state.writable || state.saving}
          onChange={(event) => { setDraft(current => ({ ...current, visionModel: event.target.value })) }}
        />
      </div>
      <div style={styles.field}>
        <span style={styles.label}>{t('apiKey')}</span>
        <div style={styles.row}>
          <input
            style={{ ...styles.input, flex: 1 }}
            type="password"
            autoComplete="off"
            value={draft.apiKey}
            placeholder={keyLabel}
            disabled={!state.writable || state.saving || keyState?.saving === true || keyState?.writable === false}
            onChange={(event) => { setDraft(current => ({ ...current, apiKey: event.target.value })) }}
          />
          <button
            type="button"
            style={styles.buttonSecondary}
            disabled={!state.writable || keyState?.saving === true || draft.apiKey.trim().length === 0}
            onClick={saveKey}
          >
            {t('save')}
          </button>
        </div>
        {keyState?.writable === false
          ? <p style={styles.hint}>{t('readOnly')}</p>
          : null}
        {keyState?.error !== undefined
          ? <p style={styles.error}>{`${t('keyError')} ${keyState.error}`}</p>
          : null}
        <p style={styles.hint}>{t('keyHint')}</p>
      </div>

      <div style={styles.row}>
        <div style={styles.field}>
          <span style={styles.label}>{t('contextWindow')}</span>
          <input
            style={styles.input}
            type="number"
            min={1}
            value={draft.visionContextWindow}
            disabled={!state.writable || state.saving}
            onChange={(event) => { setDraft(current => ({ ...current, visionContextWindow: event.target.value })) }}
          />
        </div>
        <div style={styles.field}>
          <span style={styles.label}>{t('timeout')}</span>
          <input
            style={styles.input}
            type="number"
            min={1}
            value={draft.visionTimeoutMs}
            disabled={!state.writable || state.saving}
            onChange={(event) => { setDraft(current => ({ ...current, visionTimeoutMs: event.target.value })) }}
          />
        </div>
        <div style={styles.field}>
          <span style={styles.label}>{t('maxTokens')}</span>
          <input
            style={styles.input}
            type="number"
            min={1}
            value={draft.visionMaxTokens}
            disabled={!state.writable || state.saving}
            onChange={(event) => { setDraft(current => ({ ...current, visionMaxTokens: event.target.value })) }}
          />
        </div>
      </div>

      <div style={styles.row}>
        <button
          type="button"
          style={styles.button}
          disabled={!state.writable || state.saving || !numberFieldsValid()}
          onClick={save}
        >
          {state.saving ? t('saving') : t('save')}
        </button>
        <button
          type="button"
          style={styles.buttonSecondary}
          disabled={state.test?.running === true || !endpointReady || !numberFieldsValid()}
          onClick={test}
        >
          {t('test')}
        </button>
      </div>

      {state.saved === true ? <p style={styles.saved}>{t('saved')}</p> : null}
      {saveError}
      {testResult}
    </div>
  )
}

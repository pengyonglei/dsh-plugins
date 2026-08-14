/**
 * dsh-balance-view browser half: the floating balance badge.
 *
 * This package carries both halves: the Host half (src/index.ts) registers
 * the `/balance-monitor` routes and serves the viewer page; this browser half
 * registers ONE entry into the `shell.overlay` list slot (declared by
 * ui-layout, composed by the web-app bundle): a bottom-right pill showing the
 * current balance — fetched from the sibling Host route `/balance-monitor/api`
 * — and a click-to-toggle panel that renders the shared Viewer component
 * (src/viewer/Viewer.tsx) directly, no iframe. The overlay layer is
 * click-through by default; the entry opts back into pointer events via
 * `pointerEvents: 'auto'`.
 *
 * Runtime imports resolve through the browser module table (react and the
 * platform packages stay external in the build); the `@deepseek-ai` type-only
 * imports below only contribute declaration merges and are erased by tsdown.
 */
import {
  createElement, useEffect, useState,
  type CSSProperties, type ReactElement,
} from 'react'
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the shell.overlay SlotMap merge (ui-layout declares it)
// and the slot props family.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { Viewer } from '../viewer/Viewer.tsx'

/** Shape of the balance JSON served by this package's Host route. */
interface BalanceApiResponse {
  readonly is_available: boolean
  readonly fetched_at: string
  readonly balances: ReadonlyArray<{
    readonly currency: string
    readonly total_balance: string
    readonly granted_balance: string
    readonly topped_up_balance: string
  }>
}

/** JSON endpoint of this package's Host half (default prefix). */
const API_URL = '/balance-monitor/api'

/**
 * The badge pill: polls the balance JSON, toggles the embedded viewer.
 * Zero props — the slot framework still supplies the standard runtime props;
 * this entry needs none of them.
 */
function BalanceBadge(): ReactElement {
  const [open, setOpen] = useState(false)
  const [label, setLabel] = useState('余额…')
  const [error, setError] = useState<string>()

  useEffect(() => {
    let cancelled = false
    const refresh = async (): Promise<void> => {
      try {
        const response = await fetch(API_URL)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const body = (await response.json()) as BalanceApiResponse
        if (cancelled) return
        setLabel(body.balances.length === 0
          ? '余额—'
          : `¥${body.balances.map((b) => b.total_balance).join(' / ¥')}`)
        setError(undefined)
      } catch (cause) {
        if (cancelled) return
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 60000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  const badgeStyle: CSSProperties = {
    position: 'fixed',
    right: 16,
    bottom: 16,
    zIndex: 1000,
    pointerEvents: 'auto',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 8,
  }
  const buttonStyle: CSSProperties = {
    font: '13px/1.4 system-ui, sans-serif',
    padding: '6px 12px',
    borderRadius: 999,
    border: '1px solid rgba(128,128,128,.35)',
    background: 'rgba(24,24,27,.92)',
    color: '#e4e4e7',
    cursor: 'pointer',
    boxShadow: '0 2px 8px rgba(0,0,0,.35)',
  }
  const panelStyle: CSSProperties = {
    width: 420,
    height: 520,
    maxWidth: 'calc(100vw - 32px)',
    borderRadius: 10,
    overflow: 'hidden',
    border: '1px solid rgba(128,128,128,.35)',
    background: '#18181b',
    boxShadow: '0 8px 24px rgba(0,0,0,.45)',
  }

  return createElement('div', { style: badgeStyle },
    open && createElement('div', { style: panelStyle },
      createElement(Viewer)),
    createElement('button', {
      type: 'button',
      onClick: () => setOpen(!open),
      title: error ?? 'DeepSeek 账户余额（点击展开）',
      style: buttonStyle,
    }, error ?? label),
  )
}

/** Required services: the slot registry (provided by dsh-client-runtime). */
export const inject = ['slots']

/**
 * Client plugin body: one shell.overlay entry, injected for the lifetime of
 * the ui-layout declaration. The register call contributes the badge beside
 * any shipped entries (list slot: additive).
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'balance-view',
    order: 20,
  }, BalanceBadge))
}

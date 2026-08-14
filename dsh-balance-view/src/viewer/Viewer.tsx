/**
 * Shared viewer UI: the single React implementation of the balance viewer.
 *
 * Mounted twice from one source:
 * - the standalone page (`/balance-monitor/`, built from `page.tsx` into
 *   `lib/page/viewer.js` by the Host half's static route), and
 * - the GUI shell badge panel (`src/client/index.ts` renders it directly,
 *   no iframe).
 *
 * Styling uses CSS custom properties with dark fallbacks, so the standalone
 * page can re-theme it through `src/viewer/style.css` (`:root` variables,
 * light/dark auto-switch) while the shell panel falls back to the dark
 * palette that matches the GUI.
 */
import {
  createElement, useEffect, useState,
  type CSSProperties, type ReactElement,
} from 'react'

/** One normalized balance entry (string decimals, as served by the API). */
export interface BalanceEntry {
  readonly currency: string
  readonly totalBalance: string
  readonly grantedBalance: string
  readonly toppedUpBalance: string
}

/** The complete normalized balance snapshot returned by the JSON route. */
export interface BalanceSnapshot {
  readonly isAvailable: boolean
  readonly balances: BalanceEntry[]
  readonly fetchedAt: string
}

/** JSON endpoint of this package's Host half (default prefix). */
export const API_URL = '/balance-monitor/api'

/** Decode the Host route's raw wire shape into {@link BalanceSnapshot}. */
function decode(body: unknown): BalanceSnapshot {
  const raw = body as {
    is_available?: unknown
    fetched_at?: unknown
    balances?: unknown
  }
  if (typeof raw.is_available !== 'boolean' || !Array.isArray(raw.balances) || typeof raw.fetched_at !== 'string') {
    throw new Error('余额接口返回格式异常')
  }
  return {
    isAvailable: raw.is_available,
    fetchedAt: raw.fetched_at,
    balances: raw.balances.map((info) => {
      const entry = info as Record<string, unknown>
      if (typeof entry.currency !== 'string' || typeof entry.total_balance !== 'string'
        || typeof entry.granted_balance !== 'string' || typeof entry.topped_up_balance !== 'string') {
        throw new Error('余额条目格式异常')
      }
      return {
        currency: entry.currency,
        totalBalance: entry.total_balance,
        grantedBalance: entry.granted_balance,
        toppedUpBalance: entry.topped_up_balance,
      }
    }),
  }
}

/** One fetch of the balance JSON, normalized. */
async function fetchSnapshot(): Promise<BalanceSnapshot> {
  const response = await fetch(API_URL)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return decode(await response.json())
}

/**
 * The balance viewer. Polls the JSON route every 30 seconds, renders the
 * availability status, one card per currency, and the fetch timestamp.
 */
export function Viewer(): ReactElement {
  const [snapshot, setSnapshot] = useState<BalanceSnapshot>()
  const [error, setError] = useState<string>()
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    const run = async (): Promise<void> => {
      try {
        const next = await fetchSnapshot()
        if (cancelled) return
        setSnapshot(next)
        setError(undefined)
      } catch (cause) {
        if (cancelled) return
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    }
    void run()
    const timer = setInterval(() => void run(), 30000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [tick])

  const refresh = (): void => setTick((value) => value + 1)

  const styles = styleSheet()
  const status = error !== undefined
    ? { text: '不可用', dot: styles.dotBad }
    : snapshot === undefined
      ? { text: '加载中…', dot: styles.dotNeutral }
      : snapshot.isAvailable
        ? { text: '可用', dot: styles.dotOk }
        : { text: '不可用', dot: styles.dotBad }

  return createElement('div', { style: styles.root },
    createElement('header', { style: styles.header },
      createElement('div', null,
        createElement('h1', { style: styles.title }, 'DeepSeek 账户余额'),
        createElement('span', { style: { ...styles.availability, color: status.dot.background } },
          createElement('span', { style: status.dot }),
          status.text)),
      createElement('button', { type: 'button', style: styles.refresh, onClick: refresh, disabled: snapshot === undefined && error === undefined }, '刷新')),
    createElement('section', { style: styles.balances },
      error !== undefined
        ? createElement('div', { style: styles.empty }, `加载失败：${error}`)
        : snapshot === undefined
          ? createElement('div', { style: styles.empty }, '加载中…')
          : snapshot.balances.length === 0
            ? createElement('div', { style: styles.empty }, '暂无余额记录')
            : snapshot.balances.map((entry) => createElement('div', { key: entry.currency, style: styles.card },
                createElement('span', { style: styles.currency }, entry.currency),
                createElement('div', { style: styles.amounts },
                  createElement('div', { style: styles.total }, `¥${entry.totalBalance}`),
                  createElement('div', { style: styles.breakdown },
                    createElement('div', { style: styles.row },
                      createElement('span', { style: styles.grantLabel }, '赠金余额'),
                      createElement('span', { style: styles.grantValue }, `¥${entry.grantedBalance}`)),
                    createElement('div', { style: styles.row },
                      createElement('span', { style: styles.topupLabel }, '充值余额'),
                      createElement('span', { style: styles.topupValue }, `¥${entry.toppedUpBalance}`))))))),
    createElement('footer', { style: styles.footer },
      createElement('span', null, snapshot === undefined ? '' : `更新于 ${new Date(snapshot.fetchedAt).toLocaleString('zh-CN', { hour12: false })}`),
      createElement('span', null, 'dsh-balance-view')))
}

/**
 * Light theme with CSS custom properties; the standalone page overrides the
 * variables via :root (src/viewer/style.css), the shell panel falls back to
 * the light palette below. Key figures are accented (--accent for the total,
 * --grant/--topup for the breakdown rows).
 */
function styleSheet(): Record<string, CSSProperties> {
  return {
    root: {
      boxSizing: 'border-box',
      height: '100%',
      overflowY: 'auto',
      display: 'flex',
      flexDirection: 'column',
      gap: 16,
      padding: '20px 16px 16px',
      background: 'var(--bg, #f5f6f8)',
      color: 'var(--label, #23272f)',
      font: '14px/20px system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    },
    header: {
      display: 'flex',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 12,
    },
    title: {
      margin: '0 0 6px',
      fontSize: 20,
      fontWeight: 700,
    },
    availability: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      color: 'var(--label-2, #5c6470)',
      fontSize: 13,
      fontWeight: 600,
    },
    dotOk: {
      width: 8,
      height: 8,
      borderRadius: '50%',
      background: 'var(--ok, #1f9d55)',
    },
    dotBad: {
      width: 8,
      height: 8,
      borderRadius: '50%',
      background: 'var(--bad, #d64545)',
    },
    dotNeutral: {
      width: 8,
      height: 8,
      borderRadius: '50%',
      background: 'var(--label-2, #5c6470)',
    },
    refresh: {
      padding: '6px 14px',
      border: '1px solid var(--border, #dfe2e8)',
      borderRadius: 8,
      background: 'var(--surface, #ffffff)',
      color: 'var(--accent, #2563eb)',
      font: 'inherit',
      fontWeight: 600,
      cursor: 'pointer',
    },
    balances: {
      display: 'flex',
      flexDirection: 'column',
      gap: 10,
    },
    card: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      padding: '14px 16px',
      border: '1px solid var(--border, #dfe2e8)',
      borderRadius: 12,
      background: 'var(--surface, #ffffff)',
      boxShadow: '0 1px 3px rgb(0 0 0 / 8%)',
    },
    currency: {
      fontSize: 13,
      fontWeight: 600,
      color: 'var(--accent, #2563eb)',
    },
    amounts: {
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-end',
      gap: 4,
    },
    total: {
      fontSize: 26,
      fontWeight: 800,
      color: 'var(--accent, #2563eb)',
    },
    breakdown: {
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-end',
      gap: 2,
      fontSize: 11,
      lineHeight: '16px',
    },
    row: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
    },
    grantLabel: {
      fontWeight: 600,
      color: 'var(--grant, #d97706)',
    },
    grantValue: {
      color: 'var(--label-2, #5c6470)',
    },
    topupLabel: {
      fontWeight: 600,
      color: 'var(--topup, #16a34a)',
    },
    topupValue: {
      color: 'var(--label-2, #5c6470)',
    },
    empty: {
      padding: '32px 16px',
      textAlign: 'center',
      color: 'var(--label-2, #5c6470)',
      border: '1px dashed var(--border, #dfe2e8)',
      borderRadius: 12,
    },
    footer: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 'auto',
      fontSize: 12,
      color: 'var(--label-2, #5c6470)',
    },
  }
}

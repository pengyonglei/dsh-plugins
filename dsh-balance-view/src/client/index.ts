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
 * The badge is freely draggable: pointer-down captures the button, pointer
 * moves update its fixed left/top (measured from the first layout so the
 * default corner placement converts transparently), and a drag past a small
 * threshold suppresses the click-toggle so dragging never flips the panel.
 * The panel (with its own close button) is positioned relative to the badge,
 * clamped inside the viewport.
 *
 * Runtime imports resolve through the browser module table (react and the
 * platform packages stay external in the build); the `@deepseek-ai` type-only
 * imports below only contribute declaration merges and are erased by tsdown.
 */
import {
  createElement, Fragment, useEffect, useLayoutEffect, useRef, useState,
  type CSSProperties, type PointerEvent, type ReactElement,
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

/** Panel size (kept modest so it never dwarfs the GUI). */
const PANEL_WIDTH = 340
const PANEL_HEIGHT = 270

/** Margin between panel edges and the viewport / the badge. */
const EDGE = 8

/** Drag distance (px) beyond which a press counts as a drag, not a click. */
const DRAG_THRESHOLD = 4

/** Clamp value into [min, max]. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/** Whale silhouette (24×24, facing left) for the badge — DeepSeek's mascot. */
const WHALE_BODY = [
  'M2.5 13.5',
  'C2.5 10.8 4.8 9 8 9',
  'C11 9 13 9 16 9',
  'C18.5 9 20.5 10.5 20.5 12.5',
  'L23 9.5',
  'L22.8 13',
  'L23 16.5',
  'L20.5 14.5',
  'C20 16 18 16.5 15.5 16.5',
  'C10.5 16.5 6.5 16 4.5 15',
  'C3.5 14.6 2.5 14.2 2.5 13.5',
  'Z',
].join(' ')
const WHALE_SPOUT = 'M8 9.2 C8.8 8 8.2 7 9 5.8'

/**
 * The badge pill: polls the balance JSON, toggles the embedded viewer, and
 * lets the user drag the badge anywhere on the screen. Zero props — the slot
 * framework still supplies the standard runtime props; this entry needs none
 * of them.
 */
function BalanceBadge(): ReactElement {
  const [open, setOpen] = useState(false)
  const [label, setLabel] = useState('余额：…')
  const [error, setError] = useState<string>()
  /** Badge top-left in viewport coordinates; undefined = default corner. */
  const [pos, setPos] = useState<{ x: number; y: number }>()
  /** Measured badge size (the pill grows when the label changes). */
  const [buttonSize, setButtonSize] = useState({ w: 0, h: 0 })
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const dragRef = useRef<{ dx: number; dy: number; w: number; h: number; startX: number; startY: number }>()
  const suppressClickRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    const refresh = async (): Promise<void> => {
      try {
        const response = await fetch(API_URL)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const body = (await response.json()) as BalanceApiResponse
        if (cancelled) return
        setLabel(body.balances.length === 0
          ? '余额：—'
          : `余额：¥${body.balances.map((b) => b.total_balance).join(' / ¥')}`)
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

  // Convert the default corner placement (bottom-right) into left/top once
  // the button is measurable, so dragging works from the first press.
  useLayoutEffect(() => {
    const el = buttonRef.current
    if (el) {
      const rect = el.getBoundingClientRect()
      setPos({ x: rect.left, y: rect.top })
    }
  }, [])

  // When the pill grows (the fetched label is wider than the placeholder),
  // keep it fully inside the viewport: if it was hugging the right edge,
  // slide it left so the whole label stays visible on one line.
  useLayoutEffect(() => {
    setPos((prev) => {
      if (!prev) return prev
      const maxX = window.innerWidth - buttonSize.w - EDGE
      return prev.x <= maxX ? prev : { ...prev, x: maxX }
    })
  }, [buttonSize])

  /** Measure the badge whenever it (re)renders with a new size. */
  const attachButton = (el: HTMLButtonElement | null): void => {
    buttonRef.current = el
    if (el) {
      const w = el.offsetWidth
      const h = el.offsetHeight
      setButtonSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    }
  }

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    dragRef.current = {
      dx: event.clientX - rect.left,
      dy: event.clientY - rect.top,
      w: rect.width,
      h: rect.height,
      startX: event.clientX,
      startY: event.clientY,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current
    if (!drag) return
    if (Math.abs(event.clientX - drag.startX) > DRAG_THRESHOLD
      || Math.abs(event.clientY - drag.startY) > DRAG_THRESHOLD) {
      suppressClickRef.current = true
    }
    const x = clamp(event.clientX - drag.dx, EDGE, Math.max(EDGE, window.innerWidth - drag.w - EDGE))
    const y = clamp(event.clientY - drag.dy, EDGE, Math.max(EDGE, window.innerHeight - drag.h - EDGE))
    setPos({ x, y })
  }
  const endDrag = (): void => {
    dragRef.current = undefined
  }

  // Badge is fixed at pos (or the bottom-right corner before the first
  // measure); the panel anchors above it, right-aligned, clamped inside the
  // viewport.
  const baseX = pos?.x ?? window.innerWidth - EDGE - buttonSize.w
  const baseY = pos?.y ?? window.innerHeight - EDGE - buttonSize.h
  const panelStyle: CSSProperties = {
    position: 'fixed',
    zIndex: 1000,
    left: clamp(baseX + buttonSize.w - PANEL_WIDTH, EDGE, Math.max(EDGE, window.innerWidth - PANEL_WIDTH - EDGE)),
    top: clamp(baseY - PANEL_HEIGHT - EDGE, EDGE, Math.max(EDGE, window.innerHeight - PANEL_HEIGHT - EDGE)),
    width: PANEL_WIDTH,
    height: PANEL_HEIGHT,
    maxWidth: 'calc(100vw - 32px)',
    maxHeight: 'calc(100vh - 32px)',
    display: 'flex',
    flexDirection: 'column',
    borderRadius: 10,
    overflow: 'hidden',
    border: '1px solid rgba(128,128,128,.3)',
    background: '#ffffff',
    boxShadow: '0 8px 24px rgba(0,0,0,.18)',
    pointerEvents: 'auto',
  }
  const panelHeaderStyle: CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    padding: '8px 8px 8px 12px',
    background: '#f3f4f6',
    borderBottom: '1px solid rgba(128,128,128,.2)',
    flex: 'none',
  }
  const panelTitleStyle: CSSProperties = {
    font: '600 13px/1.4 system-ui, sans-serif',
    color: '#23272f',
  }
  const closeButtonStyle: CSSProperties = {
    font: '13px/1 system-ui, sans-serif',
    padding: '4px 8px',
    border: 'none',
    borderRadius: 6,
    background: 'transparent',
    color: '#5c6470',
    cursor: 'pointer',
  }
  const panelBodyStyle: CSSProperties = {
    flex: 1,
    minHeight: 0,
  }
  const badgeButtonStyle: CSSProperties = {
    position: 'fixed',
    left: pos?.x,
    top: pos?.y,
    right: pos ? undefined : EDGE,
    bottom: pos ? undefined : EDGE,
    zIndex: 1000,
    pointerEvents: 'auto',
    touchAction: 'none',
    userSelect: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    // Never let the fixed-position pill shrink below its content: with
    // `left` anchored, shrink-to-fit width = viewport remainder, which is
    // smaller than the label near the right edge and forces a wrap.
    width: 'max-content',
    whiteSpace: 'nowrap',
    font: '600 13px/1.4 system-ui, sans-serif',
    padding: '6px 12px',
    borderRadius: 999,
    border: 'none',
    background: 'linear-gradient(135deg, #7db3ff 0%, #2f6bff 100%)',
    color: '#ffffff',
    cursor: 'grab',
    boxShadow: '0 2px 10px rgba(47,107,255,.4)',
  }

  return createElement(Fragment, null,
    open && createElement('div', { style: panelStyle },
      createElement('div', { style: panelHeaderStyle },
        createElement('span', { style: panelTitleStyle }, '余额'),
        createElement('button', {
          type: 'button',
          onClick: () => setOpen(false),
          title: '关闭',
          style: closeButtonStyle,
        }, '✕')),
      createElement('div', { style: panelBodyStyle },
        createElement(Viewer))),
    createElement('button', {
      ref: attachButton,
      type: 'button',
      onClick: () => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false
          return
        }
        setOpen(!open)
      },
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      title: error ?? 'DeepSeek 账户余额（点击展开，按住可拖动）',
      style: badgeButtonStyle,
    },
      createElement('svg', {
        viewBox: '0 0 24 24',
        width: 14,
        height: 14,
        fill: 'currentColor',
        'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      },
        createElement('path', { d: WHALE_BODY }),
        createElement('circle', { cx: 6, cy: 12.2, r: 1.4, fill: '#ffffff' }),
        createElement('path', { d: WHALE_SPOUT, fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' })),
      error !== undefined ? `余额：${error}` : label),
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

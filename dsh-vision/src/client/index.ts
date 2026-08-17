/**
 * dsh-vision browser half: the Vision settings section.
 *
 * Registers ONE entry into the `settings.section` list slot (declared by
 * ui-settings, composed by the settings shell): a form that configures the
 * plugin's OWN OpenAI-compatible vision endpoint (base URL + model + API
 * key, fully independent from the providers configured in dsh), tunes the
 * context/output budget, and tests the drafted endpoint
 * through the Host's JSON routes. All reads and writes travel the plugin's
 * own `{prefix}/config` routes — the `dsh-vision` settings namespace is
 * intentionally not exposed through the standard settings RPCs, so the
 * section stays fully plugin-contained.
 *
 * Runtime imports resolve through the browser module table (react and the
 * snapshot-store engine stay external in the build); the `@deepseek-ai`
 * type-only imports below only contribute declaration merges and are erased
 * by tsdown.
 */
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: ctx.locale merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the settings.section SlotMap merge (ui-settings declares it).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { VisionSettingsSection, type VisionSectionInjected } from './VisionSettingsSection.tsx'
import { VisionSettingsStore } from './store.ts'
import { en, zh, type VisionKey } from './locales.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'settings.vision'

/** Required services (cordis fiber inject). */
export const inject = ['slots', 'locale']

/**
 * Register the Vision section once the `settings.section` declaration is on
 * the ledger. The section loads its snapshot lazily on first render.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-vision: copy dictionaries')

  const controller = new VisionSettingsStore()
  // Registration-time text (the nav label thunk) and the inject face share
  // one bound translate; copy freshness rides the locale revision.
  const t = ctx.locale.bind(NS) as VisionSectionInjected['t']
  const injected = (): VisionSectionInjected => ({ controller, t })

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'vision',
    order: 20,
    label: () => t('nav'),
    inject: injected,
  }, VisionSettingsSection))
}

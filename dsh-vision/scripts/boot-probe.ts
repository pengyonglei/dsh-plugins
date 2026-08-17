/**
 * Boot probe: mounts the plugin against REAL cordis services (llm registry,
 * settings-file provider, webserver) and probes the JSON routes over HTTP —
 * the same shape as the running profile, minus the GUI. Run with:
 *   pnpm --dir dsh-vision exec tsx scripts/boot-probe.ts
 * Dev-only; never bundled.
 */
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LlmRuntime } from '@deepseek-ai/dsh-llm'
import { WebServer } from '@deepseek-ai/dsh-host-webserver'
// Dev-only probe dependency: settings-file is not part of the plugin's
// dependency tree, so import the harness source directly (tsx resolves its
// imports from the harness node_modules).
// eslint-disable-next-line import/no-absolute-path
import { FileSettingsProvider } from 'file:///D:/workspace/AI/ai-agent/deepseek-harness/packages/settings/settings-file/src/index.ts'
import { apply, Config } from '../src/index.ts'

const dir = mkdtempSync(join(tmpdir(), 'dsh-vision-probe-'))
writeFileSync(join(dir, 'settings.yaml'), '')

const ctx = new Context()
// Surface cordis diagnostics (inject failures, effect errors) that a bare
// root context would otherwise swallow into the default logger.
ctx.logger.exporter({
  export(message) {
    console.log(`[${message.type}:${message.name}] ${message.args.map(String).join(' ')}`)
  },
})
new LlmRuntime(ctx)
new FileSettingsProvider(ctx, { path: join(dir, 'settings.yaml'), watch: false })
await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
const port = ctx.webServer.port
console.log(`probe listening on http://127.0.0.1:${port}`)

try {
  const fiber = ctx.plugin({ name: 'dsh-vision', inject: ['llm'], apply }, Config({}))
  await fiber
  console.log(`plugin applied; providers: ${ctx.llm.listProviders().map(p => p.id).join(', ')}; fiber state: ${String((fiber as { state?: unknown }).state)}`)
  // Comparison: mount balance-view the same way and probe its route.
  const { apply: applyBalance, Config: BalanceConfig } = await import('../../dsh-balance-view/src/index.ts')
  await ctx.plugin({ name: 'dsh-balance-view', apply: applyBalance }, BalanceConfig({}))
  for (const path of ['/dsh-vision/config', '/dsh-vision/key', '/balance-view/api']) {
    const res = await fetch(`http://127.0.0.1:${port}${path}`)
    console.log(path, '->', res.status, (await res.text()).slice(0, 120))
  }
} catch (error) {
  console.error('PROBE FAILED:', error)
} finally {
  try { await ctx.dispose() } catch { /* ignore */ }
  rmSync(dir, { recursive: true, force: true })
}
// The disposal above may keep an idle handle alive in some cordis versions;
// the probe's work is done either way.
process.exit(0)

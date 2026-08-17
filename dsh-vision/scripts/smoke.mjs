/**
 * Bundle smoke check: loads the BUILT lib/index.mjs exactly like a profile
 * does (bare @deepseek-ai imports resolve through this package's
 * node_modules), validates the bundle patch parses to the expected row, and
 * confirms the browser half is wrapped in the __ModuleLoader__ handoff.
 * Run from the dsh-vision directory: node scripts/smoke.mjs
 */
import { readFileSync } from 'node:fs'
import yaml from 'js-yaml'

function assert(condition, message) {
  if (!condition) throw new Error(`smoke failed: ${message}`)
  console.log(`ok: ${message}`)
}

const patch = yaml.load(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'))
assert(Array.isArray(patch) && patch[0]?.insert?.[0]?.id === 'dsh-vision', 'cordis.patch.yml inserts the dsh-vision row')

const mod = await import('../lib/index.mjs')
assert(mod.name === 'dsh-vision', 'built module exports the plugin name')
assert(Array.isArray(mod.inject) && mod.inject.includes('llm'), 'built module declares its llm dependency')
assert(typeof mod.apply === 'function', 'built module exports apply()')
assert(typeof mod.Config === 'function', 'built module exports the Config schema')

const filled = mod.Config({})
assert(
  !('mode' in filled) && !('families' in filled) && !('redirectDefaultModel' in filled),
  'built Config schema has no wrapper or mode settings',
)
assert(filled.visionBaseUrl === '' && filled.routePrefix === '/dsh-vision', 'built Config schema carries the endpoint and route defaults')
assert(filled.visionContextWindow === 128000 && filled.visionMaxTokens === 1024, 'built Config schema carries context and output defaults')
assert(typeof mod.installVisionMiddleware === 'function', 'built module exports the transparent middleware seam')

const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8').replace(/\s+/g, ' ')
assert(
  client.includes('window.__ModuleLoader__.load') && client.includes('id: "dsh-vision"'),
  'built client bundle wraps in the __ModuleLoader__ handoff',
)
console.log('smoke ok')

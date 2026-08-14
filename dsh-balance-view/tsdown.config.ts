import { fileURLToPath } from 'node:url'
import { defineConfig } from 'tsdown'

/**
 * Transpile the plugin entry to plain ESM without type checking and without
 * bundling the `@deepseek-ai/*` peers: the profile's node_modules fallback
 * resolves them at load time (see the bundle install docs in
 * docs/user/develop/basic/publish.md). Paths are config-relative so the build
 * works from any working directory (turtle-ui precedent).
 *
 * Second config: the browser half (`src/client/index.ts` -> `lib/client.js`),
 * a CJS bundle wrapped in `window.__ModuleLoader__.load({ id, factory })`
 * (mirror of the repo's packages/client/tsdown.client.ts preset). Runtime
 * imports resolve through the browser module table — react and the platform
 * `@deepseek-ai/*` packages stay external, everything else is inlined.
 * Type-only imports (the SlotMap declaration merges) are erased before
 * resolution.
 */

/**
 * The module specifiers the shell shares into the frozen browser module
 * table (mirror of PLATFORM_MODULES in packages/client/web/src/platform.ts).
 */
const PLATFORM_MODULES = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-web-react',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-attachment',
  '@deepseek-ai/dsh-client-schema-form',
]

/** The documented module-table exemption (runtime's snapshot-store engine). */
const RUNTIME_STORE_EXEMPTION = '@deepseek-ai/dsh-client-runtime/client'

/** Externals resolved from the loader module table. */
const CLIENT_EXTERNALS = [...PLATFORM_MODULES, RUNTIME_STORE_EXEMPTION]

/** Plugin id == package name, stamped into the __ModuleLoader__ handoff. */
const ID = 'dsh-balance-view'

export default defineConfig([
  {
    name: `${ID} (node half)`,
    entry: [fileURLToPath(new URL('./src/index.ts', import.meta.url))],
    outDir: fileURLToPath(new URL('./lib', import.meta.url)),
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    dts: false,
    clean: true,
    fixedExtension: true,
    deps: {
      neverBundle: [/^@deepseek-ai\//],
    },
  },
  {
    name: `${ID}/client (browser half)`,
    entry: { client: fileURLToPath(new URL('./src/client/index.ts', import.meta.url)) },
    outDir: fileURLToPath(new URL('./lib', import.meta.url)),
    format: 'cjs',
    platform: 'browser',
    target: 'es2024',
    dts: false,
    sourcemap: true,
    clean: false,
    external: CLIENT_EXTERNALS,
    define: {
      'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
    },
    // tsdown auto-externalizes package dependencies; anything NOT in the
    // module table must inline instead — a require() the table cannot answer
    // is a guaranteed runtime throw.
    noExternal: (id: string) => (CLIENT_EXTERNALS.includes(id) ? undefined : true),
    outputOptions: {
      entryFileNames: 'client.js',
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(ID)}, factory: (require) => {`,
      footer: 'return module.exports; } });',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  },
  {
    name: `${ID}/page (standalone viewer)`,
    entry: { viewer: fileURLToPath(new URL('./src/viewer/page.tsx', import.meta.url)) },
    // Build artifact lands in lib/page/ (NOT web/, which stays pure source);
    // scripts/copy-page.mjs copies the hand-written shell (index.html,
    // style.css) next to it so lib/page/ is the complete served static root.
    outDir: fileURLToPath(new URL('./lib', import.meta.url)),
    format: 'iife',
    platform: 'browser',
    target: 'es2024',
    dts: false,
    sourcemap: true,
    clean: false,
    define: {
      'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
    },
    // Standalone page bundle: no externals — react + react-dom (and its
    // scheduler dep) are inlined so the page works outside the shell's
    // module table. tsdown auto-externalizes package dependencies, so
    // alwaysBundle is required to override that.
    deps: {
      alwaysBundle: [/^react/, /^scheduler/],
    },
    outputOptions: {
      entryFileNames: 'page/viewer.js',
    },
  },
])

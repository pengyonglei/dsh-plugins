/**
 * Copy the hand-written page shell into the built static root.
 * tsdown emits web/viewer.js -> lib/page/viewer.js; the served root must
 * also contain index.html + style.css, which stay as hand-written sources in
 * web/. Run after tsdown (see package.json "build").
 */
import { cp, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const out = join(root, 'lib', 'page')
await mkdir(out, { recursive: true })
await cp(join(root, 'web', 'index.html'), join(out, 'index.html'))
await cp(join(root, 'web', 'style.css'), join(out, 'style.css'))
console.log('copied web/index.html + web/style.css -> lib/page/')

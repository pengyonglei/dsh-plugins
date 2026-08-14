/**
 * Copy the hand-written page shell into the built static root.
 * tsdown emits src/viewer/page.tsx -> lib/page/viewer.js; the served root
 * must also contain index.html + style.css, which stay as hand-written
 * sources in src/viewer/. Run after tsdown (see package.json "build").
 */
import { cp, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const out = join(root, 'lib', 'page')
await mkdir(out, { recursive: true })
await cp(join(root, 'src', 'viewer', 'index.html'), join(out, 'index.html'))
await cp(join(root, 'src', 'viewer', 'style.css'), join(out, 'style.css'))
console.log('copied src/viewer/index.html + src/viewer/style.css -> lib/page/')

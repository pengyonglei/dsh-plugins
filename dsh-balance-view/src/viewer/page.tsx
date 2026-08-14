/**
 * Standalone page mount: boots the shared {@link Viewer} into `#root` with a
 * page-local react copy. Built by tsdown into `lib/page/viewer.js` (IIFE,
 * react bundled in) and served by the Host half at `{routePrefix}/`; the
 * hand-written shell (`index.html` + `style.css` beside this file) is copied
 * there by scripts/copy-page.mjs.
 */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Viewer } from './Viewer.tsx'

const root = document.getElementById('root')
if (root === null) throw new Error('#root not found')
createRoot(root).render(createElement(Viewer))

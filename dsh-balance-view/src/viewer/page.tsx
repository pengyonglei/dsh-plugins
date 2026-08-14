/**
 * Standalone page mount: boots the shared {@link Viewer} into `#root` with a
 * page-local react copy. Built by tsdown into `web/viewer.js` (IIFE, react
 * bundled in) and served by the Host half at `{routePrefix}/`.
 */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Viewer } from './Viewer.tsx'

const root = document.getElementById('root')
if (root === null) throw new Error('#root not found')
createRoot(root).render(createElement(Viewer))

/**
 * The model-facing `describe_image` tool: describes a PNG/JPEG/WebP/GIF FILE
 * through the plugin's own configured vision endpoint, so a text-only model
 * can "look at" a file path directly — the file-path counterpart of the
 * `vision` tool, which only accepts attachment ids the session already
 * carries. The bytes are committed through the attachment service first (the
 * same lifecycle as a user-uploaded image) and the description is returned as
 * plain text, so nothing image-shaped reaches the text route.
 *
 * @module dsh-vision/file-tool
 */

import type { Context } from '@deepseek-ai/cordis'
import { AttachmentError } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView, ToolExecution } from '@deepseek-ai/dsh-tools'
import { visionModelLabel } from './config.ts'
import type { VisionToolDeps } from './tool.ts'

/** Extensions `describe_image` accepts; magic-byte validation at the attachment service stays authoritative. */
const IMAGE_EXTENSIONS: Readonly<Record<string, ImageMediaType>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

/** Parent traversal in either path makes a symlinked cwd's identity observable. */
const PARENT_PATH_SEGMENT = /(?:^|[\\/])\.\.(?:[\\/]|$)/

/** Lowercased extension of a path, without the dot. */
function extname(path: string): string {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  const base = slash === -1 ? path : path.slice(slash + 1)
  const dot = base.lastIndexOf('.')
  return dot === -1 ? '' : base.slice(dot).toLowerCase()
}

/** Final path segment. */
function basename(path: string): string {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return slash === -1 ? path : path.slice(slash + 1)
}

/**
 * The per-session working directory for path resolution: the calling agent's
 * session header cwd, omitted when parent traversal is involved.
 * @param exec - the tool-execution context.
 * @param requestedPath - the raw path being resolved.
 * @returns the session cwd, or undefined (the backend applies its own default).
 */
function sessionCwd(exec: ToolExecution, requestedPath: string): string | undefined {
  const cwd = exec.agent?.session.header.cwd
  if (cwd === undefined || PARENT_PATH_SEGMENT.test(cwd) || PARENT_PATH_SEGMENT.test(requestedPath)) return undefined
  return cwd
}

/**
 * Register the `describe_image` tool into the given context. Registration is
 * an effect: disposing the owning fiber unregisters the tool. The fs and
 * attachment services are optional reads at execution time, like the rest of
 * the plugin.
 * @param ctx - registration scope carrying the tools service.
 * @param deps - live config and vision-call access.
 */
export function applyFileVisionTool(ctx: Context, deps: VisionToolDeps): void {
  ctx.tools.register(defineTool({
    name: 'describe_image',
    description: [
      'Describe a PNG/JPEG/WebP/GIF file from the filesystem as detailed text',
      '(objects, layout, all visible text transcribed, charts, UI elements), so a text-only model can "see" the image',
      'and reason about it. Uses the vision endpoint configured in Settings → Vision.',
      'Pass an optional `question` to focus the description (e.g. "transcribe the error message").',
      'Returns the description as text; the image itself does not enter the model context.',
    ].join(' '),
    parameters: {
      file_path: {
        type: 'string',
        required: true,
        description: 'Path to the image file, resolved by the filesystem backend.',
      },
      question: {
        type: 'string',
        description: 'Optional focus question; omitted means "describe this image in detail".',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          model: { type: 'string', required: true },
          description: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.description }],
    },
    // Content-addressed attachment writes are idempotent and the description
    // call is read-only, so concurrent calls cannot conflict.
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const filePath = String(args.file_path ?? '')
      if (filePath.trim().length === 0) throw new Error('file_path must be a non-empty string')
      const mediaType = IMAGE_EXTENSIONS[extname(filePath)]
      if (mediaType === undefined) {
        throw new Error(`cannot describe "${filePath}": describe_image only accepts PNG/JPEG/WebP/GIF paths`)
      }
      const fs = ctx.get('fs')
      if (fs === undefined) {
        throw new Error(`cannot describe "${filePath}": no filesystem service is mounted`)
      }
      const attachments = ctx.get('attachments')
      if (attachments === undefined) {
        throw new Error(`cannot describe "${filePath}": no attachment service is mounted`)
      }
      if (!attachments.imageLimits.mediaTypes.includes(mediaType)) {
        throw new Error(`cannot describe "${filePath}": ${mediaType} images are not accepted by this deployment`)
      }
      const cwd = sessionCwd(exec, filePath)
      const target = await fs.resolve(filePath, cwd === undefined ? { signal: exec.signal } : { cwd, signal: exec.signal })
      const info = await fs.stat(target, exec.signal)
      if (info === undefined) throw new Error(`cannot describe "${target.displayPath}": not found`)
      if (info.type !== 'file') throw new Error(`cannot describe "${target.displayPath}": not a regular file`)
      // The tool result is one message carrying one image, so the per-message
      // aggregate bound applies beside the per-image bound.
      const byteCap = Math.min(attachments.imageLimits.maxImageBytes, attachments.imageLimits.maxMessageImageBytes)
      const data = await fs.readBytes(target, exec.signal, byteCap)
      // Persist before describing: the vision call resolves bytes through the
      // attachment service, exactly like the `vision` tool's session images.
      let ref: ImageAttachmentRef
      try {
        ref = await attachments.saveImage({ data, mediaType, name: basename(target.displayPath) })
      } catch (error: unknown) {
        if (!(error instanceof AttachmentError) || error.code !== 'IMAGE_TYPE_MISMATCH') throw error
        throw new Error(
          `cannot describe "${target.displayPath}": the ${extname(target.displayPath)} extension declares ${mediaType}, `
          + 'but the bytes use a different image format',
          { cause: error },
        )
      }
      const question = typeof args.question === 'string' && args.question.trim().length > 0
        ? args.question.trim()
        : undefined
      const config = deps.readConfig()
      const description = await deps.describe(ref, exec.signal, question)
      return { path: target.displayPath, model: visionModelLabel(config), description }
    },
    presentCall(args): GenericCallView {
      return {
        card: 'generic',
        title: `Describe image ${args.file_path}`,
        kind: 'read',
        locations: [{ path: args.file_path }],
      }
    },
  }))
}

/**
 * The model-facing `vision` tool: describes one session image through the
 * plugin's own configured vision endpoint (the same call shape automatic
 * uses).
 *
 * The image is identified by its durable attachment id — the same id the
 * bridge's placeholder text and a `read_image` result envelope name — and
 * resolved against the calling session's own derived log, so a model can
 * never read an image its session does not already carry. The byte-level
 * read happens through the attachment service before the endpoint call.
 *
 * @module dsh-vision/tool
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView } from '@deepseek-ai/dsh-tools'
import { VISION_TOOL_NAME, visionModelLabel } from './config.ts'
import type { Config } from './config.ts'
import { findImageRef } from './convert.ts'

/** Live configuration and vision-call access the tool body needs. */
export interface VisionToolDeps {
  /** Current validated config (settings section or composition entry). */
  readConfig: () => Config
  /** Describe one image through the configured vision endpoint (plugin-owned). */
  describe: (ref: ImageAttachmentRef, signal: AbortSignal | undefined, question?: string) => Promise<string>
}

/**
 * Register the `vision` tool into the given context. Registration is an
 * effect: disposing the owning fiber unregisters the tool. Mounted through an
 * optional inject so compositions without a tools service still load the
 * plugin (and keep the provider route).
 * @param ctx - registration scope carrying the tools service.
 * @param deps - live config and vision-call access.
 */
export function applyVisionTool(ctx: Context, deps: VisionToolDeps): void {
  ctx.tools.register(defineTool({
    name: VISION_TOOL_NAME,
    description: [
      'Inspect an image attachment from this session and return a textual description,',
      'so a text-only model can "look at" images.',
      '`attachment_id` is the id shown in an `[image ...]` marker or produced by `read_image`;',
      'never invent an id. Pass an optional `question` to focus the description',
      '(e.g. "transcribe the error message" or "what is the value in the third row").',
    ].join(' '),
    parameters: {
      attachment_id: {
        type: 'string',
        required: true,
        description: 'Attachment id of the image to inspect, exactly as shown in an [image ...] marker or a read_image result.',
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
          description: { type: 'string', required: true },
          model: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.description }],
    },
    // Read-only description calls over an id the session already carries:
    // parallel-safe.
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (args.attachment_id.trim().length === 0) {
        throw new Error('attachment_id must be a non-empty string')
      }
      const agent = exec.agent
      if (agent === undefined) {
        throw new Error('vision: no agent context; the vision tool only runs inside an agent turn')
      }
      // The session's own derived log is the authorization boundary: only an
      // id this session actually carries resolves. A disposed agent may
      // refuse the read; fail the call rather than guess.
      let ref: ImageAttachmentRef | undefined
      try {
        ref = findImageRef(agent.session.deriveMessages(), args.attachment_id)
      } catch (error: unknown) {
        throw new Error(
          `vision: could not read this session's log: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        )
      }
      if (ref === undefined) {
        throw new Error(
          `vision: no image with attachmentId "${args.attachment_id}" exists in this session;`
          + ' use the id shown in an [image ...] marker or produced by read_image',
        )
      }
      const config = deps.readConfig()
      const question = typeof args.question === 'string' && args.question.trim().length > 0
        ? args.question.trim()
        : undefined
      const description = await deps.describe(ref, exec.signal, question)
      return { description, model: visionModelLabel(config) }
    },
    presentCall(args): GenericCallView {
      return {
        card: 'generic',
        title: `Look at image ${args.attachment_id}`,
        kind: 'read',
      }
    },
  }))
}

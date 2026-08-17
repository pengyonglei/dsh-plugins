/**
 * Image-block conversion: the pure message-shape logic that turns core
 * `image` blocks (user uploads, `read_image` results) into text before a
 * text-only wire route serializes them.
 *
 * The walk mirrors the DeepSeek serializer's own reach — image blocks can sit
 * directly in message content or nested inside `tool-result` content — so
 * nothing an image-capable session produced can slip through as raw image
 * content. The replacement TEXT is supplied by the caller (a bridge), keeping
 * this module free of network and configuration concerns.
 *
 * @module dsh-vision/convert
 */

import { contentHasImage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'

/**
 * Produce the replacement text for one image block. May be async (an
 * auto-description call); must never mutate the reference.
 * @param ref - the durable image reference carried by the block.
 * @param signal - the request's abort signal; long replacements should stop promptly when it fires.
 * @returns the text block content that replaces the image block.
 */
export interface ImageReplacement {
  (ref: ImageAttachmentRef, signal: AbortSignal | undefined): Promise<string>
}

/**
 * Replace every image block in one content array with text, recursing into
 * nested tool-result content. Non-image blocks are reused as-is; nothing is
 * mutated (loop-built requests are deep-frozen).
 * @param blocks - one message's content blocks.
 * @param replace - the replacement-text supplier.
 * @param signal - forwarded to the supplier.
 * @returns the converted content array (a new array only when images existed).
 */
export async function convertBlocks(
  blocks: readonly ContentBlock[],
  replace: ImageReplacement,
  signal: AbortSignal | undefined,
): Promise<ContentBlock[]> {
  if (!contentHasImage(blocks)) return [...blocks]
  const out: ContentBlock[] = []
  for (const block of blocks) {
    if (block.type === 'image') {
      out.push({ type: 'text', text: await replace(block.attachment, signal) })
    } else if (block.type === 'tool-result') {
      out.push({ ...block, content: await convertBlocks(block.content, replace, signal) })
    } else {
      out.push(block)
    }
  }
  return out
}

/**
 * Convert every message of a request. Returns the SAME options object when no
 * message carries an image (the common fast path: zero overhead), otherwise a
 * new object whose messages were converted.
 * @param options - the fully assembled request.
 * @param replace - the replacement-text supplier.
 * @returns the request to send to the text-only wire route.
 */
export async function convertRequest(
  options: GenerateOptions,
  replace: ImageReplacement,
): Promise<GenerateOptions> {
  if (!options.messages.some(message => contentHasImage(message.content))) return options
  const messages = await Promise.all(options.messages.map(async (message) => ({
    ...message,
    content: await convertBlocks(message.content, replace, options.signal),
  })))
  return { ...options, messages }
}

/**
 * Replacement text for a successfully auto-described image: the description
 * plus the provenance the model needs to ask follow-up questions via the tool.
 * @param ref - the durable image reference.
 * @param model - the vision model that produced the description.
 * @param description - the description text.
 * @param toolName - the model-facing name of the vision tool.
 * @returns the model-facing replacement block text.
 */
export function visionDescription(
  ref: ImageAttachmentRef,
  model: string,
  description: string,
  toolName: string,
): string {
  const id = String(ref.attachmentId)
  const name = ref.name === undefined ? 'image' : `image "${ref.name}"`
  return `[${name} ${ref.width}x${ref.height}px (attachmentId "${id}", described by ${model}):\n`
    + `${description}\n`
    + `For more detail on this image, call the ${toolName} tool with attachment_id "${id}" and a question.]`
}

/**
 * Find one image reference by attachment id anywhere in a message list,
 * recursing into nested tool-result content — the same reach the session's
 * attachment authorization uses.
 * @param messages - derived messages of one session.
 * @param attachmentId - the id to look up.
 * @returns the durable reference, or undefined when the session does not carry it.
 */
export function findImageRef(
  messages: readonly { readonly content: readonly ContentBlock[] }[],
  attachmentId: string,
): ImageAttachmentRef | undefined {
  for (const message of messages) {
    const found = findRefInBlocks(message.content, attachmentId)
    if (found !== undefined) return found
  }
  return undefined
}

/** Recursive helper for {@link findImageRef}. */
function findRefInBlocks(
  blocks: readonly ContentBlock[],
  attachmentId: string,
): ImageAttachmentRef | undefined {
  for (const block of blocks) {
    if (block.type === 'image' && String(block.attachment.attachmentId) === attachmentId) {
      return block.attachment
    }
    if (block.type === 'tool-result') {
      const nested = findRefInBlocks(block.content, attachmentId)
      if (nested !== undefined) return nested
    }
  }
  return undefined
}

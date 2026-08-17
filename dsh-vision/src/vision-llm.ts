/**
 * Vision calls through the plugin's OWN OpenAI-compatible endpoint client —
 * the one and only vision source. The endpoint, model and API key are
 * configured independently on the Vision settings page (modlens-style): no
 * dsh provider is involved, so there is no registry dependency and no
 * recursion surface.
 *
 * @module dsh-vision/vision-llm
 */

import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'

/** The default system prompt: factual, complete, reusable by the text model. */
export const DEFAULT_VISION_SYSTEM_PROMPT = [
  'You are a precise image-description engine for a text-only LLM.',
  'Describe the image concretely and completely: objects, people, text (transcribe ALL visible text verbatim),',
  'layout, colors, UI elements, charts, code, and anything a reader needs to act on the image.',
  'Be factual; never invent content you cannot see. Use plain prose, no markdown headings.',
].join(' ')

/** One custom-endpoint description call's complete facts. */
export interface DescribeViaEndpointOptions {
  /** Endpoint base; `/chat/completions` is appended. */
  baseUrl: string
  /** Model id the endpoint accepts (must be image-capable there). */
  model: string
  /** Bearer API key for the endpoint. */
  apiKey: string
  /** System prompt for the vision model. */
  system: string
  /** Optional focus question; omitted means "describe this image in detail". */
  question?: string
  /** Output cap in tokens. */
  maxTokens: number
  /** Whole-request timeout in milliseconds. */
  timeoutMs: number
  /** The image's media type (bytes ride the durable reference's read). */
  mediaType: ImageAttachmentRef['mediaType']
  /** The image bytes. */
  data: Uint8Array
}

/** Wire-level message/body shapes for one chat-completions call. */
interface VisionWireMessage {
  role: 'system' | 'user'
  content: string | Array<
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }
  >
}

/** Raw response shapes tolerated by the parser. */
interface VisionWireResponse {
  choices?: Array<{ message?: { content?: unknown } }>
}

/** Resolve a base URL to the OpenAI-compatible chat-completions endpoint. */
export function endpointUrl(baseUrl: string): string {
  const normalized = baseUrl.replace(/\/+$/, '')
  return normalized.endsWith('/chat/completions') ? normalized : `${normalized}/chat/completions`
}

/**
 * Whether an endpoint base URL points at the local machine, where an API key
 * is normally not required (Ollama and friends ignore the header anyway).
 * @param baseUrl - the configured endpoint base URL.
 * @returns true for loopback hosts (localhost, 127.x, [::1]).
 */
export function isLoopbackEndpoint(baseUrl: string): boolean {
  return /^https?:\/\/(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:\/|$)/i.test(baseUrl.trim())
}

/**
 * Build the request body for one custom-endpoint description call. Exported
 * separately so verification can assert the wire shape without network access.
 * @param options - resolved request facts.
 * @returns the JSON body to POST to `{baseUrl}/chat/completions`.
 */
export function buildEndpointRequestBody(options: DescribeViaEndpointOptions): {
  model: string
  max_tokens: number
  messages: VisionWireMessage[]
} {
  const dataUrl = `data:${options.mediaType};base64,${Buffer.from(options.data).toString('base64')}`
  const messages: VisionWireMessage[] = []
  if (options.system.trim().length > 0) {
    messages.push({ role: 'system', content: options.system })
  }
  messages.push({
    role: 'user',
    content: [
      { type: 'text', text: options.question?.trim() || 'Describe this image in detail.' },
      { type: 'image_url', image_url: { url: dataUrl } },
    ],
  })
  return { model: options.model, max_tokens: options.maxTokens, messages }
}

/**
 * Describe one image through a raw OpenAI-compatible endpoint (the `custom`
 * vision source): no dsh provider involved. Throws a descriptive error on an
 * HTTP failure, a timeout, or a body the parser cannot map to text.
 * @param options - resolved request facts.
 * @param signal - optional caller cancellation, fused with the timeout.
 * @returns the joined description text.
 */
export async function describeImageViaEndpoint(
  options: DescribeViaEndpointOptions,
  signal?: AbortSignal,
): Promise<string> {
  const url = endpointUrl(options.baseUrl)
  const body = JSON.stringify(buildEndpointRequestBody(options))

  // Fuse the caller signal with a deadline without requiring AbortSignal.any.
  const controller = new AbortController()
  const onAbort = (): void => controller.abort(signal?.reason)
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(new Error('vision request timeout')), options.timeoutMs)

  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        ...options.apiKey.length > 0 ? { Authorization: `Bearer ${options.apiKey}` } : {},
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body,
      signal: controller.signal,
    })
  } catch (error: unknown) {
    if (signal?.aborted) throw new Error('vision request aborted', { cause: error })
    if (controller.signal.aborted) {
      throw new Error(`vision request timed out after ${options.timeoutMs}ms`, { cause: error })
    }
    throw new Error(`vision request to ${url} failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }

  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 300)
    throw new Error(`vision endpoint returned HTTP ${response.status}${detail.length > 0 ? `: ${detail}` : ''}`)
  }
  const parsed = (await response.json()) as VisionWireResponse
  const content = parsed.choices?.[0]?.message?.content
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
        .map((part) => {
          if (typeof part === 'string') return part
          if (typeof part === 'object' && part !== null) {
            const candidate = part as { type?: unknown; text?: unknown }
            if (candidate.type === 'text' && typeof candidate.text === 'string') return candidate.text
          }
          return ''
        })
        .join('')
      : ''
  const trimmed = text.trim()
  if (trimmed.length === 0) throw new Error('dsh-vision: the vision endpoint returned no text')
  return trimmed
}

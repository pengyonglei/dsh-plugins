/** Offline verification for conversion, transparent routing, endpoint wire, and settings. */

import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { VisionBridge } from '../bridge.ts'
import { Config } from '../config.ts'
import { convertRequest, findImageRef } from '../convert.ts'
import { augmentModelInfo, installVisionMiddleware } from '../index.ts'
import { testVisionEndpoint, visionConfigView, writeVisionConfig } from '../routes.ts'
import { buildEndpointRequestBody, describeImageViaEndpoint, endpointUrl } from '../vision-llm.ts'

let passed = 0
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
  passed += 1
}

const defaults = Config({})
assert(defaults.visionContextWindow === 128_000, 'context window has the documented default')
assert(defaults.visionMaxTokens === 1024, 'output token cap has the documented default')
assert(!('mode' in defaults), 'config exposes no conversion mode')
assert(!('families' in defaults), 'config exposes no wrapper discovery families')

const ref = {
  attachmentId: 'image-1',
  mediaType: 'image/png',
  width: 20,
  height: 10,
  bytes: 100,
  name: 'diagram.png',
} as unknown as ImageAttachmentRef
const nestedOptions = {
  provider: 'original-provider',
  model: 'original-model',
  messages: [{
    role: 'user',
    content: [{
      type: 'tool-result',
      toolCallId: 'call-1',
      toolName: 'read_image',
      content: [{ type: 'image', attachment: ref }],
    }],
  }],
} as unknown as GenerateOptions
Object.freeze(nestedOptions)
const converted = await convertRequest(nestedOptions, async image => `description:${image.attachmentId}`)
assert(converted !== nestedOptions, 'image conversion returns a request copy')
assert(converted.provider === 'original-provider' && converted.model === 'original-model', 'conversion preserves route identity')
assert(JSON.stringify(converted).includes('description:image-1'), 'conversion reaches nested tool results')
assert(JSON.stringify(nestedOptions).includes('"type":"image"'), 'conversion does not mutate the source request')
assert(findImageRef(nestedOptions.messages, 'image-1') === ref, 'tool follow-up resolves nested image references')

let describeCalls = 0
const bridge = new VisionBridge({
  readConfig: () => Config({ visionBaseUrl: 'https://vision.example/v1', visionModel: 'vl' }),
  describe: async () => { describeCalls += 1; return 'a blue diagram' },
  warn: () => {},
})
const first = await bridge.convert(nestedOptions)
const second = await bridge.convert(nestedOptions)
assert(!JSON.stringify(first).includes('"type":"image"'), 'bridge removes images from the text-only wire')
assert(JSON.stringify(first).includes('a blue diagram'), 'bridge inserts the vision description')
assert(describeCalls === 1, 'bridge caches a description by endpoint/model/attachment')
assert(JSON.stringify(second).includes('a blue diagram'), 'cached descriptions remain usable')

let warned = false
const failing = new VisionBridge({
  readConfig: () => Config({ visionBaseUrl: 'https://vision.example/v1', visionModel: 'vl' }),
  describe: async () => { throw new Error('endpoint down') },
  warn: () => { warned = true },
})
let surfaced = false
try { await failing.convert(nestedOptions) } catch (error) { surfaced = String(error).includes('endpoint down') }
assert(warned && surfaced, 'automatic vision failures are logged and surfaced')

const nativeInfo = {
  provider: 'native', id: 'vl', inputModalities: ['text', 'image'],
} as LlmResolvedModelInfo
const textInfo = {
  provider: 'text', id: 'chat', inputModalities: ['text'], context: 100_000,
} as LlmResolvedModelInfo
assert(augmentModelInfo(nativeInfo) === nativeInfo, 'native vision metadata stays untouched')
const augmented = augmentModelInfo(textInfo)
assert(augmented.provider === 'text' && augmented.id === 'chat', 'capability augmentation preserves exact identity')
assert(augmented.context === 100_000 && augmented.inputModalities?.includes('image'), 'augmentation preserves metadata and admits images')

const streamCalls: GenerateOptions[] = []
const resolveCalls: string[] = []
const fakeLlm = {
  async resolveModelInfo(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    resolveCalls.push(`${provider}/${model}`)
    return provider === 'native'
      ? { ...nativeInfo, id: model }
      : { ...textInfo, provider, id: model }
  },
  stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    streamCalls.push(options)
    return (async function* () { yield { type: 'finish', reason: 'stop' } as StreamChunk })()
  },
}
const originalResolve = fakeLlm.resolveModelInfo
const originalStream = fakeLlm.stream
let cleanup: (() => void) | undefined
const fakeContext = {
  llm: fakeLlm,
  effect(callback: () => (() => void)) { cleanup = callback() },
} as unknown as Context
let middlewareConversions = 0
installVisionMiddleware(fakeContext, {
  async convert(options) {
    middlewareConversions += 1
    return { ...options, messages: [] }
  },
})

const publiclyResolved = await fakeLlm.resolveModelInfo('text', 'chat')
assert(publiclyResolved.provider === 'text' && publiclyResolved.inputModalities?.includes('image'), 'public resolver admits uploads on the original route')

const plain = { provider: 'text', model: 'chat', messages: [] } as unknown as GenerateOptions
for await (const _ of fakeLlm.stream(plain)) { /* consume */ }
assert(middlewareConversions === 0 && streamCalls[0] === plain, 'requests without images use the original stream fast path')

const textImage = { ...nestedOptions, provider: 'text', model: 'chat' } as GenerateOptions
for await (const _ of fakeLlm.stream(textImage)) { /* consume */ }
assert(middlewareConversions === 1, 'a text-only image request is converted automatically')
assert(streamCalls[1].provider === 'text' && streamCalls[1].model === 'chat', 'background conversion keeps original provider/model')
assert(streamCalls[1].messages.length === 0, 'the converted request reaches the original stream once')

const nativeImage = { ...nestedOptions, provider: 'native', model: 'vl' } as GenerateOptions
for await (const _ of fakeLlm.stream(nativeImage)) { /* consume */ }
assert(middlewareConversions === 1 && streamCalls[2] === nativeImage, 'native vision receives the original image request')
assert(resolveCalls.includes('text/chat') && resolveCalls.includes('native/vl'), 'native capability is checked against the owning adapter')
cleanup?.()
assert(fakeLlm.resolveModelInfo === originalResolve && fakeLlm.stream === originalStream, 'middleware cleanup restores the LLM service')
assert(!('registerAdapter' in fakeLlm), 'transparent middleware needs no wrapper adapter registration')

assert(endpointUrl('https://vision.example/v1/') === 'https://vision.example/v1/chat/completions', 'endpoint URL appends chat/completions once')
assert(endpointUrl('https://vision.example/v1/chat/completions') === 'https://vision.example/v1/chat/completions', 'complete endpoint URL is preserved')
const wire = buildEndpointRequestBody({
  model: 'vl', system: 'describe', question: 'what?', maxTokens: 321,
  mediaType: 'image/png', data: Uint8Array.from([1, 2, 3]),
})
assert(wire.model === 'vl' && wire.max_tokens === 321, 'OpenAI-compatible wire carries model and max_tokens')
assert(JSON.stringify(wire).includes('data:image/png;base64,AQID'), 'wire embeds the image as a data URL')

const priorFetch = globalThis.fetch
let requestBody = ''
globalThis.fetch = async (_input, init) => {
  requestBody = String(init?.body ?? '')
  return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}
try {
  const reply = await describeImageViaEndpoint({
    baseUrl: 'https://vision.example/v1', model: 'vl', apiKey: 'secret',
    system: 'describe', maxTokens: 50, timeoutMs: 1000,
    mediaType: 'image/png', data: Uint8Array.from([1]),
  })
  assert(reply === 'OK', 'endpoint client reads an OpenAI-compatible reply')
  assert(JSON.parse(requestBody).max_tokens === 50, 'endpoint client sends the configured output cap')

  const testReply = await testVisionEndpoint({ get: () => undefined } as unknown as Context, defaults, {
    baseUrl: 'https://vision.example/v1', model: 'vl', apiKey: 'draft-key',
    contextWindow: 4096, maxTokens: 256, timeoutMs: 2000,
  })
  assert(testReply === 'OK' && JSON.parse(requestBody).max_tokens === 64, 'connection test uses draft budgets and caps its sample output')
} finally {
  globalThis.fetch = priorFetch
}

let badBudget = false
try {
  await testVisionEndpoint({ get: () => undefined } as unknown as Context, defaults, {
    baseUrl: 'https://vision.example/v1', model: 'vl', apiKey: 'draft-key',
    contextWindow: 100, maxTokens: 101, timeoutMs: 1000,
  })
} catch (error) { badBudget = String(error).includes('cannot exceed') }
assert(badBudget, 'connection test rejects output tokens above context')

const projected = visionConfigView(Config({
  visionBaseUrl: 'https://vision.example/v1', visionModel: 'vl',
  visionContextWindow: 65_536, visionMaxTokens: 2048, visionTimeoutMs: 30_000,
}))
assert(projected.visionContextWindow === 65_536 && projected.visionMaxTokens === 2048, 'config view returns every editable non-secret field')
assert(!('visionApiKeyEnv' in projected) && !('mode' in projected), 'config view exposes neither credential reference nor mode')

let mutation: unknown
const settingsContext = {
  get(name: string) {
    if (name !== 'settings') return undefined
    return {
      mutate: async (_ns: unknown, ops: unknown, revision: unknown) => { mutation = { ops, revision } },
    }
  },
} as unknown as Context
const validWrite = await writeVisionConfig(settingsContext, defaults, {
  visionBaseUrl: 'https://vision.example/v1',
  visionModel: 'vl',
  visionContextWindow: 4096,
  visionMaxTokens: 512,
  visionTimeoutMs: 1000,
}, 7)
assert(validWrite.ok && JSON.stringify(mutation).includes('visionContextWindow'), 'settings write persists all allowed fields with revision')
const modeWrite = await writeVisionConfig(settingsContext, defaults, { mode: 'tool' })
assert(!modeWrite.ok && modeWrite.code === 'rejected', 'settings route rejects removed mode fields')
const overBudgetWrite = await writeVisionConfig(settingsContext, defaults, {
  visionContextWindow: 100,
  visionMaxTokens: 101,
})
assert(!overBudgetWrite.ok && overBudgetWrite.code === 'rejected', 'settings route rejects output tokens above context')

console.log(`dsh-vision verification passed: ${passed} assertions`)

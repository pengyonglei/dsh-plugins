/**
 * Copy for the Vision settings section. The namespace key is declared here,
 * beside the dictionaries, the way ui-settings-models declares
 * `settings.models`.
 * @module dsh-vision/client/locales
 */

export const en = {
  nav: 'Vision',
  title: 'Vision engine',
  intro: 'Configure the independent OpenAI-compatible vision endpoint used automatically when the selected model cannot read an image itself.',
  baseUrl: 'Endpoint base URL',
  baseUrlPlaceholder: 'https://… (OpenAI-compatible, /chat/completions appended)',
  model: 'Model',
  modelPlaceholder: 'Vision model id, e.g. qwen-vl-max',
  apiKey: 'API key',
  apiKeyStored: 'A key is stored for this endpoint.',
  apiKeyUnset: 'No key stored yet.',
  apiKeySaving: 'Saving key…',
  keyError: 'Key save failed:',
  contextWindow: 'Context window (tokens)',
  timeout: 'Vision timeout (ms)',
  maxTokens: 'Max description tokens',
  save: 'Save',
  saving: 'Saving…',
  saved: 'Saved.',
  conflict: 'Settings changed elsewhere — please try again.',
  saveError: 'Save failed:',
  test: 'Test connection',
  testing: 'Testing…',
  testOk: 'Connection works. Sample reply:',
  testFailed: 'Test failed:',
  readOnly: 'The settings store is read-only; changes cannot be saved here.',
  invalidNumber: 'Enter positive integers; output tokens cannot exceed the context window.',
  keyHint: 'The key is stored in the credentials store (reference VISION_API_KEY) and never shown again.',
  sessionHint: 'Keep using your original provider and model. Native vision models receive the image directly; for text-only models dsh-vision describes it automatically in the background.',
} as const

export const zh = {
  nav: '视觉理解',
  title: '视觉引擎',
  intro: '配置独立的 OpenAI 兼容视觉端点；当前模型不能直接看图时，dsh-vision 会在后台自动调用它。',
  baseUrl: '端点地址',
  baseUrlPlaceholder: 'https://…（OpenAI 兼容，自动拼 /chat/completions）',
  model: '模型',
  modelPlaceholder: '视觉模型 id，例如 qwen-vl-max',
  apiKey: 'API 密钥',
  apiKeyStored: '该端点已保存密钥。',
  apiKeyUnset: '尚未保存密钥。',
  apiKeySaving: '密钥保存中…',
  keyError: '密钥保存失败：',
  contextWindow: '上下文大小（token）',
  timeout: '视觉请求超时（毫秒）',
  maxTokens: '描述输出上限（token）',
  save: '保存',
  saving: '保存中…',
  saved: '已保存。',
  conflict: '设置已被其他页面修改——请重试。',
  saveError: '保存失败：',
  test: '测试连接',
  testing: '测试中…',
  testOk: '连接正常。示例回复：',
  testFailed: '测试失败：',
  readOnly: '设置存储为只读，无法在此保存修改。',
  invalidNumber: '请输入正整数，且输出 token 数不能超过上下文大小。',
  keyHint: '密钥写入凭据存储（引用名 VISION_API_KEY），保存后不再回显。',
  sessionHint: '继续使用原来的 provider 和模型即可。原生视觉模型会直接收到图片；纯文本模型则由 dsh-vision 在后台自动生成图片描述。',
} as const

export type VisionKey = keyof typeof en

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The Vision settings section copy. */
    'settings.vision': VisionKey
  }
}

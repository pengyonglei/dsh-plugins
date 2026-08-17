
## 现状：图像管线已经存在，缺的是"文本模型侧"的翻译层

DSH 本身已经支持图像进模型上下文，只是当前文本模型路由（`llm-deepseek`）会显式拒绝：

- **图像类型已内建**：`ImageBlock` + 持久化的 `ImageAttachmentRef`（`packages/llm/llm/src/types.ts`），配套 `attachment` 服务（`saveImage`/`readImage`，含媒体类型与大小限制）。
- **图像已经能进上下文**：`dsh-tool-fs` 的 `read_image` 工具（`packages/fs/tool-fs/src/read-image.ts`）把图片文件落盘到 attachment 服务，然后以 image block 形式进入后续请求。
- **文本模型被拦在三处**：
    1. `llm-deepseek` 序列化时 `assertTextOnly` 直接抛 `UNSUPPORTED_CONTENT`（`serialize.ts:64`）；
    2. 宿主 `prompt` RPC 准入检查：当前路由模型没声明 `inputModalities` 含 `image` 就拒绝用户消息（`packages/host/apiproxy/src/api-proxy.ts:2482`）；
    3. `read_image` 自己的路由能力门禁 `assertImageCapableRoute`。
- **对照实现**：`llm-pi-ai` 适配器已经能原生携带图像（`adapter.ts:302`、`context.ts:39`），只要模型声明 `input.includes('image')`。

所以"让文本模型看懂图"的本质是：**把图像翻译成文本（描述/OCR/结构化信息），再把翻译结果作为模型可见内容交给文本模型**。翻译器本身需要一个真正的视觉后端（DeepSeek-VL 类模型、OpenAI 兼容视觉 API、或本地 OCR/字幕模型）。

## 四种实现思路

### 1. 工具桥接（推荐首选）— 做一个 `describe_image` 工具

完全复用 `read_image` 的骨架，但输出改为**文本**而不是 image block：

- 注册 `ctx.tools.register(defineTool({...}))`（`docs/cookbook/adding-a-tool.md` 的公开扩展点，零核心改动）。
- execute 流程：解析路径/attachment → `attachments.readImage` 取字节 → 调视觉后端生成详细描述（含 OCR 文本、布局、图表要点）→ 返回文本 tool result。
- 文本模型通过工具调用来"看图"，在描述之上推理。模型可见内容就是描述本身，天然满足仓库的 **Model-visible ⟺ logged** 不变量——描述作为 `tool/result` 事件持久化，重放也能还原，不会污染 session log。
- 变体：本地离线版用 `subprocess` 能力跑 tesseract（OCR）或 BLIP（字幕），无需外部 API；URL 版则补一个"按 URL 取图 → attachment"的前置步骤（现有 `web_fetch` 不处理 `image/*`，需要扩展）。
- 代价：模型必须"知道"去调用它（工具 schema 会自动进 system prompt），属于"模型主动看图"而非"透明看图"。

### 2. 适配器桥接 — 让路由本身声明图像能力

按 `docs/cookbook/adding-an-llm-adapter.md` 写一个新 provider/adapter（比如 provider `vision-proxy`），在 `resolveModel()` 里声明 `inputModalities: ['image']`，并在 `stream()` 内部把 image block 翻译成文本后转发给上游文本模型。

- 好处：**能力声明是全局开关**——一旦路由声明了 `image`，上面的三个拦截点（宿主准入、`read_image` 门禁、适配器序列化）全部放行，用户可以直接粘贴图片、`read_image` 也能用，体验最"原生"。
- 代价：完整实现一个适配器（wire 序列化、SSE、chunk 翻译）工作量最大；务实路径是包一层 `llm-pi-ai`（它已原生支持图像），或者只做"检测到 image block → 调视觉后端 → 替换为文本"的薄翻译层再走既有文本上游。

### 3. 请求瀑布拦截 — 透明改写（可行但有摩擦）

在 `llm/stream` 瀑布上拦截 `GenerateOptions`，把 `messages` 里的 image block 换成描述后 `next()` 放行。需要注意两点：

- 宿主准入在 RPC 边界就拒绝了带图用户消息（思路 1 之前那个检查），纯瀑布拦截覆盖不到"用户贴图"这条路径——要么配合思路 2 声明路由能力，要么只处理 `read_image` 产生的图像。
- 改写后的描述必须补一条 session event（如 plugin 来源的用户消息或 tool result），否则违反 Model-visible ⟺ logged。

### 4. 混合路由 — 自动换模型

按请求内容选路由：消息里含图就自动切到声明 `image` 能力的视觉模型，纯文本仍走文本模型。这是路由层策略，通常与思路 2 的适配器配合使用，而不是独立方案。

## 建议

先做思路 1（`describe_image` 工具）：改动面最小、完全落在文档化的工具扩展点上、不碰适配器和 agent-loop，且描述作为持久化 tool result 天然满足日志不变量。等工具形态验证了，再按需升级到思路 2 换取"用户直接贴图"的原生体验。

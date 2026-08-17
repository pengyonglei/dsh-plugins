# dsh-vision

给 DeepSeek 等纯文本模型透明补充视觉理解能力的 dsh 插件。

## 效果展示

### 配置页：dsh Web 设置 → 视觉理解

![视觉理解配置](docs/视觉理解配置.png)

在设置页填写独立的 OpenAI 兼容视觉端点（上图为本地 Ollama：端点 `http://localhost:11434/v1`、模型 `qwen3.8:latest`）。API 密钥写入凭据存储，保存后只显示「已配置」不回显明文；底部「测试连接」可用当前草稿值即时验证（不会自动保存）。

### 执行效果：文本模型"看懂"图片

![视觉执行效果](docs/视觉执行效果.png)

用户直接上传一张插画并提问「分析一下这个图片的含义」——`dsh-vision` 在后台调用视觉端点把图片翻译成详细文字描述，再交给原 DeepSeek 文本模型，模型照常作答（逐元素解读画面含义）。全程对用户透明：界面里仍是原来的模型与对话，图片上传、`read_image` 照常可用，图片字节本身不会发给文本模型。

## 快速开始

```bash
# 1. 安装依赖并构建
pnpm install
pnpm --filter dsh-vision build

# 2. 挂载到目标 profile
dsh plugin --profile <profile> add ./dsh-vision

# 3. 启动 dsh Web，进入 设置 → 视觉理解 配置端点 / 模型 / 密钥，保存后点「测试连接」
pnpm dsh web
```

使用：对话里直接上传图片提问即可；也可让模型调用 `vision` / `describe_image` 工具按需"看图"（见下）。

## 工作方式

插件不会注册额外的 provider/model，也不会修改默认模型。用户始终选择并看到原来的 provider 和模型：

- 请求不含图片：直接走原模型，无额外调用。
- 原模型声明支持图片：图片原样交给原模型。
- 原模型不支持图片或未声明图片能力：dsh-vision 在后台调用独立配置的 OpenAI 兼容视觉端点，把图片块替换成带来源信息的文字描述，再交给原模型。

插件同时增强原模型的图片准入元数据，因此 Web 页面上传图片和 `read_image` 都可以继续使用；转换只改变本次发往模型的请求副本，持久化会话中的原始图片不会被替换。相同端点、模型和附件的描述会在进程内缓存。

视觉端点失败时，请求会明确失败，不会让纯文本模型在没有看懂图片的情况下继续回答。插件还提供两个可选工具：`vision`（针对会话内已有图片的 attachment id 追问细节）和 `describe_image`（按文件路径描述任意 PNG/JPEG/WebP/GIF 图片，同样支持聚焦问题）。

## 配置

安装并启用插件后，在 dsh Web 的 **设置 → 视觉理解** 页面配置：

| 字段 | 默认值 | 说明 |
|---|---:|---|
| 端点地址 | 空 | OpenAI 兼容 base URL；自动拼接 `/chat/completions` |
| 模型 | 空 | 视觉模型 ID |
| API Key | 空 | 写入凭据存储，保存后只显示“已配置”，不会回显明文 |
| 上下文大小 | `128000` | 视觉模型的上下文容量（token），用于配置校验和预算说明，不作为非标准字段发给端点 |
| 输出 token 数 | `1024` | 作为 OpenAI 兼容请求的 `max_tokens` |
| 请求超时 | `120000` | 单次视觉请求超时，单位毫秒 |

除 API Key 外，所有保存字段都会从 Host 的有效配置重新读取并正常回显。输出 token 数不能超过上下文大小。页面上的“测试连接”使用当前草稿值，但不会自动保存。

组合层还支持以下高级字段：

| 字段 | 默认值 | 说明 |
|---|---:|---|
| `routePrefix` | `/dsh-vision` | 设置页 JSON API 前缀 |
| `visionApiKeyEnv` | `VISION_API_KEY` | 凭据引用名，也可从启动环境读取 |
| `visionSystemPrompt` | 内置提示词 | 生成完整、客观、可复用图片描述的系统提示词 |

## 可选工具

除自动转换外，插件还注册两个可选的模型工具，让文本模型按需"看图"（都复用「设置 → 视觉理解」里配置的同一个视觉端点，描述结果带来源模型信息，以纯文本进入模型上下文）：

| 工具 | 必填参数 | 可选参数 | 用途 |
| --- | --- | --- | --- |
| `vision` | `attachment_id` | `question` | 针对**会话内已有图片**的附件 id 追问细节；id 与 `[image ...]` 标记 / `read_image` 返回的一致，模型只能读本会话已携带的图片 |
| `describe_image` | `file_path` | `question` | 按**文件路径**描述任意 PNG/JPEG/WebP/GIF 图片（经附件服务落盘后走同一套描述流程），支持聚焦问题，如 `"transcribe the error message"` |

示例（模型侧调用形态）：

```
vision(attachment_id="sha256:...", question="transcribe the error message")
describe_image(file_path="C:/tmp/截图.png", question="what is the value in the third row")
```

## 安装与开发

```bash
pnpm install
pnpm --filter dsh-vision build
dsh plugin --profile <profile> add ./dsh-vision
```

开发时也可通过 `cordis.yml` 直接挂载源码；其中 Windows `file://` 地址需要按本机路径调整。

验证：

```bash
pnpm --filter dsh-vision verify
pnpm --filter dsh-vision build
```

## 实现边界

dsh 当前没有 adapter 分发前的公开请求转换中间件。插件因此在自己的 Cordis 生命周期内装饰 `llm.resolveModelInfo`、`llm.prepareCall` 和 `llm.stream` 三个统一入口：前者仅补充图片准入能力，`prepareCall`/`stream` 决定原生直传或后台转换（agent loop 的主路径是 `prepareCall().stream()`，直接调用者走 `stream()`）。卸载时会恢复原方法；不会写入 adapter 注册表，也不会生成 `(dsh-vision)` 路由。

## 常见问题

- **视觉端点失败时请求直接失败** — 这是有意的：不让纯文本模型在没看懂图的情况下继续瞎答。请检查端点地址、模型名、API 密钥与「请求超时」（默认 120s）。
- **本地 Ollama 需要配密钥吗** — 不需要。回环地址（`localhost` / `127.x` / `[::1]`）自动跳过密钥校验；**远端**端点必须配置密钥，否则请求报错。
- **怎么确认图片真的被转换了** — 转换只发生在当前模型未声明图片能力时；描述会以带来源信息的文本块进入请求，轨迹/会话日志中可见，且进程内会缓存相同端点、模型与附件的描述结果。
- **为什么有时图片原样发给模型** — 当原模型自身声明支持图片（`inputModalities` 含 `image`）时，dsh-vision 不做任何转换，图片原样直传。
- **Web 页面能直接粘贴图片吗** — 能。插件增强了原模型的图片准入元数据，页面上传图片与 `read_image` 照常可用；转换只改变本次发往模型的请求副本，持久化会话中的原始图片不会被替换。

## 相关文档

- `docs/prd.md` — 设计文档：现状分析（文本模型三处拦截点）、四种实现思路对比与选型建议（工具桥接 → 适配器桥接 → 请求瀑布拦截 → 混合路由）。
- `docs/视觉理解配置.png` / `docs/视觉执行效果.png` — 效果截图（见上文「效果展示」）。

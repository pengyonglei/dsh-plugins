# dsh-vision

给 DeepSeek 等纯文本模型透明补充视觉理解能力的 dsh 插件。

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

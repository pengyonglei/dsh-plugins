# dsh-balance-view — DeepSeek 余额查看器（双半侧 dsh bundle）

一个可安装的 [dsh](https://github.com/deepseek-harness/deepseek-harness) 插件包，把 DeepSeek 账户余额带进 GUI：

- **独立查看器页面** — `GET {routePrefix}/`，完整自包含的余额页（余额 JSON + 状态 + 更新时间，自动轮询）
- **GUI 悬浮徽章** — 右下角余额胶囊按钮（蓝色渐变 + 鲸鱼图标），实时显示余额；点击弹出内嵌面板，按住可随意拖动，右上角 `✕` 关闭；60s 轮询一次
- **密钥不进浏览器** — 余额请求只在 Host 半侧发起，浏览器只拿到结果 JSON

---

## 效果展示

| GUI 右下角悬浮徽章 | 点击徽章弹出的余额面板 |
| --- | --- |
| ![悬浮徽章](docs/按钮.png) | ![余额面板](docs/浮窗.png) |

- **左图 · 悬浮徽章**：蓝色渐变胶囊按钮 + 钱包图标，实时显示账户总余额（图中 ¥78.32），每 60s 自动轮询刷新；鼠标按住可随意拖动位置。
- **右图 · 余额面板**：点击徽章弹出（标题栏 + `✕` 关闭），展示账户状态（可用/不可用）、各币种余额明细（赠金余额、充值余额）与更新时间，面板内可手动「刷新」。
- 同一份 UI 也以**独立查看器页**存在：浏览器直接打开 `GET {routePrefix}/`（默认 `http://127.0.0.1:3080/balance-monitor/`）即可看到同样的效果。

> 截图中的金额与时间为演示数据；实际数据来自 DeepSeek 余额 API（`{baseUrl}/user/balance`），密钥只存在于 Host 半侧。

---

## 快速开始

给已有 dsh 环境装上并看到余额，三步：

```sh
# 1. 安装插件（tarball 方式；link:/npm/GitHub 见「部署」）
pnpm dsh plugin --profile web add ./dsh-balance-view-0.1.0.tgz

# 2. 准备 DeepSeek API 密钥（二选一）
export DEEPSEEK_API_KEY=sk-...                                  # 环境变量
echo 'DEEPSEEK_API_KEY: sk-...' >> ~/.dsh/.credentials.yaml     # 凭据文件（插件优先读它）

# 3. 启动 dsh Web
pnpm dsh web
```

启动后：

- GUI 右下角出现「余额：¥xx.xx」悬浮徽章，点击弹出详情面板；
- 浏览器访问 `http://127.0.0.1:3080/balance-monitor/` 打开独立查看器页；
- 未配置密钥时徽章显示「余额：HTTP 500」、页面返回 `missing DEEPSEEK_API_KEY`——这是设计行为（见「安全模型」），不会显示假余额。

---

## 整体架构

插件由**两个半侧**组成，共享**一个 React UI 源**，经 tsdown 产出**三个构建产物**：

```
┌───────────────────────────── dsh 主机（Node 进程） ─────────────────────────────┐
│                                                                                 │
│  Host 半侧 (src/index.ts → lib/index.mjs)                                       │
│  ┌─────────────────────────────────────────────┐                                │
│  │ 注册到 GUI webserver 的两条同源路由:           │                                │
│  │  GET {prefix}/api   → 余额 JSON(实时抓取)      │  ── Bearer 密钥 ──▶ DeepSeek API │
│  │  GET {prefix}/*     → 静态服务 lib/page/      │                                │
│  └─────────────────────────────────────────────┘                                │
│           ▲ JSON / 静态资源                              ▲ 浏览器模块表(react 等)    │
└───────────┼──────────────────────────────────────┼──────────────────────────────┘
            │                                      │
┌───────────┴────────── 浏览器(GUI 壳) ────────────┴──────────────────────────────┐
│  Client 半侧 (src/client/index.ts → lib/client.js)                               │
│  shell.overlay 列表槽注册「余额徽章」                                               │
│   ┌─────────────┐  点击    ┌──────────────────────┐                              │
│   │ 余额:¥106.15 │ ──────▶ │ 面板(340×420)          │                              │
│   │ (可拖动)     │ ◀────── │ 标题栏 + ✕ 关闭         │                              │
│   └─────────────┘  轮询    │ └──────────────────┐   │                              │
│   60s /balance-monitor/api │  共享 Viewer 组件    │   │                              │
│                           │  (src/viewer/Viewer.tsx)│                             │
│                           └──────────────────────┘                              │
│  独立页:GET /balance-monitor/ → lib/page/viewer.js(IIFE,react 内联)同样渲染 Viewer │
└──────────────────────────────────────────────────────────────────────────────────┘
```

### 三个构建产物（`pnpm run build` → `lib/`）

| 产物 | 来源 | 格式 | 用途 |
| --- | --- | --- | --- |
| `lib/index.mjs` | `src/index.ts` | Node ESM（`@deepseek-ai/*` 保持外部） | 包入口 `main`，Host 半侧 |
| `lib/client.js` | `src/client/index.ts` | CJS，`__ModuleLoader__.load()` 包装 | `exports["./client"]`，浏览器模块表加载 |
| `lib/page/viewer.js` | `src/viewer/page.tsx` | IIFE（react/react-dom 内联） | 独立页 bundle，随 `lib/page/` 静态伺服 |

### 数据流

1. 安装后 profile 的 `dsh.profile.bundles` 列出本包 → 启动时应用 `cordis.patch.yml` 配置层 → Host 半侧注册两条路由
2. 浏览器徽章轮询 `GET /balance-monitor/api` → Host 半侧经 credentials 服务（`~/.dsh/.credentials.yaml`）或环境变量取密钥 → 请求 `https://api.deepseek.com/user/balance` → 校验并归一化后返回 JSON
3. 徽章/独立页渲染共享的 `Viewer` 组件（30s 自轮询 + 手动刷新）

### 安全模型

API 密钥只在 Host 半侧的 Node 进程中存在：浏览器任何代码（徽章、页面）都只访问同源 JSON 路由，永远拿不到密钥本身。密钥缺失时 API 路由返回 `500 {error: missing DEEPSEEK_API_KEY}`，前端显示「余额：HTTP 500」而不是假余额。

---

## 目录结构

```
dsh-balance-view/
├── src/
│   ├── index.ts          # Host 半侧:余额请求 + 路由注册(唯一入口)
│   ├── client/index.ts   # Client 半侧:shell.overlay 悬浮徽章(可拖动 + 面板 + ✕)
│   ├── viewer/
│   │   ├── Viewer.tsx    # 共享查看器 UI(单一 React 实现,双挂载)
│   │   ├── page.tsx      # 独立页挂载入口(→ lib/page/viewer.js)
│   │   ├── index.html    # 独立页壳(手写,构建时复制)
│   │   └── style.css     # 独立页主题变量(:root,亮/暗跟随系统)
│   └── verify/verify.ts  # 验证脚本(dev-only,非构建入口)
├── lib/                  # 构建产物(唯一运行时代码,gitignore,勿手改)
│   ├── index.mjs         # Host 产物
│   ├── client.js         # Client 产物
│   └── page/             # 独立页静态根(index.html + style.css + viewer.js)
├── scripts/copy-page.mjs # 构建后复制壳文件到 lib/page/
├── docs/                 # 文档配图（README「效果展示」引用，随包发布）
├── cordis.patch.yml      # bundle 配置层(dsh.bundle 清单引用)
├── cordis.yml            # 旧版 --patch overlay(仅保留参考)
├── tsdown.config.ts      # 三产物构建配置
├── tsconfig.json         # 类型检查配置(include: src)
└── package.json          # dsh.bundle + dsh.client + exports 声明
```

约定：`src/` 是唯一源码区（含 dev 工具），`lib/` 是唯一构建产物区（可随时删、可重建，但**别手改**——`main`/`exports` 直接指向它）。

---

## 开发

### 环境准备

- Node.js ≥ 20（本仓库在 Node 22 上开发）、pnpm ≥ 10
- 一份可用的 dsh 安装（能运行 `pnpm dsh web` 与 `pnpm dsh plugin`）

### 安装依赖

```sh
cd dsh-plugins           # 工作区根目录
pnpm install             # 装 dsh-balance-view 的依赖(deps 与 dsh 主机同版锁定)
```

> 为什么必须在工作区根装:插件以 `link:` 装进 profile 后,Node 按插件**真实路径**解析其 `@deepseek-ai/*` 导入,插件必须自带可解析的依赖树。

### 构建

```sh
cd dsh-balance-view
pnpm run build           # = tsdown && node scripts/copy-page.mjs
```

### 加载到本地 profile（link: 开发模式）

```sh
# 从包含 dsh-balance-view 的目录运行(绝对路径最稳)
pnpm dsh plugin --profile web add <dsh-plugins/dsh-balance-view 的绝对路径>
```

这一步做了三件事：

1. 把包以 `link:` 依赖写进 `~/.dsh/profiles/web/package.json`（junction 直连本目录，**改代码免重装**）
2. 因包声明了 `dsh.bundle`，自动追加到 `dsh.profile.bundles`（激活配置层）
3. 因包声明了 `dsh.client`，浏览器侧 clientModules 扫描注入（`/plugins/dsh-balance-view/client.js`）

启动:

```sh
pnpm dsh web             # 打开 http://127.0.0.1:3080/balance-monitor/
```

### 开发循环（改代码 → 生效）

| 改了哪里 | 重建 | 重启 dsh | 强刷浏览器 |
| --- | --- | --- | --- |
| `src/index.ts` / `cordis.patch.yml` | `pnpm run build` | ✅ 必须 | — |
| `src/client/*`（徽章） | `pnpm run build` | 建议 | ✅ 必须 |
| `src/viewer/*`（页面） | `pnpm run build` | 不需要 | ✅ 必须 |
| `package.json` 依赖 | 先在工作区根 `pnpm install` | ✅ | — |

免手动重建:`pnpm --dir dsh-balance-view exec tsdown --watch`(改 `index.html`/`style.css` 时补跑一次完整 build 以触发 copy-page)。

### 类型检查与验证

```sh
npx tsc --noEmit -p dsh-balance-view   # 或 pnpm add -D typescript 后 pnpm exec tsc --noEmit
pnpm run verify                        # 解析/校验单测 + 一次真实余额请求(需网络和密钥)
pnpm dsh --profile web --dump-config   # 确认 "# == dsh-balance-view" 配置层已加载
```

---

## 部署（发给别人用）

三种分发方式,按场景选:

### 方式 A:tarball 直发(推荐小范围/内部)

```sh
cd dsh-balance-view
pnpm run build && pnpm pack            # 产出 dsh-balance-view-0.1.0.tgz
```

把 `.tgz` 发给对方,对方一条命令安装(无需 npm 账号、无需本仓库):

```sh
pnpm dsh plugin --profile web add ./dsh-balance-view-0.1.0.tgz
```

### 方式 B:发布 npmjs(公开/持续更新)

```sh
cd dsh-balance-view
# 1. 去掉 package.json 的 "private": true(npm 拒绝发布私有包)
# 2. (推荐)加 "prepare": "pnpm run build",publish 时自动构建
pnpm publish
```

对方安装:`pnpm dsh plugin --profile web add dsh-balance-view`;升级:`pnpm dsh plugin --profile web update dsh-balance-view`。名字 `dsh-balance-view` 目前未被占用;也可用 `@你的scope/dsh-balance-view`。

### 方式 C:GitHub 安装(公开源码)

```sh
pnpm dsh plugin --profile web add github:you/dsh-balance-view
```

注意(git 装的是**源码不是产物**):包必须有 `prepare` 构建脚本,且 pnpm ≥ 10 首次会拒绝执行构建脚本,需把报错里打印的包名加入 profile 的 `pnpm-workspace.yaml` 的 `allowBuilds` 后重试。不想要这个门槛就选 A/B。

### 目标机器前置条件

- dsh 安装(含 `dsh` CLI 与 `pnpm`)
- 可用的 DeepSeek API 密钥:环境变量 `DEEPSEEK_API_KEY`,或 `~/.dsh/.credentials.yaml` 里同名条目(插件优先走 credentials 服务)

### 升级 / 卸载

```sh
# link:/file: 安装 → 重发新包重新 add(覆盖安装)
pnpm dsh plugin --profile web remove dsh-balance-view   # 卸载
```

---

## 打包细节

- **发布内容白名单**(`package.json` 的 `files`):`lib/`、`docs/`、`cordis.patch.yml`、`README.md` —— `src/`、`scripts/`、`tsdown.config.ts` 等都不会进包,产物 ≈ 590KB(含 sourcemap);`docs/` 只含 README 用的效果截图,不影响产物体积
- **`private: true` 会阻断 npm publish**(开发工作区标记),发布前必须移除
- 源 map(`client.js.map`/`viewer.js.map`)占约 350KB,在意体积可把 tsdown 的 `sourcemap: false`
- 版本管理:按语义化版本手动 bump `package.json` 的 `version`(当前 0.1.0);`pnpm pack`/`publish` 都以它命名

---

## 配置

| 键 | 默认值 | 说明 |
| --- | --- | --- |
| `apiKeyEnv` | `DEEPSEEK_API_KEY` | 密钥来源的环境变量名(同时作为 credentials 服务的凭据名) |
| `baseUrl` | `https://api.deepseek.com` | 余额 API 基址,端点为 `{baseUrl}/user/balance` |
| `timeoutMs` | `10000` | 单次余额请求超时(毫秒) |
| `routePrefix` | `/balance-monitor`（bundle 层）/ `/balance-view`（代码默认） | 页面/API 路由前缀 |

> ⚠️ 耦合约定:Client 徽章**硬编码**轮询 `/balance-monitor/api`(与 `cordis.patch.yml` 的默认前缀一致)。若覆盖 `routePrefix` 为其他值,需同步改 `src/client/index.ts` 的 `API_URL` 并重建,否则徽章拿不到数据。

配置通过 profile 的 `cordis.patch.yml` 或 bundle 层覆盖(行内 `!!js` 亦可),按 dsh 的层序规则生效。

---

## 验证

```sh
pnpm run verify   # 解析/校验单测 + 一次真实余额请求(需要网络和密钥)
```

- 单测覆盖:合法响应归一化、非法 `is_available` 拒绝
- 真实请求:成功则打印各币种余额;无密钥则跳过(不失败)

---

## 相关项目

dsh 仓库根目录的 `deepseek-balance-monitor` 提供 `deepseek_balance` 模型工具、`/balance` 命令和阈值告警,与本插件的查看器互补;两者路由前缀不同(`/balance-monitor` vs `/balance-view`),可同时挂载。

## 常见问题

- **WebStorm 报 `TS5097: import 路径以 .tsx 结尾`** — tsconfig 已开 `allowImportingTsExtensions`(ESM 相对导入必须带扩展名,这是 tsdown 的要求,不是错误);右击 `tsconfig.json` → Reload 即可。
- **`lib/` 能删吗** — 能,它是构建产物(gitignore 且可重建),但删了必须 `pnpm run build` 再生成;当前 profile 是 `link:` 直连本目录,删掉后已安装的插件会失效直到重建。
- **改代码后徽章没变化** — 按上表:client/page 改动强刷浏览器(必要时重启 dsh);host/patch 改动必须重启 `pnpm dsh web`。
- **页面 500 `missing DEEPSEEK_API_KEY`** — 配好环境变量或 `~/.dsh/.credentials.yaml` 后重启 dsh。

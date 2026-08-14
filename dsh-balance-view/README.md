# dsh-balance-view — DeepSeek 余额查看器（可安装 bundle，双半侧）

一个包同时携带 **Host 半侧**（路由 + 查看器页面）和 **Client 半侧**（GUI 壳内悬浮徽章），查看器 UI 是**单一 React 源、两个挂载点**：

- `GET {routePrefix}/api` — 余额 JSON（可用性 + 各币种总额/赠送/充值 + 抓取时间），默认前缀 `/balance-view`
- `GET {routePrefix}/` — 独立查看器页面（`web/viewer.js` 由 `src/viewer/` 构建，react 内联、自包含）
- 浏览器半侧在 `shell.overlay` 注册右下角悬浮徽章：轮询 `/balance-monitor/api` 显示实时余额，点击展开面板**直接渲染同一 Viewer 组件**（无 iframe）

密钥不进入浏览器：余额请求只在 Host 半侧按请求解析 `DEEPSEEK_API_KEY`，页面/徽章只拿到结果 JSON。

## 目录结构

```
dsh-balance-view/
├── src/index.ts          # Host 半侧：余额请求 + 路由注册
├── src/viewer/Viewer.tsx # 共享查看器 UI（单一 React 实现，双挂载）
├── src/viewer/page.tsx   # 独立页挂载入口（→ web/viewer.js）
├── src/client/index.ts   # Client 半侧：shell.overlay 悬浮徽章 + 直渲染 Viewer
├── lib/index.mjs         # Host 构建产物（pnpm run build / tsdown）
├── lib/client.js         # Client 构建产物（__ModuleLoader__ 包装的 CJS bundle）
├── web/index.html        # 独立页壳（手写）
├── web/style.css         # 独立页主题变量（:root，亮/暗自动切换）
├── web/viewer.js         # 独立页构建产物（IIFE，react 内联，自包含）
├── cordis.patch.yml      # bundle 配置层（dsh.bundle 清单引用）
├── cordis.yml            # 旧版 --patch overlay（已被 bundle 取代，仅保留参考）
├── tsdown.config.ts      # 三产物构建配置（Host ESM / Client 模块表 / 独立页 IIFE）
├── verify/               # 验证脚本（pnpm run verify）
└── package.json          # 声明 dsh.bundle + dsh.client + exports["./client"]
```

## 安装到 profile（官方 bundle 流程）

1. **构建产物**：`pnpm run build`（tsdown 产出 `lib/index.mjs` + `lib/client.js`）。

2. **安装工作区依赖**（首次必做）：本包以 `link:` 装进 profile 后，Node 按插件**真实路径**解析其 `@deepseek-ai/*` 导入（而不是 profile 的 node_modules），所以插件必须自带可解析的依赖树。在工作区根目录 `dsh-plugins/` 运行：

   ```sh
   pnpm install
   ```

   这会按 `package.json` 里锁定的版本（与 dsh 主机同版：`schemastery 3.18.1`、`dsh-host-frontend-static 0.1.0-rc.6`、`dsh-client-* 0.1.0-rc.6`、`react ^18` 等）把依赖装进 `dsh-plugins/node_modules`。

3. **目标机器需具备**：dsh 安装（含 `dsh` CLI 与 `pnpm`）；可用的 `DEEPSEEK_API_KEY`（环境变量或 `~/.dsh/.credentials.yaml` 二选一，插件优先走 credentials 服务）。

4. **安装进 profile**（从 dsh 仓库根目录运行）：

   ```sh
   pnpm dsh plugin --profile web add <dsh-plugins/dsh-balance-view 的绝对路径>
   ```

   `dsh plugin` 会把包以 `link:` 依赖加进 profile，并因包声明了 `dsh.bundle` 自动追加到 `dsh.profile.bundles`；同一个包的 `dsh.client` 声明会被 clientModules 扫描注入浏览器（`/plugins/dsh-balance-view/client.js`），无需额外安装步骤。

5. **启动**（无需任何 `--patch`）：

   ```sh
   pnpm dsh web
   ```

6. 打开 **`http://127.0.0.1:3080/balance-monitor/`** 查看余额（端口以实际输出为准）；GUI 右下角出现本包自带的余额徽章（`shell.overlay`，点击展开内嵌查看器），`cordis.patch.yml` 默认 `routePrefix: /balance-monitor` 即为此设计。

7. 卸载：`pnpm dsh plugin --profile web remove dsh-balance-view`。

> 旧方式（`dsh web --patch cordis.yml`，加载 `src/index.ts`）仍可用，但已不再推荐：bundle 走标准安装流程，且构建产物不依赖 tsx 源码钩子。

## 配置

| 键 | 默认值 | 说明 |
| --- | --- | --- |
| `apiKeyEnv` | `DEEPSEEK_API_KEY` | 密钥来源的环境变量名 |
| `baseUrl` | `https://api.deepseek.com` | 余额 API 基址，端点为 `{baseUrl}/user/balance` |
| `timeoutMs` | `10000` | 单次余额请求超时（毫秒） |
| `routePrefix` | `/balance-view` | 页面/API 路由前缀 |

把 `routePrefix` 设为 `/balance-monitor`（本目录的 `cordis.patch.yml` 已默认如此）：查看器与客户端徽章（硬编码 `/balance-monitor/`）指向同一前缀，GUI 右下角即可出现徽章，无需再单独开标签页。

## 单一 UI 源（src/viewer/）

查看器 UI 只在 `src/viewer/Viewer.tsx` 实现一次，两个挂载点复用：

- **独立页**：`src/viewer/page.tsx` 挂载到 `#root`，tsdown 构建为 `web/viewer.js`（IIFE，react/react-dom 内联，`deps.alwaysBundle` 覆盖 tsdown 的依赖自动外部化），由 Host 路由经 `serveStatic` 服务。页面主题由 `web/style.css` 的 `:root` 变量控制（亮/暗跟随系统）。
- **壳内徽章**：`src/client/index.ts` 的面板直接渲染 `<Viewer />`（无 iframe），走浏览器模块表的 react，样式回落到组件内嵌的暗色变量（与 GUI 主题一致）。

改动 UI 只需改 `Viewer.tsx` 一处，两个入口同步生效。

## 验证

```sh
pnpm run verify   # 解析/校验单测 + 一次真实余额请求（需要网络和密钥）
```

## 与仓库内置插件的关系

仓库根目录的 `deepseek-balance-monitor` 提供 `deepseek_balance` 模型工具、`/balance` 命令和阈值告警，与本插件的查看器页面互补；两者路由前缀不同（`/balance-monitor` vs `/balance-view`），可同时挂载。

# Photnt 框架设计文档

> **AI 驱动的图像生产工具**：把素材与提示词送进一条可复用的生产线，产出规格化的成品图。React 前端 + Tauri 2 外壳 + GitHub Actions 双平台构建（Windows / macOS，含 macOS 签名与公证）。

| 项 | 值 |
|---|---|
| 文档版本 | v0.2.6（草案） |
| 日期 | 2026-12-01 |
| 应用标识 | `dev.photnt.desktop` |
| 命名约定 | 仓库/标识用 `photnt`；用户可见的显示名用 `Photnt`；macOS 产物为 `Photnt.app` |
| 产品定位 | **AI 驱动的图像生产**：生成 + 编辑 + 批量 + 规格化交付（静态图） |
| 产物形态 | Windows `.msi` / `.exe`、macOS `.dmg`（universal） |
| 技术栈 | React 19 + TypeScript + Vite + Tailwind + shadcn/ui + Zustand ／ Tauri 2 ／ Rust ／ SQLite |
| 构建 | GitHub Actions：`macos-14` + `windows-latest`（测试环节复用 ubuntu 省额度） |
| 变更记录 | v0.2：定位由"修图工作台"改为"AI 图像生产"；构建目标收敛为 Windows + macOS。v0.2.1：产品标识统一为 `photnt`（非 PhotoTnt / phototnt）。v0.2.2：显示名 `Photnt`，标识与包名后缀保持 `photnt`。v0.2.3：定稿视觉主题与配色方案（灰黑商务简洁风 · 暗房中性灰 Design Tokens）。v0.2.4：确定 UI 组件库选型（shadcn/ui + Base UI 底层 + Lucide 图标及工作台轻量配件）。v0.2.5：定稿会话级核心交互模型（Session → 底部追加任务节点流、多参考图单产出、会话内单活串行锁、基于已完成节点二次创作）。v0.2.6：新增账号密码注册登录体系（客户端 4 位数字验证码 + Rust 远端认证接口预留与本地 SQLite 兜底） |

---

## 1. 目标与非目标

### 1.1 目标

产品的骨架是**输入 → 加工 → 输出规格**这条生产线，所有功能都必须挂在这三段上，否则不做：

| 环节 | 含义 | 对应能力 |
|---|---|---|
| 输入 | 素材与指令 | 提示词、参考图（≤16 张）、蒙版、导入文件夹、素材库 |
| 加工 | AI 生产 | 文生图、参考图重绘、蒙版局部重绘、多 provider 路由、失败重试 |
| 输出 | 可交付 | 尺寸/格式/命名/落盘目录规格化导出、批量打包、版本可追溯 |

1. **生产优先，而不是"玩模型"**：默认视角是"这批图今天要交付"，所以**队列、模板、规格、成本阈值**是一等公民，不是附加页。
2. **一条流水线覆盖三种生产模式**：单张精修（只改一处）、批量变体（一素材多版本）、规格化交付（一提示词 × 多尺寸/多平台）。
3. **可接任意第三方 API**：`baseUrl` + `apiKey` + `model` 三件套即插即用，兼容 OpenAI 与任意兼容中转；非标准接口用"能力开关 + 参数映射"兜住。
4. **每一分钱可解释**：每次生产记录 `usage` 与估算成本；批次可设成本熔断，超限即停。
5. **只维护两个平台的代码**：Windows 与 macOS 共用一套前端 + 一套 Rust，差异收敛在 bundle 配置与少量 `cfg`。
6. **Key 不出本机**：API Key 进系统钥匙串，图片只发给用户自己配置的 `baseUrl`；无服务端、零运维。
7. **发版可复现**：打一个 `v*` tag，CI 自动出 Windows 与 macOS 安装包并挂到 GitHub Release。

### 1.2 非目标（首版明确不做）

- 不做本地模型推理（不集成 SD/ComfyUI，不打包 PyTorch）。
- 不做视频 / GIF / 3D 生产——首版只做静态图（PNG / JPG / WebP）。
- 不做 Photoshop 插件（与独立桌面端二选一，避免双份维护）。
- 不做 App Store 上架（沙盒会牵出文件与网络授权，首版走 Developer ID 直发）。
- 不做 Linux 发行版（代码可编译，但不出包、不做兼容性承诺）。
- 不做云端素材同步与多用户实时协作（素材与生成结果仍纯本地存储）。

---

## 2. 关键决策（ADR 摘要）

| # | 决策 | 理由 | 代价 |
|---|---|---|---|
| D1 | 上游 HTTP 请求放在 **Rust 侧**，前端不直连 API | 绕开 WebView CORS；Key 不进 JS 内存/DOM；可做流式与重试 | 需要定义 invoke 契约 |
| D2 | 蒙版与合成放 **Rust 侧**（`image` crate） | 大图在 JS 里过 canvas 会 OOM；羽化/回贴需要像素级控制 | Rust 侧要写图像代码 |
| D3 | 元数据用 **SQLite**（`rusqlite` bundled），大文件落磁盘 | 单文件库、零服务、可增量查询；避免 localStorage 配额 | 需迁移脚本 |
| D4 | Key 用 **`keyring`**（Windows Credential Manager / macOS Keychain） | 不落明文；不依赖"混淆文件"这种伪安全 | 沙盒/权限差异要测 |
| D5 | 蒙版走后贴 **paste-back**（默认开） | 模型常在蒙版外乱改；只取蒙版内像素可保住主体与构图 | 边缘需羽化，避免接缝 |
| D6 | macOS 用 **universal-apple-darwin** 单产物 | 用户一份下载，Intel/ARM 通吃 | 产物体积约 ×2 |
| D7 | 不发 App Store，走 **Developer ID + 公证** | 无沙盒限制、可直接发 dmg | 需 $99/年开发者账号 |
| D8 | 前端零 Node 集成（`nodeIntegration` 不存在于 Tauri，但同样禁用 shell 插件） | 最小攻击面 | 文件操作必须走 Rust command |
| D9 | 只发 **Windows + macOS**，不发行 Linux | 两平台的 WebView 已覆盖目标用户；Linux 的 webkit2gtk 版本碎片会吃掉大量调试预算 | 放弃 Linux 用户；CI 的 ubuntu 只做编译校验 |
| D10 | 数据模型以 **batch / preset / version** 为一等实体 | "生产"天然是"批量 × 模板 × 规格"，只有单图模型撑不住 | 表结构比修图工具复杂，需要迁移纪律 |

---

## 3. 技术栈与版本基线

| 层 | 选型 | 作用 |
|---|---|---|
| UI | React 19 + TypeScript 5 + Vite 6 | 组件与构建 |
| 样式 | Tailwind CSS 4 | 原子类 + `@theme inline` 暗房中性灰语义变量 |
| 组件库 | shadcn/ui（Base UI `@base-ui/react` 底层）+ `lucide-react` | 按需拷贝源码至 `src/components/ui/`，零重型运行时，原生含 `Slider`/`NumberField`/`Dialog`/`ContextMenu` 等工作台控件 |
| 工作台配件 | `react-resizable-panels`、`sonner`、`@tanstack/react-virtual`（M2 按需） | 面板分栏拖拽、轻量暗黑 Toast、大批次/素材虚拟滚动 |
| 状态 | Zustand 5 | 编辑器状态、队列、设置（比 Redux 轻） |
| 画布 | 原生 Canvas 2D（`OffscreenCanvas` 可选）+ `PointerEvent` | 蒙版涂抹、缩放平移、笔刷预览 |
| 桥接 | `@tauri-apps/api` v2（`invoke` / `listen`）+ 插件 `dialog` `fs` `opener` `updater` `store` | 与 Rust 通信 |
| 外壳 | Tauri 2（WebView2 / WKWebView） | 桌面容器，无自带浏览器内核 |
| 后端 | Rust（`reqwest` + `tokio`、`image`、`rusqlite`、`keyring`、`serde`） | HTTP、图像、存储、凭证 |
| 测试 | Vitest（前端）、`cargo test`（Rust）、Playwright + `tauri-driver`（可选 E2E） | 质量门 |
| CI | GitHub Actions | 构建/测试/发版 |

**运行前置**：Node ≥ 20、Rust ≥ 1.82（stable）、Windows 需 MSVC Build Tools + WebView2（Win11 自带）、macOS 需 Xcode CLT。

---

## 4. 目录结构

```
photnt/
├─ ARCHITECTURE.md              # 本文档
├─ README.md                    # 快速开始 + 索引
├─ .gitignore                   # 依赖 / 构建产物 / 密钥不入库
├─ .gitattributes               # 统一 LF，二进制资产不做文本转换
├─ .github/workflows/
│  ├─ ci.yml                    # PR 质量门
│  └─ release.yml               # tag 触发 Windows + macOS 发版
├─ package.json
├─ components.json              # shadcn/ui 配置（Base UI + Tailwind 4 + 语义变量）
├─ vite.config.ts
├─ tsconfig.json
├─ index.html
├─ src/                         # 前端
│  ├─ main.tsx
│  ├─ App.tsx
│  ├─ routes/                   # sessions(主工作台) / library / batch / queue / settings
│  ├─ components/
│  │  ├─ session/               # SessionSidebar, TaskNodeCard, ComposerBar
│  │  ├─ mask/                  # MaskModal, MaskCanvas, BrushToolbar, ZoomPan
│  │  ├─ batch/                 # BatchMatrix, CostGauge, ProgressGrid
│  │  ├─ preview/               # BeforeAfter, ImageLightbox
│  │  └─ ui/                    # shadcn/ui 源码组件（Button, Slider, NumberField, Dialog…）
│  ├─ lib/                      # utils.ts（cn 类名合并）等通用前端工具
│  ├─ stores/                   # sessionStore, maskStore, libraryStore, batchStore, queueStore, settingsStore
│  ├─ services/
│  │  ├─ tauri/                 # invoke 封装（唯一的 Rust 边界）
│  │  ├─ prompt/                # 提示词编译（模板变量 + preserve/negative 约束）
│  │  ├─ spec/                  # 输出规格：尺寸/格式/命名/目录（电商·社媒·印刷）
│  │  └─ export/                # 导出执行与预设
│  ├─ styles/                   # tokens.css（暗房中性灰主题变量）+ globals.css
│  └─ types/                    # 与 Rust DTO 镜像的类型
└─ src-tauri/
   ├─ tauri.conf.json
   ├─ Cargo.toml
   ├─ build.rs
   ├─ entitlements.plist        # macOS 加固运行时
   ├─ capabilities/default.json # 权限白名单
   ├─ icons/
   └─ src/
      ├─ main.rs
      ├─ lib.rs                 # Builder + 命令注册
      ├─ commands/
      │  ├─ session.rs          # 会话 CRUD、节点提交（单活校验）、二次创作、手动停止
      │  ├─ edit.rs             # 图像编辑执行与取消
      │  ├─ generate.rs         # 纯文生图执行
      │  ├─ batch.rs            # 批次：素材×模板矩阵、并发、断点续跑、成本熔断
      │  ├─ library.rs          # 项目/资产 CRUD
      │  ├─ export.rs           # 规格化导出与预设
      │  ├─ settings.rs         # baseUrl/model 等
      │  └─ secrets.rs          # keyring 读写
      ├─ upstream/              # API 适配层
      │  ├─ mod.rs              # Provider trait + 能力开关
      │  ├─ openai_images.rs    # images/edits、images/generations
      │  └─ errors.rs           # 错误码映射
      ├─ image_core/            # 代理缩放、羽化合成、缩略图
      ├─ storage/               # SQLite + 迁移 + 仓储
      └─ runtime/               # 并发闸门、超时、重试
```

**分层铁律**：`components → stores → services/tauri → invoke → commands → upstream/image_core/storage`。组件不得直接 `invoke`，`services/tauri` 是唯一出口；`upstream` 不得依赖 `storage`。

---

## 5. 架构总览

```
┌────────────────────────── WebView (React 19) ──────────────────────────┐
│  routes/sessions（主工作台）                                            │
│   ├─ MaskModal ────(mask PNG bytes)─┐                                   │
│   ├─ ComposerBar ──(images+prompt)──┤                                   │
│   └─ TaskNodeCard ◀(result + meta)──┼── stores (Zustand)               │
│                                     ▼                                   │
│                         services/tauri (invoke/listen)                  │
└─────────────────────────────────────┬───────────────────────────────────┘
                                      │ IPC (Tauri command + event)
┌─────────────────────────────────────▼───────────────────────────────────┐
│                          Rust core (src-tauri)                          │
│                                                                         │
│  commands/session ──► runtime(闸门·重试·超时) ──► upstream/openai_images │
│       │                    │                        │                   │
│       │                    │                        ▼                   │
│       │                    │              reqwest ──► 用户配置的 baseUrl │
│       ▼                    ▼                        │                   │
│  image_core(代理缩放·羽化合成)            (multipart: image+mask)        │
│       │                                                                 │
│       ▼                                                                 │
│  storage(SQLite + 文件) ──► %APPDATA% / ~/Library/Application Support   │
│  secrets(keyring) ──► Credential Manager / Keychain                     │
└─────────────────────────────────────────────────────────────────────────┘
```

**数据流一句话**：UI 只传"意图 + 蒙版像素"，Rust 决定"怎么裁、怎么传、怎么贴、存哪"；AI 结果永远是一份新版本，原图只读。

---

## 6. 前端设计

### 6.1 路由

| 路由 | 职责 |
|---|---|
| `/sessions/:sessionId`（默认首页） | **核心会话工作台**：左侧会话列表 + 中间任务节点流 + 底部创作输入台 + 按需蒙版精修浮层 |
| `/library` | 素材库：导入文件夹、缩略图网格、多选、发起会话或批次入口 |
| `/batch/:batchId` | 生产批次：素材 × 模板矩阵、并发与进度、成本熔断、失败重试 |
| `/queue` | 全局任务队列（排队/运行/失败重试/取消） |
| `/settings` | Provider 配置、规格与导出预设、快捷键、关于/更新 |

### 6.2 会话级核心交互与状态机（定稿）

Photnt 以 **会话（Session）→ 任务节点流（Task Node）** 为核心创作交互模型：

1. **会话驱动**：新建会话后进入主工作台；用户拖入图片或选择本地图片（支持 0 张纯文生图、1 张主图或多张参考图，上限 16 张；可对主图按需弹出暗房蒙版浮层局部涂抹），输入提示词并提交。
2. **底部追加节点（线性时间流）**：提交后，会话主区域**最底部**立刻追加一个任务节点（按 `#1`、`#2`、`#3`… 递增）并自动滚至可视区；节点卡片完整呈现本次任务的输入图片/蒙版标记、提示词、参数、执行进度、耗时/估算成本与最终产出。
3. **单图产出原则**：输入侧支持多张参考图，但**每个任务节点固定产出 1 张成品图**（`n = 1`），不做多图候选宫格；节点与产出严格 1:1，交互聚焦、心智最轻。
4. **会话内单活串行锁**：提交后，当前会话进入运行锁定态——**必须等待当前节点任务完成，期间禁止在本会话提交新任务**，除非用户点击「停止」手动中止当前任务（Rust 侧 abort）。任务结束（完成 / 失败 / 已停止）后自动解锁输入台。
5. **基于已完成节点的二次创作（最核心闭环）**：
   - 在任意**已完成节点 `#N`** 上点击 **「基于此节点二次创作」**（或 **「涂蒙版再改」**），该节点的产出图自动载入底部输入台作为基准图，并显示来源标签 `↳ 基于 #N`（可随时取消、追加其他参考图或再涂蒙版）。
   - 提交后生成新节点 `#M`，落库记录 `parent_edit_id = #N`，节点顶部显示 `↳ 基于 #N` 血缘标签（点击可定位并高亮父节点）。
   - 支持**多分支迭代**：可从 `#1` 连续改出 `#2 → #3`，也可随时回到 `#1` 另起分支 `#4（↳ 基于 #1）`，历史节点全部不可变保留，便于 A/B 对比与追溯。

```text
idle ──拖图/输提示词(可选涂蒙版/引用#N二创)──► ready ──提交(底部追加#M并锁本会话)──► running(uploading→generating→compositing)
  ▲                                                                                                │
  ├──────────────────────── 手动停止(canceled) / 失败(failed, 可重试) ◀─────────────────────────────┤
  └──────────────────────── 完成(succeeded, 产出单图, 解锁输入台, 可二创/对比/导出) ◀─────────────────┘
```

- 节点完成后可在卡片内直接 **A/B 滑块对比**（与输入主图或父节点成品对比）、**放大检视**、**基于此节点二次创作**、**按规格导出**，或沉淀提示词/参数发起批量生产。
- `running` 期间本会话输入台锁定参数与提交按钮，仅保留 **「停止」** 按钮（调用 `node_stop` 中止请求并标记 `canceled`）。

### 6.3 蒙版画布要点

- **坐标归一化**：画布内部统一按"原图坐标系"存笔画点（`x,y ∈ [0,1]`），缩放/窗口变化不丢精度；导出时按原图尺寸重绘。
- **双缓冲**：`maskLayer`（红 50% 半透明预览）+ `exportCanvas`（纯黑白/带 alpha 的导出位图），预览与导出分离，避免颜色渗进 alpha。
- **笔刷**：`globalCompositeOperation = 'destination-out'` 做橡皮；硬度用径向渐变实现；`pointerrawupdate` 事件 + `requestAnimationFrame` 合批，避免每点重绘。
- **导出**：`canvas.convertToBlob({type:'image/png'})` → `ArrayBuffer` → `invoke('node_submit', { maskPng: Array.from(new Uint8Array(buf)), ... })`（或用 `tauri::ipc::Response` / 临时文件路径走二进制通道，见 §7.3）。
- **快捷键**：`B` 画笔、`E` 橡皮、`[`/`]` 笔刷大小、`空格` 拖动、`Ctrl/Cmd+Enter` 提交、`Ctrl/Cmd+Z` 撤销（笔画栈，上限 50 步）。

### 6.4 状态分片（Zustand）

| store | 关键字段 | 持久化 |
|---|---|---|
| `settingsStore` | `baseUrl`、`model`、`capabilities`、`exportPreset` | 走 Rust `settings`（SQLite），**不含 key** |
| `sessionStore` | `sessions[]`、`activeSessionId`、`nodes[]`、`activeNodeId`（运行锁）、`composerDraft`（`remixFromNodeId`、`inputAssets[]`、`prompt`、`params`） | 会话与节点落 SQLite；输入草稿驻内存 |
| `maskStore` | `open`、`targetImage`、`strokes[]`、`brushSize`、`hardness`、`maskBlob` | 内存（确认后随本次提交落盘） |
| `libraryStore` | `assets[]`、`selectedIds`、`filter` | 从 Rust 拉，前端只缓存 |
| `batchStore` | `batchId`、`matrix`、`costCap`、`progress` | 事件镜像 + 阶段快照 |
| `queueStore` | `jobs[]`、`concurrency` | 订阅 Rust 事件镜像 |

### 6.5 生产流水线（三种模式）

| 模式 | 输入 | 加工 | 输出 |
|---|---|---|---|
| **单张精修** | 1 张图 + 蒙版 + 一句话 | 蒙版局部重绘 + paste-back | 单张新版本 |
| **批量变体** | N 张素材 × 1 个提示词模板 | 逐张编辑，按闸门串行/并行 | N 张成品 + 批次报告 |
| **规格化交付** | 1 条提示词 × M 个规格 | 生成后按规格重采样/裁切/转码 | 每规格一份，按命名规则落盘 |

批次执行规则（这几条决定了它是不是"生产工具"）：

- **矩阵展开前置**：`任务数 = 素材数 × 模板数 × 规格数`。提交前先列出总数与预估成本，超阈值要求显式确认，杜绝"点一下跑了 300 张"。
- **断点续跑**：每个 unit 落库（`batch_unit`），崩溃/关机后按 `status` 续跑；已成功的绝不重发，避免重复计费。
- **成本熔断**：累计估算成本 ≥ `cost_cap_usd` 时暂停整批并提示，而不是继续烧额度。
- **失败隔离**：单 unit 失败不阻塞整批；`retryable` 的进重试队列，其余标记"人工处理"。
- **产物命名**：`{batch}_{素材名}_{规格}_{序号}.{ext}`，重名自动加后缀，**绝不覆盖**已有文件。

### 6.6 视觉主题与配色规范（定稿：暗房中性灰）

全应用采用**灰黑商务简洁风（暗房中性灰）**，首版仅维护单套暗色主题（不做浅色切换）：零色偏纯灰阶避免干扰人眼对修图白平衡与色彩的判断，同时通过克制的明度层级与 `1px` 细腻边框呈现专业商务质感。

#### 语义色 Token 表

| 分组 | Token | 色值 | 用途 |
|---|---|---|---|
| **表面层级** | `--bg-canvas` | `#0B0B0C` | 精修画布区底色、最深层工作区 |
| | `--bg-app` | `#111113` | 应用主背景、侧边导航、标题栏 |
| | `--bg-surface` | `#18181B` | 参数面板、卡片、批次行、弹窗底色 |
| | `--bg-elevated` | `#1F1F23` | 下拉菜单、Tooltip、浮层控件 |
| | `--bg-hover` | `#232327` | 列表/按钮悬浮态、输入框底色 |
| | `--bg-active` | `#2C2C31` | 选中项背景、按下态 |
| **边框与聚焦** | `--border-subtle` | `rgba(255, 255, 255, 0.07)` | 面板分区线、表格分割线 |
| | `--border-default` | `#27272A` | 输入框、次按钮、卡片默认描边 |
| | `--border-strong` | `#3F3F46` | 悬浮描边、激活态控件边界 |
| | `--ring-focus` | `rgba(244, 244, 245, 0.45)` | 键盘焦点环（可访问性） |
| **文字层级** | `--text-primary` | `#FAFAFA` | 标题、正文、核心数值 |
| | `--text-secondary` | `#A1A1AA` | 参数标签、副标题、表头 |
| | `--text-muted` | `#71717A` | 占位符、快捷键提示、耗时/元信息 |
| | `--text-disabled` | `#52525B` | 禁用态文字与图标 |
| **操作按钮** | `--action-primary-bg` | `#F4F4F5` | 主按钮（开始生成 / 采纳 / 导出），hover `#FFFFFF` |
| | `--action-primary-fg` | `#09090B` | 主按钮文字（高对比白底黑字） |
| | `--action-secondary-bg` | `#232327` | 次按钮底色，hover `#2C2C31` |
| | `--action-secondary-fg` | `#FAFAFA` | 次按钮文字 |
| **语义状态** | `--status-success` | `#22C55E` | 任务完成、连接探测通过、已采纳 |
| | `--status-warning` | `#F59E0B` | 成本熔断警告、批次暂停、能力降级提示 |
| | `--status-danger` | `#EF4444` | 失败报错、删除/取消破坏性操作 |
| | `--status-running` | `#E4E4E7` | 队列运行中进度条与呼吸态（保持黑白克制） |
| **画布专用** | `--mask-overlay` | `rgba(239, 68, 68, 0.45)` | 默认蒙版涂抹预览色 |
| | `--mask-overlay-alt` | `rgba(34, 211, 238, 0.45)` | 画面主体偏红时的备选蒙版预览色 |
| | `--checker-a` / `--checker-b` | `#141416` / `#1C1C1F` | 透明背景图片棋盘格 |

#### 落地配置（`src/styles/tokens.css`，Tailwind CSS 4）

```css
:root {
  color-scheme: dark;

  --bg-canvas: #0b0b0c;
  --bg-app: #111113;
  --bg-surface: #18181b;
  --bg-elevated: #1f1f23;
  --bg-hover: #232327;
  --bg-active: #2c2c31;

  --border-subtle: rgba(255, 255, 255, 0.07);
  --border-default: #27272a;
  --border-strong: #3f3f46;
  --ring-focus: rgba(244, 244, 245, 0.45);

  --text-primary: #fafafa;
  --text-secondary: #a1a1aa;
  --text-muted: #71717a;
  --text-disabled: #52525b;

  --action-primary-bg: #f4f4f5;
  --action-primary-hover: #ffffff;
  --action-primary-fg: #09090b;
  --action-secondary-bg: #232327;
  --action-secondary-hover: #2c2c31;
  --action-secondary-fg: #fafafa;

  --status-success: #22c55e;
  --status-warning: #f59e0b;
  --status-danger: #ef4444;
  --status-running: #e4e4e7;

  --mask-overlay: rgba(239, 68, 68, 0.45);
  --mask-overlay-alt: rgba(34, 211, 238, 0.45);
  --checker-a: #141416;
  --checker-b: #1c1c1f;
}

@theme inline {
  --color-canvas: var(--bg-canvas);
  --color-app: var(--bg-app);
  --color-surface: var(--bg-surface);
  --color-elevated: var(--bg-elevated);
  --color-hover: var(--bg-hover);
  --color-active: var(--bg-active);

  --color-border-subtle: var(--border-subtle);
  --color-border-default: var(--border-default);
  --color-border-strong: var(--border-strong);

  --color-fg-primary: var(--text-primary);
  --color-fg-secondary: var(--text-secondary);
  --color-fg-muted: var(--text-muted);
  --color-fg-disabled: var(--text-disabled);

  --color-primary: var(--action-primary-bg);
  --color-primary-hover: var(--action-primary-hover);
  --color-primary-fg: var(--action-primary-fg);
  --color-secondary: var(--action-secondary-bg);
  --color-secondary-hover: var(--action-secondary-hover);
  --color-secondary-fg: var(--action-secondary-fg);

  --color-success: var(--status-success);
  --color-warning: var(--status-warning);
  --color-danger: var(--status-danger);
  --color-running: var(--status-running);
}
```

#### 用色与质感铁律

- **禁止硬编码与偏色灰**：组件内一律引用上述语义 Token（如 `bg-surface`、`text-fg-secondary`、`border-border-subtle`），禁止混用带蓝偏色的 `slate-*` / `gray-*`。
- **彩色严格克制**：不做大面积彩色背景、荧光描边或霓虹渐变；彩色只允许出现在状态徽标、成本熔断告警、危险操作与蒙版画笔上。
- **边框优先于阴影**：常规分区与卡片只用 `1px` 细腻描边，仅弹窗/下拉浮层叠克制投影（`0 12px 32px rgba(0,0,0,0.45)`）。
- **圆角与排版**：工作台控件统一克制小圆角（按钮/输入框 `6px`、面板卡片 `8px`、弹窗 `10px`）；成本、耗时、尺寸与批次进度统一启用 `tabular-nums` 等宽数字对齐。

### 6.7 账号登录与客户端数字验证码（定稿：Sub2API 接入）

- **账号模型**：仅包含邮箱/账号与密码，前端搭配**客户端 4 位数字验证码**（Canvas 暗房风格绘制，点图刷新，不依赖服务端邮箱验证码或外部人机组件）。
- **Sub2API 完整接入**（`src-tauri/src/upstream/auth.rs` + `commands/auth.rs`）：
  - **前缀严格分离**：面板/账号接口走 `{origin}/api/v1/*`，模型网关走 `{api_base_url || origin}/v1/*`。
  - **启动时序**：读系统钥匙串 → `GET /api/v1/auth/me` → 401 时走全局异步锁**单飞刷新**（`POST /api/v1/auth/refresh` + 原子轮换保存新 `access_token` / `refresh_token`）→ 失败清凭据回登录页。
  - **注册 / 登录 / 2FA**：登录页探测 `GET /api/v1/settings/public` 自动控制注册与邀请码入口；支持 `POST /api/v1/auth/register`、`POST /api/v1/auth/login` 及 TOTP 二次验证 `POST /api/v1/auth/login/2fa`；按 `reason` 与 `429 Retry-After` 精确映射中文提示。
  - **自动签发桌面 Key**：Sub2API 登录/注册成功后，如本机钥匙串尚无 `provider_api_key`，自动调用 `GET /api/v1/groups/available` + `POST /api/v1/keys` 签发 `sk-...` 并立即写入系统钥匙串，同时自动对齐网关 `/v1` 地址；未配置服务地址时自动回落本地 SQLite 账号模式（加盐多轮 SHA-256）。

---

## 7. Tauri 桥接层

### 7.1 命令契约

| 命令 | 入参 | 出参 | 说明 |
|---|---|---|---|
| `auth_current_user` | — | `AuthUser \| null` | 启动时恢复当前已登录账号信息（不含 Token/密码） |
| `auth_register` | `{username, password}` | `AuthUser` | 注册账号并自动登录（远端接口优先，未配置时走本地 SQLite） |
| `auth_login` | `{username, password}` | `AuthUser` | 账号密码登录（Token 写 keyring，仅返回脱敏用户信息） |
| `auth_logout` | — | `()` | 清除当前登录态与 keyring 中的认证 Token |
| `settings_get` | — | `Settings` | 读 baseUrl/model/导出预设 |
| `settings_save` | `Settings` | `()` | 校验 URL（仅 http/https，禁 `file:`） |
| `secret_set` | `{account, secret}` | `()` | 写 keyring（`service = dev.photnt.desktop`） |
| `secret_has` | `{account}` | `bool` | 只回存在性，绝不回读明文给前端 |
| `asset_import` | `{paths: string[]}` | `Asset[]` | 复制/登记、算 hash、生成缩略图 |
| `session_list` / `session_create` | — / `{title?}` | `Session[]` / `Session` | 会话列表与新建会话 |
| `session_rename` / `session_delete` | `{sessionId, title}` / `{sessionId}` | `()` | 会话重命名与归档/删除 |
| `session_get_nodes` | `{sessionId}` | `TaskNode[]` | 拉取会话内按 `seq ASC` 排序的全部任务节点 |
| `node_submit` | `{sessionId, parentNodeId?, inputAssetIds, prompt, maskPng?, params}` | `TaskNode` | 校验本会话无活跃任务后追加节点（固定单产出 `n=1`）并启动，进度靠事件 |
| `node_stop` | `{nodeId}` | `()` | 手动停止运行中的节点（abort）并解锁本会话 |
| `node_retry` | `{nodeId}` | `TaskNode` | 针对失败/已停止节点重新发起 |
| `batch_create` | `{assetIds, presetIds, promptTemplate, specIds}` | `{batchId, units, estCost}` | 展开矩阵并预估成本 |
| `batch_start` / `batch_pause` | `{batchId}` | `()` | 启动/暂停（支持断点续跑） |
| `batch_export` | `{batchId, preset}` | `{zipPath}` | 整批按规格导出，可打 zip |
| `preset_list` / `preset_save` | — / `Preset` | `Preset[]` / `{id}` | 规格与风格模板 |
| `version_accept` / `version_discard` | `{versionId}` | `()` | 采纳/丢弃结果 |
| `export_image` | `{versionId, preset}` | `{path}` | 导出并回传落盘路径 |

事件（`listen`）：`job://progress`（阶段+百分比）、`job://done`（versionId+尺寸+耗时+usage）、`job://error`（`code`+`message`+`retryable`）。

### 7.2 权限最小化（capabilities）

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "description": "Photnt 最小权限集",
  "windows": ["main"],
  "permissions": [
    "core:default",
    "dialog:allow-open",
    "dialog:allow-save",
    "opener:allow-open-path",
    "store:default"
  ]
}
```

> 不授予 `shell:*`、`process:*`、`http:*`（前端不需要发请求）、`fs:*` 的通配权限；文件读写全部由带作用域校验的 Rust command 完成。

### 7.3 二进制传输

- 小图（≤ 8 MB）：base64 走 `invoke` 参数，简单。
- 大图/蒙版：用 `tauri::ipc::Response` 直接回二进制，或在 `node_submit` 里传临时文件路径（Rust 侧 `$APPDATA/tmp/{uuid}.png`），避免 JSON 序列化膨胀 33%。
- **推荐**：前端把蒙版画到 `OffscreenCanvas` → `convertToBlob` → 通过 `fs` 插件写入 app 缓存目录 → 只把路径交给 Rust。

---

## 8. Rust 侧模块

### 8.1 `upstream`：能力开关驱动的适配层

```rust
pub struct Capabilities {
    pub supports_mask: bool,          // 中转是否吃 multipart 的 mask
    pub supports_transparent: bool,   // background=transparent
    pub supports_stream: bool,        // stream/partial_images
    pub max_reference_images: u8,     // 常见 1..16
    pub sizes: Vec<String>,           // 该中转接受的 size 枚举
    pub quality: Vec<String>,         // low/medium/high/auto
}

#[async_trait]
pub trait ImageProvider: Send + Sync {
    fn capabilities(&self) -> &Capabilities;
    async fn edit(&self, req: EditRequest) -> Result<EditResponse, UpstreamError>;
    async fn generate(&self, req: GenRequest) -> Result<GenResponse, UpstreamError>;
    async fn probe(&self) -> Result<Capabilities, UpstreamError>; // 连通性 + 能力探测
}
```

- 首版只实现 `openai_images`（`POST {baseUrl}/images/edits`、`/images/generations`），`baseUrl` 未带版本前缀时按 OpenAI 规则补 `/v1`。
- 能力探测：设置页点"验证连接"时发一次最小请求（`n=1, quality=low`，或 `/models` 列表），把结果写回 `Settings.capabilities`，UI 据此禁用不可用选项——**这比用户猜参数靠谱**。
- 失败降级：中转拒绝 `moderation` / `background` / `stream` 等可选字段时，按"逐字段剥离重试一次"，并把 `capabilities` 里对应位置置 false，避免每次都撞墙。

### 8.2 `image_core`：合成与降采样

```rust
pub struct ComposeOpts { pub feather_px: u32, pub guard_drift: bool }

/// 只取蒙版内像素，蒙版外回填原图，边缘按 distance transform 羽化
pub fn compose_patch(original: &RgbaImage, generated: &RgbaImage, mask: &GrayImage, o: &ComposeOpts)
    -> Result<RgbaImage, ComposeError>;
```

- **尺寸对齐**：模型返回尺寸可能与请求不一致（有的中转会改），统一 `resize` 到原图尺寸（LANCZOS3）后再合成。
- **漂移保护**（`guard_drift`）：统计蒙版外区域的平均绝对差，超过阈值（如 8/255）则判定"模型改了不该改的地方"，提示用户或强制丢弃结果——避免整张脸被悄悄换掉。
- **代理上传**：原图长边 > 1536 时，上传前生成代理图（`fast`=1024 / `recommended`=1536 / `high_quality`=原尺寸），生成结果再映射回原图坐标合成，兼顾质量与流量。
- **透明背景**：`background=transparent` 不支持时，本地做一次简单抠色（不追求完美），并在 UI 标注"本地近似"。

### 8.3 `storage`：SQLite 模式

```sql
CREATE TABLE project (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);

CREATE TABLE session (                     -- 会话（一次独立创作主题）
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES project(id),
  title TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE preset (                      -- 规格 / 风格 / 导出模板
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,                      -- spec（尺寸·格式）| style（提示词前缀）| export（落盘规则）
  spec_json TEXT NOT NULL,                 -- 尺寸、格式、压缩率、命名模板、目标目录…
  created_at INTEGER NOT NULL
);

CREATE TABLE batch (                       -- 一次批量生产
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES project(id),
  prompt_template TEXT NOT NULL,           -- 支持 {{素材名}} 等占位
  status TEXT NOT NULL,                    -- draft|running|paused|done|failed
  total INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  est_cost_usd REAL, cost_cap_usd REAL,    -- 成本预估与熔断上限
  created_at INTEGER NOT NULL, finished_at INTEGER
);

CREATE TABLE asset (                       -- 一张素材（原图，只读）
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES project(id),
  path TEXT NOT NULL,                      -- 相对 app_data 的路径
  sha256 TEXT NOT NULL UNIQUE,             -- 去重
  width INTEGER NOT NULL, height INTEGER NOT NULL,
  imported_at INTEGER NOT NULL
);

CREATE TABLE edit (                        -- 一次任务节点 / 批次 unit（固定单图产出 n=1）
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES session(id),  -- 会话任务非空；独立批次任务可为 NULL
  seq INTEGER,                             -- 会话内自增节点序号（#1, #2, ...）
  parent_edit_id TEXT REFERENCES edit(id), -- 二次创作来源父节点 ID（形成血缘链）
  asset_id TEXT REFERENCES asset(id),      -- 主输入素材（纯文生图或基于父节点二创时可为 NULL）
  input_asset_ids_json TEXT,               -- 本次参考图 asset_id 列表（支持多参考图，≤16 张）
  batch_id TEXT REFERENCES batch(id),      -- 会话单任务时为 NULL
  prompt TEXT NOT NULL,
  mask_path TEXT,                          -- 相对路径，可空（纯参考图编辑/文生图）
  params_json TEXT NOT NULL,               -- size/quality/format/paste_back/...
  status TEXT NOT NULL,                    -- queued|running|succeeded|failed|canceled
  error_code TEXT, error_message TEXT,
  provider TEXT NOT NULL, model TEXT NOT NULL,
  created_at INTEGER NOT NULL, finished_at INTEGER
);

CREATE TABLE version (                     -- 任务节点的单张成品产出（与 edit 1:1）
  id TEXT PRIMARY KEY,
  edit_id TEXT NOT NULL UNIQUE REFERENCES edit(id),
  path TEXT NOT NULL,                      -- 合成后的 PNG/WebP
  width INTEGER NOT NULL, height INTEGER NOT NULL,
  latency_ms INTEGER, cost_usd REAL,       -- 来自 usage，缺失则 NULL
  accepted INTEGER NOT NULL DEFAULT 0,     -- 0 默认 / 1 标星采纳
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_version_edit ON version(edit_id);
CREATE INDEX idx_edit_session ON edit(session_id, seq ASC);
CREATE INDEX idx_edit_parent ON edit(parent_edit_id);
CREATE INDEX idx_edit_asset ON edit(asset_id, created_at DESC);
CREATE INDEX idx_edit_batch ON edit(batch_id, status);
```

> `edit` 同时承担"会话任务节点"和"批次 unit"两种角色：`session_id IS NOT NULL` 为会话内单活节点（按 `seq` 底部追加，通过 `parent_edit_id` 串联二次创作血缘）；`batch_id IS NOT NULL` 为批量 unit。两者共用一套队列、重试与成本统计内核；`version.edit_id UNIQUE` 从数据库层保证单节点单产出。

文件布局：`<app_data>/assets/{sha256}.png`、`<app_data>/versions/{id}.webp`、`<app_data>/masks/{id}.png`、`<app_data>/thumbs/{id}.jpg`（256px）。GC：启动时清理无引用的 `versions`/`masks`，TTL 7 天。

### 8.4 `runtime`：并发与重试

- 全局闸门 `Semaphore(2)`（本地修图场景 2 路足够，避免中转限流与钱包暴击）。
- 超时：连接 15s，整体 600s（图像模型慢），可配。
- 重试：仅对 `429/5xx/网络错误` 指数退避（1s/3s/7s，最多 3 次）；`4xx` 参数错误不重试，直接回 `retryable=false`。
- 幂等：每个 `edit` 有 UUID，重试复用同一记录，避免重复计费统计错乱。

---

## 9. 上游 API 契约（以 gpt-image 系为准）

| 项 | 约定 |
|---|---|
| 端点 | `POST {baseUrl}/images/edits`（有图/有蒙版）、`POST {baseUrl}/images/generations`（纯文生图） |
| 传输 | `multipart/form-data`：`image`（可多张）、`mask`（PNG，带 alpha/灰度，**尺寸需与首张 image 一致**）、`prompt`、`model`、`size`、`quality`、`n`、`output_format`、`output_compression`、`background`、`moderation` |
| 常见尺寸 | `1024x1024`、`1536x1024`、`1024x1536`（`auto` 视中转而定） |
| 常见质量 | `low` / `medium` / `high` / `auto` |
| 输出 | `data[0].b64_json`（优先）或 `data[0].url`（需二次下载，注意 URL 域名白名单） |
| 计费线索 | `usage`（input/output tokens）；缺失则成本列显示"—"而非 `0` |
| 错误映射 | `401`→`AUTH`、`403`→`FORBIDDEN`、`404`→`MODEL_NOT_FOUND`、`413`→`PAYLOAD_TOO_LARGE`、`429`→`RATE_LIMIT`、`5xx`→`UPSTREAM`、`moderation_blocked`→`CONTENT_POLICY` |

> 关键约束：**mask 必须与 image 同尺寸、必须是带透明通道的 PNG**。前端导出蒙版时固定按"当前上传用的代理图尺寸"重绘，不要用屏幕坐标。

---

## 10. 构建与发布

### 10.1 本地命令

```bash
npm ci
npm run tauri dev          # 热更新开发（Windows/macOS 本机）
npm run tauri build        # 产出本机平台安装包
npm run test               # Vitest
cargo test --manifest-path src-tauri/Cargo.toml
```

> Windows 上只能产出 Windows 包；macOS 包由 CI 的 `macos-14` runner 产出（见 §11.2）。

### 10.2 产物体积预算

| 平台 | 目标 | 说明 |
|---|---|---|
| Windows `.msi`（下载引导 WebView2） | ≤ 8 MB | WebView2 由安装器按需下载 |
| Windows `.msi`（离线内嵌 WebView2） | ≈ 130 MB | 仅在需要离线安装时启用 |
| macOS `.dmg`（universal） | ≤ 25 MB | 双架构，可用 `opt-level="z"` + `strip` 压 |

> 只出这两个平台。Linux 相关 bundle target 已从配置中移除；若将来要发 Linux，需另评估 webkit2gtk 版本兼容（见 D9）。

### 10.3 依赖清单（关键）

```jsonc
// package.json（节选）
{
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "tauri": "tauri",
    "test": "vitest run",
    "lint": "eslint src --max-warnings 0"
  },
  "dependencies": {
    "react": "^19", "react-dom": "^19", "zustand": "^5",
    "@base-ui/react": "^1", "lucide-react": "^0.5",
    "class-variance-authority": "^0.7", "clsx": "^2", "tailwind-merge": "^3",
    "react-resizable-panels": "^2", "sonner": "^2",
    "@tauri-apps/api": "^2", "@tauri-apps/plugin-dialog": "^2",
    "@tauri-apps/plugin-fs": "^2", "@tauri-apps/plugin-opener": "^2",
    "@tauri-apps/plugin-updater": "^2"
  },
  "devDependencies": {
    "@tauri-apps/cli": "^2", "vite": "^6", "typescript": "^5",
    "tailwindcss": "^4", "vitest": "^2", "eslint": "^9"
  }
}
```

```toml
# src-tauri/Cargo.toml（节选）
[dependencies]
tauri = { version = "2", features = [] }
tauri-plugin-dialog = "2"
tauri-plugin-fs = "2"
tauri-plugin-opener = "2"
tauri-plugin-updater = "2"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
tokio = { version = "1", features = ["rt-multi-thread", "macros", "time"] }
reqwest = { version = "0.12", features = ["json", "multipart", "rustls-tls"], default-features = false }
image = { version = "0.25", features = ["png", "jpeg", "webp"] }
rusqlite = { version = "0.32", features = ["bundled"] }
keyring = { version = "3", features = ["apple-native", "windows-native"] }
uuid = { version = "1", features = ["v4"] }
sha2 = "0.10"
thiserror = "2"

[profile.release]        # 瘦身：见 §10.4
codegen-units = 1
lto = true
opt-level = "s"
panic = "abort"
strip = true
```

### 10.4 瘦身开关

- `opt-level = "s"` + `lto = true` + `panic = "abort"` + `strip = true`：Rust 二进制通常从 8–12 MB 降到 4–6 MB。
- 前端 `build.target = "es2022"`、关闭 sourcemap、`manualChunks` 拆 vendor。
- 图标只保留必需尺寸；`bundle.resources` 不要整目录带入。

---

## 11. GitHub Actions

### 11.1 CI（PR 质量门）— `.github/workflows/ci.yml`

覆盖：前端类型检查 + lint + 单测 +（可选）Rust fmt/clippy/test。已放在仓库内，直接可用。

### 11.2 Release（打 tag 发版）— `.github/workflows/release.yml`

矩阵：`macos-14`（universal）、`windows-latest`。Linux 不参与发版——CI 里的 ubuntu runner 只用来跑 lint/单测/编译校验（公开仓库免费、私有仓库不吃 10× macOS 倍率）。macOS 步骤见 §12。

### 11.3 Secrets 清单

| Secret | 用途 | 从哪来 |
|---|---|---|
| `APPLE_CERTIFICATE` | `Developer ID Application` 证书 `.p12` 的 base64 | 钥匙串导出后 `base64 -i cert.p12` |
| `APPLE_CERTIFICATE_PASSWORD` | 上面 `.p12` 的密码 | 导出时自设 |
| `APPLE_SIGNING_IDENTITY` | 形如 `Developer ID Application: Name (TEAMID)` | `security find-identity -v -p codesigning` |
| `APPLE_ID` | 公证用 Apple ID | 开发者账号 |
| `APPLE_PASSWORD` | **App 专用密码**（非登录密码） | appleid.apple.com → 安全 → App 专用密码 |
| `APPLE_TEAM_ID` | 团队 ID（10 位） | 开发者后台 Membership |
| `KEYCHAIN_PASSWORD` | CI 临时钥匙串口令（任意随机串） | 自造 |
| `TAURI_SIGNING_PRIVATE_KEY` | 更新包签名私钥 | `npx tauri signer generate` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 上面私钥的口令 | 自设 |
| `WINDOWS_CERT_PFX` / `WINDOWS_CERT_PASSWORD` | Windows 代码签名（可选） | 证书商 / Azure Trusted Signing |

> 若省略 Apple 相关 secret，CI 仍能出包，但产物未签名：macOS 用户需"右键 → 打开"，且 **arm64 上未签名二进制可能直接无法启动**（见 §12.3）。

---

## 12. macOS 签名与公证

### 12.1 配置（`tauri.conf.json` 片段）

```jsonc
"bundle": {
  "active": true,
  "targets": ["msi", "nsis", "app", "dmg"],
  "icon": ["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png",
           "icons/icon.icns", "icons/icon.ico"],
  "macOS": {
    "minimumSystemVersion": "11.0",
    "hardenedRuntime": true,
    "entitlements": "entitlements.plist",
    "signingIdentity": null,          // 交给 CI 的 APPLE_SIGNING_IDENTITY
    "providerShortName": null
  },
  "windows": {
    "webviewInstallMode": { "type": "downloadBootstrapper" }
  }
}
```

> ⚠️ `tauri.conf.json` 必须是**严格 JSON**（不能写注释、不能留占位符）。`release.yml` 的 preflight 用 `require()` 解析它来校验版本号，带注释会直接报语法错误。

`src-tauri/entitlements.plist`（不启用 App Sandbox，仅加固运行时）：

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key><false/>
  <key>com.apple.security.cs.disable-library-validation</key><false/>
</dict>
</plist>
```

> 若日后上 App Store（沙盒），才需要追加 `com.apple.security.network.client` 与用户选择文件的 `com.apple.security.files.user-selected.read-write`。

### 12.2 公证流程（CI 内自动完成）

1. `tauri-action` 用 `APPLE_CERTIFICATE` 建临时钥匙串并导入证书；
2. `tauri build --target universal-apple-darwin` 产出 `.app` 并用 `codesign --deep --options runtime` 签名；
3. 自动 `xcrun notarytool submit --wait`（用 `APPLE_ID` + `APPLE_PASSWORD` + `APPLE_TEAM_ID`）；
4. `xcrun stapler staple` 把票据打进 `.app`，再压 DMG。

### 12.3 无证书降级路径

- 产出未签名 DMG；README 写明：`右键 → 打开`，或 `xattr -dr com.apple.quarantine /Applications/Photnt.app`。
- Apple Silicon 对 arm64 二进制要求**至少 ad-hoc 签名**才能执行；Tauri 打包时会做 ad-hoc（`codesign -s -`），但跨机器分发仍会被 Gatekeeper 拦，必须让用户手动放行。
- 这条路只适合内测，不建议作为正式分发形态。

---

## 13. 更新机制

- 插件 `tauri-plugin-updater`：`tauri.conf.json` 配 `plugins.updater.pubkey` 与 `endpoints`（指向 GitHub Release 的 `latest.json`）。
- `release.yml` 里 `tauri-action` 会自动生成 `latest.json` 与 `.sig`，只要 `TAURI_SIGNING_PRIVATE_KEY` 在 secrets 里。
- 更新策略：启动静默检查 → 有新版提示（含体积）→ 用户确认 → 下载安装重启。**不静默强更**。
- 版本号语义：`0.x` 阶段允许破坏性变更，`1.0` 后遵循 SemVer；`tauri.conf.json` 的 `version` 与 `package.json` 必须一致（CI 里加一步校验）。

---

## 14. 质量门

| 门 | 命令 | 何时跑 |
|---|---|---|
| 类型 | `tsc --noEmit` | 每次 PR |
| Lint | `eslint src --max-warnings 0` | 每次 PR |
| 单测 | `vitest run`（stores/services 逻辑，蒙版坐标换算必须有测试） | 每次 PR |
| Rust 格式 | `cargo fmt --check` | 每次 PR |
| Rust 静态检查 | `cargo clippy -- -D warnings` | 每次 PR |
| Rust 单测 | `cargo test`（合成、羽化、错误映射、URL 校验） | 每次 PR |
| 冒烟构建 | `npm run tauri build -- --no-bundle`（ubuntu，仅验编译；发版产物只出 Win/macOS） | 每次 PR |
| 版本一致性 | tag ↔ `package.json` ↔ `tauri.conf.json` | Release |

测试重点（容易出错的地方）：蒙版坐标系与缩放换算、paste-back 边缘接缝、`baseUrl` 尾部 `/` 与 `/v1` 拼接、错误码到用户提示的映射、`usage` 缺失时的展示。

---

## 15. 里程碑

| 阶段 | 范围 | 验收 |
|---|---|---|
| **M1 会话单图生产**（1–2 周） | 新建会话 → 拖图/输提示词（可选蒙版）→ 底部追加节点 + 会话单活锁/停止 → 基于已完成节点二次创作（血缘追溯）→ 按规格导出 | 拖图提交后节点底部追加并锁定输入台；完成后可基于该节点二创形成 `↳ 基于 #1` 链路；原图只读；按规格导出尺寸/命名正确 |
| **M2 批量生产**（2–3 周） | 批次矩阵（素材×模板×规格）、成本预估与熔断、断点续跑、批次报告 | 20 张 × 2 规格排队不卡 UI；中途杀进程重启能续跑；超预算自动暂停 |
| **M3 双平台发版**（1 周） | CI 出 Windows + macOS（universal、签名公证）+ updater | 打 tag 出全部产物；Mac 双击无警告；两平台都能自动更新 |
| **M4 规模扩展**（可选） | 多 provider 路由与故障切换、风格模板库、快捷键自定义 | 切换 provider 不改 UI 代码；单 provider 挂掉自动降级 |

---

## 16. 风险登记

| 风险 | 影响 | 对策 |
|---|---|---|
| 中转不支持 `mask` 参数 | 精修退化成整图重绘 | 能力探测 + 空蒙版禁用提交 + 提示"该中转仅支持参考图重绘" |
| 模型改动蒙版外像素 | 主体被换、构图漂移 | paste-back 默认开 + 漂移保护阈值 |
| 大图 OOM（Rust 侧解码 4K RGBA ≈ 33 MB/张） | 崩溃 | 代理上传 + 流式解码 + 单任务限制 + `Semaphore(2)` |
| 中转计费不透明 | 用户不敢用 | 展示 `usage` 与估算成本；缺失时显示"—" |
| macOS 公证失败（证书/密码错） | 发版阻塞 | 公证步骤单独 job + 失败即停；证书到期前 30 天提醒 |
| API Key 泄漏 | 资产损失 | 只存 keyring；`secret_has` 不回读；日志脱敏（`sk-***`） |
| 前端 CSP 过松 | XSS 可外联 | `default-src 'self'`；图片走 `asset:` 协议白名单 |
| 微软 Store/杀软误报 | 安装受阻 | 正式发版签 Windows 证书；README 说明 |
| 两平台 WebView 差异（WebView2 vs WKWebView）：canvas 合成、字体、`OffscreenCanvas` 行为 | 同一份前端在 macOS 上蒙版错位/字体跳动 | 蒙版坐标一律归一化（不依赖 devicePixelRatio 假设）；CI 只跑 Linux 编译不够，M3 前必须在真机 macOS 上过一遍编辑闭环 |
| 批量跑飞（误点 → 烧几百张额度） | 直接损失金钱 | 矩阵展开前置确认 + 成本熔断 + 单批上限（默认 100 unit，可改） |

---

## 附录 A：命令速查

```bash
# 环境自检
node -v && npm -v && rustc -V && cargo -V
npx tauri info

# 开发
npm run tauri dev

# 只构建前端（调试 UI 用）
npm run dev

# 本机构建安装包
npm run tauri build

# 生成更新签名密钥（一次性）
npx tauri signer generate -w ~/.tauri/photnt.key

# 发版
git tag v0.1.0 && git push origin v0.1.0
```

## 附录 B：`tauri.conf.json` 参考（完整但精简）

```jsonc
{
  "$schema": "https://schema.tauri.app/config/2",
  "productName": "Photnt",
  "version": "0.1.0",
  "identifier": "dev.photnt.desktop",
  "build": {
    "beforeDevCommand": "npm run dev",
    "devUrl": "http://localhost:1420",
    "beforeBuildCommand": "npm run build",
    "frontendDist": "../dist"
  },
  "app": {
    "windows": [{
      "title": "Photnt",
      "width": 1280, "height": 820,
      "minWidth": 1024, "minHeight": 700,
      "dragDropEnabled": true
    }],
    "security": {
      "csp": "default-src 'self'; img-src 'self' asset: http://asset.localhost blob: data:; style-src 'self' 'unsafe-inline'; connect-src ipc: http://ipc.localhost",
      "assetProtocol": { "enable": true, "scope": ["$APPDATA/**"] }
    }
  },
  "bundle": {
    "active": true,
    "targets": ["msi", "nsis", "app", "dmg"],
    "icon": ["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png",
             "icons/icon.icns", "icons/icon.ico"],
    "macOS": {
      "minimumSystemVersion": "11.0",
      "hardenedRuntime": true,
      "entitlements": "entitlements.plist",
      "signingIdentity": null,
      "providerShortName": null
    },
    "windows": { "webviewInstallMode": { "type": "downloadBootstrapper" } }
  },
  "plugins": {
    "updater": {
      "pubkey": "REPLACE_WITH_PUBLIC_KEY",
      "endpoints": ["https://github.com/<owner>/<repo>/releases/latest/download/latest.json"]
    }
  }
}
```

## 附录 C：为什么不用 Electron（对照）

| 维度 | Tauri 2 | Electron |
|---|---|---|
| 安装包 | 4–15 MB | 80–150 MB |
| 运行时 | 系统 WebView2/WKWebView | 自带 Chromium |
| 内存 | 较低（但仍是多进程 WebView） | 高 |
| 跨编译 macOS | 需 macOS（同左） | 需 macOS（同左） |
| 生态/坑 | 少，遇到问题要读源码 | 多，方案成熟 |

结论：追求"小 + 系统级能力"，Tauri 合适；追求"生态成熟 + 少踩坑"，Electron 合适。本项目选 Tauri，代价是遇到 WebView 差异（尤其 macOS WKWebView 的 canvas 合成行为）要自己扛。

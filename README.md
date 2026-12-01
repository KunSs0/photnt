# Photnt

**AI 驱动的图像生产工具**：把素材和提示词送进一条可复用的生产线，产出规格化的成品图。React + Tauri 2，只发 Windows 与 macOS。

> 命名约定：仓库与标识用 `photnt`（`dev.photnt.desktop`），用户可见的显示名用 `Photnt`，macOS 产物为 `Photnt.app`。

> 设计细节见 [ARCHITECTURE.md](./ARCHITECTURE.md)。本目录当前是**框架文档 + 可直接落地的构建流水线**，尚未生成应用源码骨架。

## 生产模型

```
输入（素材·提示词·蒙版） → 加工（AI 生成/编辑·队列·重试） → 输出（规格化导出·批次报告）
```

| 环节 | 能力 |
|---|---|
| 输入 | 提示词模板、参考图（≤16 张）、蒙版、导入文件夹、素材库（SHA-256 去重） |
| 加工 | 文生图、参考图重绘、蒙版局部重绘（paste-back）、多 provider 路由、失败重试、成本熔断 |
| 输出 | 尺寸/格式/命名/落盘目录规格化导出、批量打包、版本可追溯 |

三种生产模式：**单张精修**（只改一处）、**批量变体**（一素材多版本）、**规格化交付**（一条提示词 × 多尺寸/多平台）。

## 为什么是这套栈

| 关注点 | 结论 |
|---|---|
| 产物大小 | Tauri 2 ≈ 4–25 MB，Electron ≈ 80–150 MB |
| 网络请求 | 全部走 Rust（`reqwest`），绕开 WebView CORS，API Key 不进 JS |
| 图像合成 | Rust `image` crate 做羽化与回贴，大图不在 canvas 里 OOM |
| 批量生产 | 批次 + unit 落库，断点续跑、成本熔断、绝无重复计费 |
| Key 保存 | 系统钥匙串（Credential Manager / Keychain），不落明文 |
| macOS 包 | 只能由 CI 的 `macos-14` runner 产出（Windows 无法交叉编译 darwin） |

## 目录

```
photnt/
├─ ARCHITECTURE.md                 # 框架文档（正文）
├─ README.md
├─ .github/workflows/ci.yml        # PR：类型 / lint / 单测 / cargo / 冒烟构建
└─ .github/workflows/release.yml   # tag：Windows + macOS 打包、macOS 签名公证、updater
```

## 本地开发前置

| 平台 | 需要 |
|---|---|
| 通用 | Node ≥ 20、Rust stable ≥ 1.82、Git |
| Windows | MSVC Build Tools（C++ 负载 + Windows SDK）、WebView2（Win11 自带） |
| macOS | Xcode Command Line Tools（`xcode-select --install`） |

## 常用命令

```bash
npm ci
npm run tauri dev      # 开发（热更新）
npm run tauri build    # 产出当前平台的安装包
npm run test           # Vitest
git tag v0.1.0 && git push origin v0.1.0   # 触发 release.yml
```

## 首次发版 Checklist

1. `package.json`、`src-tauri/tauri.conf.json`、`Cargo.toml` 三处 version 一致（CI 会校验）。
2. 在仓库 `Settings → Secrets and variables → Actions` 配好：
   - `APPLE_CERTIFICATE` / `APPLE_CERTIFICATE_PASSWORD` / `APPLE_SIGNING_IDENTITY`
   - `APPLE_ID` / `APPLE_PASSWORD`（App 专用密码）/ `APPLE_TEAM_ID`
   - `KEYCHAIN_PASSWORD`
   - `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
3. 推 tag → 等两个平台跑完，在 Release 草稿里逐个实测（尤其 macOS 双击是否无警告、Windows 是否被 SmartScreen 拦）。
4. 满意后把草稿 Publish；`latest.json` 与 `.sig` 会随 Release 一起更新，供应用内更新使用。

## 备注

- **只发 Windows 与 macOS**：Linux 不在发布范围（代码可编译，但不出包）。CI 里的 ubuntu runner 仅用于跑 lint / 单测 / 编译校验，省额度。
- 没有 Apple 开发者账号时 `release.yml` 仍能出包，但 macOS 产物未签名：用户需 **右键 → 打开**，且 Apple Silicon 上未签名 arm64 二进制可能无法启动（见 ARCHITECTURE §12.3）。
- 上游 API 只需 OpenAI 兼容（`baseUrl` + `key` + `model`）；中转不吃 `mask` 参数时，应用会退化为"参考图重绘"并在 UI 提示。

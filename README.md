<p align="center">
  <a href="https://getlivepage.com"><img src="assets/logo.svg" width="84" height="84" alt="活页 LivePage 标识"></a>
</p>

<h1 align="center">活页 LivePage</h1>

<p align="center">
  <b>给 AI Agent 用的发布按钮。</b><br>
  公开的格式、零依赖的命令行、自托管套件。
</p>

<p align="center">
  <a href="https://getlivepage.com">官网</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="selfhost/docs/README.md">管理员文档</a> ·
  <a href="docs/lpz-format.md">归档格式</a> ·
  <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2F422F" alt="许可：Apache-2.0"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2020-A3BC89" alt="需要 Node.js 20 或以上">
  <img src="https://img.shields.io/badge/CLI-zero%20dependencies-2F422F" alt="命令行零依赖">
</p>

---

活页是给 AI Agent 用的发布按钮。Agent 做好的网页、报告、文档，经它变成一个固定链接，内容更新后链接不变；读者提交的表单、留言、表格数据也由它收回来。

本仓库是**自托管套件**：运行你自己的活页实例所需的全部文件，加上命令行工具和公开的格式。不运行任何服务也能用它，比如在自己电脑上打开、核对一份活页归档。

> **项目现状**
>
> - **还没有公开的服务端镜像。** 本仓库不含服务端源码，不能构建镜像。公开镜像发布之前，要运行实例需要先向我们取得镜像地址：在[企业版页面](https://getlivepage.com/enterprise)提交「预约开通」，场景选「私有化部署」。命令行工具和归档工具现在就能用，不需要镜像。
> - **阿里云模块还没有在真实账号上执行过。** 它只通过了静态校验和模拟 provider 的测试，第一次使用请当作测试。
> - **IT 管理员文档目前是中文的**，索引页开头有英文摘要。

## 能用它做什么

- **运行自己的实例。** 一个应用容器加 MySQL 8 和 Redis 7，用 Docker Compose 装在一台机器上，或用 Terraform 模块装到阿里云。登录走你自己的 OIDC 身份源。
- **从 Agent 或终端发布。** 网页、PDF、Markdown 变成链接，带版本记录、私密 / 口令 / 公开三种可见范围、数据表、留言和读者提交。
- **数据随时带走。** 把一页、一个文件夹或整个工作区导出成 `.lpz` 归档，再导入另一个实例。格式有文档，也有 JSON Schema。
- **只用 Node.js 就能打开归档。** `verify` 和 `view` 不要账号、不联网、不需要任何服务在运行。
- **本地预览。** `serve` 把一个页面目录在本机跑起来，内容安全策略和数据读写规则与发布后一致。

## 快速开始

### 打开一份归档（不需要实例）

需要 Node.js 20 或以上，不用安装任何东西。

```bash
node cli/space-cli.mjs verify my-pages.lpz     # 完整吗、被改过吗、里面有什么
node cli/space-cli.mjs view   my-pages.lpz     # 只读、离线地看每一页的每一版
```

归档可能是别人给的。这两条命令都把文件当作不可信的输入，具体守到哪一步、哪些守不住，见 [`docs/lpz-view.md`](docs/lpz-view.md)。

### 本地预览一个页面目录

```bash
node cli/space-cli.mjs serve ./my-page         # http://localhost:8787
```

哪些与线上完全一样、哪些是替身，见 [`docs/local-runtime.md`](docs/local-runtime.md)。

### 运行一个实例

需要 Docker Engine 24+、Compose v2.24+、Node.js 20+，以及一个镜像地址（见上面的「项目现状」）。

```bash
node selfhost/lp.mjs deploy plan  --image <镜像>          # 只检查，不改任何东西
node selfhost/lp.mjs deploy apply --image <镜像> --yes    # 安装、启动、自检
node selfhost/lp.mjs doctor                               # 随时出一份健康报告
```

然后打开 `http://localhost:8092`。要用正式域名、接企业账号、做备份和升级，照着 [IT 管理员文档](selfhost/docs/README.md) 做。如果你是 Coding Agent，先读 [`selfhost/SKILL.md`](selfhost/SKILL.md)。

不带 `--image` 或带 `--build` 的命令需要服务端源码，在本仓库里不能用。

### 发布到自己的实例

```bash
node cli/space-cli.mjs push ./my-page --proposal <页面 id> --token <令牌> --base https://pages.example.com
```

不写 `--base`（也没设环境变量 `SPACE_BASE`）时，命令行连的是托管版，不是你的实例。

## 一个实例的组成

```text
 作者的 Agent / CLI ─┐
 作者的浏览器 ───────┼─ HTTPS ─> 反向代理或负载均衡 ─ HTTP 8092 ─> 活页应用 ─┬─> MySQL
 读者的浏览器 ───────┘           （TLS 在这里终止）                          ├─> Redis
                                                                            ├─> 文件（本机卷 / S3 / OSS）
                                                                            └─> 你的 OIDC 身份源
```

一个实例只有一个工作区，经你的身份源登录的人都进这一个。更多细节（包括哪些数据会离开你的内网）见 [`selfhost/docs/architecture.md`](selfhost/docs/architecture.md)。

## 版本对比

三种形态用的是同一个应用镜像。

| | 托管版 | 自托管（社区版，免费） | 企业私有部署 |
|---|---|---|---|
| 谁来运行 | 活页 | 你 | 你，按合同支持 |
| 工作区 | 多个 | 一个 | 多个，统一管理 |
| 可编辑的人数 | 按套餐 | 不限 | 按合同 |
| 登录 | 微信等 | 一个 OIDC 身份源 | 另有 SAML、SCIM |
| 发布、版本、协作、数据表、留言、归档 | 有 | 有 | 有 |
| 审计导出 | 无 | 无 | 有 |
| 高可用、离线安装、长期支持版本 | 不适用 | 无 | 有 |

自托管里没有依赖托管方服务的功能（微信登录与推送、小程序、支付、短信、CDN 刷新），也没有随附 PPTX、Word、压缩包的转换服务（PDF 正常）。内容审核和 AI 功能缺省关闭，可以接你自己的服务。完整清单见 [`selfhost/docs/editions.md`](selfhost/docs/editions.md)。

## 仓库内容

| 路径 | 内容 |
|---|---|
| [`selfhost/`](selfhost/README.md) | Docker Compose 文件、运维工具 `lp`（plan、apply、doctor、upgrade、rollback）、反向代理示例 |
| [`selfhost/docs/`](selfhost/docs/README.md) | IT 管理员文档：架构、容量、安装、身份、配置、备份升级、日常维护、安全、数据搬迁、排障 |
| [`selfhost/terraform/aliyun/`](selfhost/terraform/aliyun/README.md) | 阿里云 Terraform 模块 |
| `cli/space-cli.mjs` | 命令行：发布、取回、本地预览、导出、导入、核对和打开归档。单文件，零依赖 |
| [`docs/lpz-format.md`](docs/lpz-format.md) | `.lpz` 归档格式 |
| [`docs/lpz-view.md`](docs/lpz-view.md) | 不用账号打开归档 |
| [`docs/local-runtime.md`](docs/local-runtime.md) | 本地预览（`serve`） |
| [`docs/oidc-login.md`](docs/oidc-login.md) | 用 OIDC 接企业账号登录 |
| `schema/` | 页面契约与归档的 JSON Schema |

注释和文档里提到的 `src/`、`scripts/`、`test/` 属于服务端，不在本仓库。

## 托管版

不想自己运行？托管版在 [getlivepage.com](https://getlivepage.com)，通过 MCP 接入各种 Coding Agent，有免费版。

## 参与贡献

欢迎提 Issue 和 PR。本仓库从活页的内部仓库导出，所以被采纳的 PR 会先进内部仓库，再随下一次导出出现在这里。具体流程和哪些文件是生成的，见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 支持

提问和报告问题请用本仓库的 Issues，尽力回答，不承诺响应时间。请先看[排障文档](selfhost/docs/troubleshooting.md)，并附上 `lp doctor --json` 的输出（先去掉口令、令牌和读者数据）。

## 安全

漏洞请按 [SECURITY.md](SECURITY.md) 私下报告，不要发公开 Issue。把实例暴露到公网之前，请过一遍[安全核对清单](selfhost/docs/security.md)。

## 许可

本仓库的全部内容按 [Apache License 2.0](LICENSE) 授权。活页服务端及其容器镜像不在这个许可范围内，另有条款。该许可不授予 LivePage、活页的名称和标识的使用权。

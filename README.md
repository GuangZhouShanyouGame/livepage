# LivePage self-hosted · 活页自托管

LivePage publishes the pages, reports and documents that coding agents produce, gives each one a stable link, and collects what readers submit. This repository holds what you need to run your own instance and to use its command line and formats.

活页把 Agent 做好的网页、报告、文档发布成固定链接，并收集读者提交的内容。本仓库是运行你自己的实例、使用它的命令行和格式所需的文件。

> **Status · 现状**
>
> - **You need a container image.** This repository does not contain the server source, so it cannot build the image, and no public image has been released yet. Until one is, you need an image reference from us. · **需要应用镜像。** 本仓库不含服务端源码，不能构建镜像；公开的成品镜像也还没有发布。在那之前要先向我们取得镜像地址。
> - **The Alibaba Cloud module has never been applied to a real account.** Treat a first run as a test. · **阿里云模块没有在真实账号上执行过**，第一次请当作测试。

## Quick start · 快速开始

Needs Docker Engine 24+, Compose v2.24+ and Node.js 20+.

```bash
node selfhost/lp.mjs deploy plan  --image <image>          # checks only, changes nothing · 只检查
node selfhost/lp.mjs deploy apply --image <image> --yes    # installs, starts, runs the self-check · 安装、启动、自检
```

Then open `http://localhost:8092`. For a real domain, single sign-on, backup and upgrades, read the [administrator documentation](selfhost/docs/README.md) (Chinese, with an English summary). Coding agents: read [`selfhost/SKILL.md`](selfhost/SKILL.md).

Commands without `--image`, or with `--build`, need the server source and do not work from this repository. · 不带 `--image` 或带 `--build` 的命令需要服务端源码，在本仓库里不能用。

## What is here · 内容

| Path | |
|---|---|
| [`selfhost/`](selfhost/README.md) | Docker Compose files, the `lp` deployment tool, reverse proxy examples · 部署文件与 `lp` |
| [`selfhost/docs/`](selfhost/docs/README.md) | Administrator documentation · IT 管理员文档 |
| [`selfhost/terraform/aliyun/`](selfhost/terraform/aliyun/README.md) | Terraform module for Alibaba Cloud · 阿里云模块 |
| `cli/space-cli.mjs` | Command line: publish, pull, local preview, export, import, verify and open archives · 命令行 |
| [`docs/lpz-format.md`](docs/lpz-format.md) | The `.lpz` archive format · 归档格式 |
| [`docs/lpz-view.md`](docs/lpz-view.md) | Open an archive without an account · 不用账号打开归档 |
| [`docs/local-runtime.md`](docs/local-runtime.md) | Local preview (`space-cli.mjs serve`) · 本地预览 |
| [`docs/oidc-login.md`](docs/oidc-login.md) | Single sign-on · 企业账号登录 |
| `schema/` | JSON Schemas for the page contract and the archive · 页面契约与归档的 JSON Schema |

`cli/space-cli.mjs` connects to the hosted service unless you pass `--base <your instance>` or set `SPACE_BASE`. · 不写 `--base` 时，命令行连的是托管版。

Comments and documents mention files under `src/`, `scripts/` and `test/`. Those are part of the server and are not in this repository. · 注释和文档里提到的 `src/`、`scripts/`、`test/` 属于服务端，不在本仓库。

## Support · 支持

Ask questions and report bugs in this repository's issues. Answers are best effort, with no committed response time. Security problems go through [SECURITY.md](SECURITY.md), not a public issue. See [editions](selfhost/docs/editions.md) for what the self-hosted edition includes.

提问和报告问题请用本仓库的 Issues，尽力回答，不承诺响应时间。安全问题按 [SECURITY.md](SECURITY.md) 报告，不要发公开 issue。自托管包含什么、不包含什么，见 [editions.md](selfhost/docs/editions.md)。

## Licence · 许可

[Apache License 2.0](LICENSE), for everything in this repository. The server and its container image are not covered; they have their own terms. · 本仓库全部内容按 Apache License 2.0 授权；服务端及其镜像不在此范围，另有条款。

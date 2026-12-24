# 活页 LivePage 自托管 · IT 管理员文档

> **English summary.** Documentation for the person who installs and runs a self-hosted LivePage instance: architecture and data flow, sizing, installation (Docker Compose on one machine, or a Terraform module for Alibaba Cloud), single sign-on (OIDC), configuration reference, backup and upgrade, daily maintenance, security checklist, data export and import, troubleshooting, and what is not included. The documents are in Chinese; commands, variable names and file paths are the same in any language. The `lp` tool prints English. Coding agents should read [`SKILL.md`](../SKILL.md).

写给没有参与开发、但要负责装和维护它的 IT / 运维。

| 想知道 | 看 |
|---|---|
| 跑了哪些东西、谁连谁、什么数据会离开内网 | [architecture.md](architecture.md) |
| 要多大的机器、选哪种规格、受哪些用量上限约束 | [sizing.md](sizing.md) |
| 怎么装（一台机器 / 阿里云） | [install.md](install.md) |
| 怎么接企业账号、谁是管理员、有人离职怎么办 | [identity.md](identity.md) |
| 有哪些配置项、缺省值是什么 | [configuration.md](configuration.md) |
| 备份、恢复、升级、回滚 | [backup-upgrade.md](backup-upgrade.md) |
| 每天自动做什么、会删什么、平时要看什么 | [maintenance.md](maintenance.md) |
| 上线前的安全核对清单 | [security.md](security.md) |
| 把数据搬进来、搬出去 | [data-portability.md](data-portability.md) |
| 出了问题先看哪 | [troubleshooting.md](troubleshooting.md) |
| 不包含什么、支持、许可 | [editions.md](editions.md) |

更细的说明在这些文件里：[自托管 README](../README.md)（一台机器的每一步手工做法）、[阿里云模块 README](../terraform/aliyun/README.md)、[OIDC 接入](../../docs/oidc-login.md)、[归档格式](../../docs/lpz-format.md)。

## 约定

- 命令都从**仓库根目录**运行，除非另外写明。`docker compose …` 一律在 `compose.yml` 所在的目录（`selfhost/`）里运行。
- `lp` 指 `node selfhost/lp.mjs`。
- 「S」指一台机器的 Docker Compose 形态，「M」指阿里云 Terraform 模块。

## 验证到什么程度

- 这些文档里的命令、变量名和缺省值是对照代码写的。
- **M 从来没有在真实的阿里云账号上执行过 `apply`。** 它只经过静态校验和用模拟 provider 跑的测试。第一次使用请当作试运行，逐项过一遍模块 README 末尾的「第一次真实 apply 要验证的事」。
- 文中写了「没有演练过」的步骤，是按代码推出来的，请先在测试环境走一遍。

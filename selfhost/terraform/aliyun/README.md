# 活页 LivePage · 自托管 · 阿里云 Terraform（M 规格）

> **关于镜像。** 本仓库不含服务端源码，不能构建应用镜像。下文带 `--build`、`docker compose build`、`git pull` 后重新构建、`npm ci`、`smoke.sh`，以及用到 `src/`、`scripts/lpz-*.ts` 的步骤，都要有服务端源码才能执行。用成品镜像时，给 `lp` 加 `--image <镜像地址>`，手工做法见 [`docs/install.md`](../../docs/install.md)。

给要把活页装进**自己阿里云账号**的 IT / 运维看。一条 `terraform apply` 建出一整套：无状态的应用容器 + 托管 MySQL + 托管 Redis + 私有 OSS 桶 + 带 HTTPS 的负载均衡。跑的是与托管版同一个镜像，只是 `SPACE_REGION=self`；环境变量与 [`compose.yml`](../../compose.yml)（一台机器的那一套）逐项对应，区别只是三处状态换成了托管服务。

> **状态：只做过静态校验，还没有在真实账号里 apply 过。**
> 已做的：`terraform fmt` / `validate`（alicloud provider 2.7.0）、模块自带的离线测试（provider 是模拟的，不连阿里云）、开机脚本的 `bash -n` 与 shellcheck。这些证明不了阿里云会不会接受某个参数、接受之后是什么行为。
> 文末「第一次真实 apply 要验证的事」是还没被证明的假设清单，其中**对象存储一项很可能需要先升级应用**。正式使用前请先在测试账号走一遍。

```
                 ┌─────────────── 你的 VPC ───────────────────────────────┐
 用户 / Agent ──▶│ ALB（公网，TLS 在这里做）──8092──▶ ECS（Docker：活页容器）│
                 │                                     │      │      │    │
                 │                              RDS MySQL 8  Redis   OSS（内网端点）
                 └────────────────────────────────────────────────────────┘
```

| 目录 | 内容 |
|---|---|
| [`modules/stack`](modules/stack) | 模块本体：网络、RDS、Redis、OSS + RAM、ECS、ALB、应用环境变量 |
| [`m`](m) | 示例根目录：照着改 `terraform.tfvars` 就能用 |

## 为什么应用跑在 ECS + Docker 上

阿里云上跑一个无状态容器有三个现成选择：ECS 上装 Docker、ECI（弹性容器实例）、SAE（Serverless 应用引擎）。这一版选 ECS：

- **活页的运维入口都要求「在这台机器上」。** 建第一个账号（`/internal/bootstrap`）、处理举报（`/internal/ops/*`）只应答本机直连的请求，经过负载均衡的一律 404；从托管版搬数据要把归档文件送进容器再跑命令（[自托管 README](../../README.md) 里的 `docker compose exec …`）。在 ECS 上这些就是「会话管理连上去，`curl 127.0.0.1:8092` / `docker exec`」；在 ECI / SAE 上每一样都要另找办法。
- **少一层要学的服务**，费用最低，镜像放在哪个仓库都能拉。
- 代价：操作系统要自己打补丁；升级是「换一台新实例」而不是滚动发布（见「升级」）。

实例上不存任何应用数据，随时可以重建。

## 前置条件

- Terraform ≥ 1.6（或兼容的 OpenTofu），能访问 `registry.terraform.io` 下载 provider。跑模块自带的测试需要 ≥ 1.7。
- 一个阿里云账号，已开通 ECS、RDS、Redis（Tair）、OSS、ALB；ECS 系统盘加密缺省打开，需要账号开通过 KMS（没开通就设 `ecs_disk_encrypted = false`）。
- **按量付费要有余额**：创建按量付费的 ECS 要求账户现金余额加代金券不少于 100 元（[官方说明](https://help.aliyun.com/zh/ecs/user-guide/create-an-instance-by-using-the-wizard)），不够的话 apply 会在建 ECS 那一步失败，而此时 RDS、Redis 已经在计费。
- **会话管理要先开通**：实例不开 SSH 端口，登录走 ECS 的「会话管理」。这个功能是账号级的开关，第一次用要在 ECS 控制台「远程连接 → 通过会话管理远程连接」里按提示开通一次（[官方说明](https://help.aliyun.com/zh/ecs/user-guide/connect-to-an-instance-by-using-session-manager-1)）。
- 执行 Terraform 的身份需要能创建 VPC、ECS、RDS、Redis、OSS、ALB 资源，以及 **RAM 用户、自定义策略和 AccessKey**（应用访问 OSS 用）。凭据经环境变量 `ALIBABA_CLOUD_ACCESS_KEY_ID` / `ALIBABA_CLOUD_ACCESS_KEY_SECRET` 或阿里云 CLI 的 profile 提供，不写进任何文件。这一版没有给出最小权限策略。
- **镜像**：见下一节。
- 正式使用另需：
  - 两个名字：入口域（如 `livepage.example.com`）和内容域的泛域名（如 `*.pages.example.com`，必须是与入口域不同的站点）；
  - 两张证书上传到「数字证书管理服务」，拿到证书 ID（写法 `<证书 ID>-<地域>`，如 `12345678-cn-hangzhou`）；
  - 境内地域：域名要完成 ICP 备案，否则 80 / 443 会被拦。
- 选两个可用区（ALB 要求两个），并确认缺省规格在第一个可用区有售，不行就换规格或换可用区（`aliyun rds DescribeAvailableClasses`、`aliyun ecs DescribeAvailableResource`、Redis 控制台的规格列表）。

## 镜像从哪来

目前没有公开发布的成品镜像：**要自己从源码构建，推到你自己的镜像仓库**，再把地址填进 `image`。

```bash
# 在源码仓库根目录，一台装了 Docker（含 compose 插件）的机器上；构建约需 4 GB 可用内存
docker compose -f selfhost/compose.yml build space     # 产出本地镜像 livepage-space:selfhost
docker tag  livepage-space:selfhost <你的仓库>/livepage/space:<版本>
docker push <你的仓库>/livepage/space:<版本>
docker inspect --format '{{index .RepoDigests 0}}' <你的仓库>/livepage/space:<版本>   # 输出 …@sha256:…
```

- **架构要与 ECS 规格一致。** 缺省规格是 x86_64；在 ARM 机器（如 Apple 芯片的 Mac）上构建，要先 `export DOCKER_DEFAULT_PLATFORM=linux/amd64`（模拟构建会慢很多），或者改用 x86_64 的构建机。
- **仓库要让这个地域的 ECS 拉得到。** 境内地域建议放阿里云容器镜像服务（ACR）并使用它的 VPC 地址；境外的公共仓库在境内经常拉不动。
- **`image` 建议填摘要（`…@sha256:…`）而不是标签。** 实例只在创建时拉一次镜像，之后重启都用本机这一份；填摘要能保证以后每次重建实例拿到的是同一份内容。
- 私有仓库的账号用 `image_registry` 传，请用**只有拉取权限**的专用账号：它会进 Terraform state、实例自定义数据和实例磁盘（见「安全」）。

## 用法

```bash
cd m
cp terraform.tfvars.example terraform.tfvars      # 改地域、可用区、镜像
terraform init
terraform plan
terraform apply                                   # RDS 与 Redis 创建较慢，整套约 15–25 分钟
terraform output bootstrap_instructions
```

**`apply` 成功不等于应用起来了。** Terraform 建完实例就返回，不等实例里的开机脚本。应用是否就绪看两处：ALB 控制台里服务器组的健康检查变成「正常」；或者登上实例看 `/var/lib/livepage/provision.status`（见「建第一个账号」和「排查」）。

**正式使用**：填 `entry_domain`、`content_base`、`certificate_ids`，apply 之后按 `terraform output dns_records` 在你的 DNS 服务商处加两条 CNAME 指向 ALB。

**第一次试（没有域名和证书）**：不填 `entry_domain` / `certificate_ids`，入口是 `http://<ALB 的域名>`。

- **这个形态下 API 令牌是明文在网络上走的。** 所以它不是缺省行为：不填证书时，必须在 `http_only_source_cidrs` 里写明允许哪些来源地址访问（你办公网或 VPN 的出口 IP），否则 `plan` 直接报错。ALB 上会挂一张白名单，其它来源一律拒绝。写 `["0.0.0.0/0"]` 等于对全网开放明文入口，只适合没有真实内容、马上销毁的测试栈。
- 只够验证「部署通了、Agent 用 API 令牌能发布页面」：浏览器登录不了（登录 cookie 只在 HTTPS 下留得住），内容域也不能开。
- 用完请销毁，或补上域名和证书再用；试用期间发过的令牌，转正式后请作废重发。
- 测试栈建议同时设 `deletion_protection = false`，否则 `destroy` 会被拦住（见「销毁」）。

### 建第一个账号

这一步在实例上做，不经过负载均衡：

1. ECS 控制台 → 实例 → 远程连接 → **会话管理**。连上后是普通用户 `ecs-assist-user`，用 `sudo -i` 切到 root。安全组没有开 SSH 端口，也不需要密钥对。
2. `cat /var/lib/livepage/provision.status`：`ok …` 表示容器已启动并通过健康检查；`running …` 表示还在进行（首次启动要拉镜像、跑完数据库迁移）；`failed …` 见下面「排查」。
3. `livepage-bootstrap "管理员" "我们公司"` —— 返回里的 `token.plain`（`sk-space-…`）是 API 令牌，**只出现这一次**。引导口令由脚本在本机读取，不会显示出来。
4. Agent 接入：MCP 地址 `<入口地址>/mcp`，请求头 `Authorization: Bearer <令牌>`。
5. 把 `bootstrap_enabled` 改成 `false` 再 apply：引导接口不再挂载。

不要用云助手「发送命令」执行第 3 步：命令输出（含令牌）会留在云助手的执行记录里。

浏览器登录走企业账号（OIDC）：在 `extra_env` 里给 `OIDC_ISSUER` / `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET`，回调地址登记为 `<入口地址>/app/login/oidc/callback`，细节见[自托管 README](../../README.md)「浏览器登录」。处理举报的运营口用法也在那份 README 里，口令在实例的 `/etc/livepage/space.env`（`OPS_INTERNAL_TOKEN`）；用不到就设 `ops_enabled = false`。

### 排查：实例起来了但应用没起来

| 看什么 | 在哪 |
|---|---|
| 开机脚本走到哪一步、成没成 | `/var/lib/livepage/provision.status`（一行：`running` / `ok` / `failed step=<哪一步>`） |
| 开机脚本的完整输出 | `/var/log/livepage-init.log` |
| 应用自己的日志（含数据库迁移） | `journalctl -u livepage` |
| 连不上实例时 | ECS 控制台 → 实例 → 「获取实例系统日志」：失败那一行会写到系统控制台，按设计应当出现在这里（未在真实实例上验证） |

`failed` 里的 `step` 是出错的步骤：`docker`（装 Docker）、`registry-login`、`image-pull`（拉镜像）、`service`、`health`（容器起了但 15 分钟内没通过 `/healthz`，多半是连不上数据库 / Redis 或迁移失败，看 `journalctl -u livepage`）。修好原因后**直接重跑** `sudo bash /opt/livepage/provision.sh`，它可以反复执行；或者让 Terraform 重建实例：`terraform apply -replace='module.livepage.alicloud_instance.app[0]'`。

## 变量

示例根目录 [`m`](m) 暴露最常改的几项；其余是模块 [`modules/stack/variables.tf`](modules/stack/variables.tf) 的变量，要用就加到 `m/main.tf` 的 `module` 块里。地域取自 provider 的配置（`m` 里的 `region`），模块自己不再要这个变量。

| 变量 | 缺省 | 说明 |
|---|---|---|
| `zone_ids` | 必填（自建网络时） | 两个可用区；ECS / RDS / Redis 放第一个 |
| `image` | 必填 | 活页镜像地址，建议写摘要 |
| `image_registry` | `null` | 私有仓库的 `server` / `username` / `password`（用只拉取的账号） |
| `entry_domain` | `null` | 入口域；不填 = 用 ALB 域名走明文 HTTP（须同时填下一项的白名单） |
| `certificate_ids` | `[]` | 证书 ID 列表，第一张是入口域的，其余作为扩展证书；空 = 只有 HTTP |
| `http_only_source_cidrs` | `[]` | 没有证书时**必填**：允许访问明文入口的来源网段 |
| `content_base` | `""` | 内容域后缀；要配泛域名证书 |
| `extra_env` | `{}` | 原样传给容器的其它环境变量（OIDC、归档导入开关等）；模块自己管的变量覆盖不了 |
| `bootstrap_enabled` / `ops_enabled` | `true` | 引导接口 / 运营口是否挂载 |
| `deletion_protection` | `true` | 为 `true` 时 `terraform destroy` 第一步就停下，什么都不删；另有 RDS、Redis、ALB 的删除保护，非空的桶拒绝销毁 |
| `name` | `livepage` | 所有资源名的前缀 |
| `existing_network` | `null` | 用已有的 VPC 与交换机，不新建网络。**ALB 的两个交换机必须专用**，见变量说明 |
| `vpc_cidr` | `10.80.0.0/16` | 新建 VPC 的网段 |
| `app_instance_count` | `1` | 应用实例数（多于 1 台代码上支持，这个模块只按 1 台设计过） |
| `ecs_instance_type` | `ecs.u1-c1m2.large` | 2 vCPU / 4 GiB |
| `ecs_image_id` | `null` | 不填 = 最新的 Alibaba Cloud Linux 3，首次开机从阿里云内网镜像源装 Docker |
| `ecs_disk_encrypted` | `true` | 系统盘加密（账号的缺省服务密钥） |
| `ecs_metadata_hardened` | `true` | 实例元数据只允许带令牌访问（仅加固模式） |
| `docker_bridge_cidr` | `192.168.200.0/24` | 实例上 Docker 网桥的网段，不能与 VPC 重叠（重叠时 `plan` 报错） |
| `ecs_public_ip` / `ecs_egress_mbps` | `true` / `10` | 给实例一个只出不进的公网 IP；交换机已有 NAT 网关就关掉 |
| `db_instance_type` / `db_category` | `mysql.n2.medium.1` / `Basic` | RDS 规格与系列；生产建议 `HighAvailability` 加对应规格 |
| `db_storage_gb` / `db_backup_retention_days` | `20` / `7` | 存储大小 / 每日备份保留天数 |
| `db_encryption_key_id` + `db_encryption_role_arn` | `null` | RDS 云盘加密用的 KMS 密钥（RDS 创建时只收自有密钥，不填 = 不加密） |
| `db_parameters` | `{}` | 额外的 RDS 参数。时区不在这里设：建实例时就固定为 UTC |
| `data_extra_allowed_cidrs` | `[]` | 给 RDS / Redis 额外放行的网段（堡垒机等）；缺省只放行应用安全组 |
| `redis_instance_class` / `redis_engine_version` | `redis.shard.small.2.ce` / `7.0` | 1 GB 标准架构（主从）。名字相近的 `redis.shard.small.ce` 是集群架构的分片规格，不要用 |
| `oss_bucket_name` / `oss_versioning` | 自动生成 / `true` | 桶名；版本控制（旧版本保留 30 天） |
| `alb_edition` | `Standard` | ALB 版本，只接受 `Standard` / `StandardWithWaf`（基础版不能返回固定响应，见「安全」） |
| `alb_tls_security_policy` | `tls_cipher_policy_1_2_strict_with_1_3` | TLS 策略：TLS 1.2 + 1.3，只用 ECDHE 密钥交换 |
| `alb_idle_timeout` / `alb_request_timeout` | `60` / `180` | ALB 空闲 / 请求超时（秒） |

输出：`site_url`、`alb_dns_name`、`dns_records`、`app_instance_ids`、`bootstrap_instructions`、`oss_bucket`、`region`，以及标了 sensitive 的 `bootstrap_token` / `ops_internal_token`（`terraform output -raw bootstrap_token`；正常用不到，实例上的脚本自己读）。

## 建了什么、花多少钱

下表是**估算**，只为了让你对量级有数。「来源」一栏写明了哪些单价对过阿里云帮助中心、哪些没有。价格随地域、规格和活动变化，以购买页或价格计算器为准。

| 资源 | 缺省 | 月费量级 | 单价来源 |
|---|---|---|---|
| VPC、4 个交换机、1 个安全组 | — | 免费 | — |
| ECS × 1 | `ecs.u1-c1m2.large`，按量 | 约 ¥250（按 ¥0.351/时）；包月约 ¥170 | **未核对官方页**：取自社区整理的价格表 |
| ECS 系统盘 | 40 GiB ESSD | 约 ¥20–40 | **未核对**：按常见单价估 |
| RDS MySQL 8.0 | 基础系列 2 核 4 G | 约 ¥235（按 ¥0.326/时）；包月约 ¥156 | **未核对官方页**：取自社区整理的价格表 |
| RDS 存储 | 20 GB ESSD | 约 ¥20 | **未核对**：按常见单价估 |
| Redis 7.0 | 1 GB 标准架构 | 约 ¥150（¥0.21/时） | 帮助中心：[Redis 资源包介绍](https://help.aliyun.com/zh/redis/product-overview/resource-plan-overview/)里的杭州示例 |
| ALB 实例费 | **标准版** | 约 ¥106（¥0.147/时） | 帮助中心：[ALB 计费规则](https://help.aliyun.com/zh/slb/application-load-balancer/alb-billing-rules) |
| ALB 性能容量（LCU） | 按用量 | 低流量约 1 LCU ≈ ¥35（¥0.049/LCU/时） | 同上；1 LCU 是假设 |
| ALB 的公网 IP | 2 个（每个可用区一个） | 约 ¥29（2 × ¥0.02/时） | 帮助中心：[按量付费 EIP](https://help.aliyun.com/zh/eip/pay-as-you-go/) 的公网 IP 保有费；ALB 计费规则写明公网 ALB 无流量也收这笔 |
| 公网流量（ALB 出、ECS 出、OSS 出） | 按流量 | 看用量 | **未列单价** |
| OSS 私有桶 | 标准、本地冗余 | 量小时几元 | **未核对** |
| RAM 用户 + 策略 + AccessKey | 只能读写这一个桶 | 免费 | — |

合计：空载约 **¥850–950 / 月（按量）**，ECS 与 RDS 改包年包月后约 ¥700–800；流量费另计。其中 ECS 与 RDS 两项占一半以上，而这两项的单价恰恰没有对过官方页。

关于 ALB 版本：基础版实例费便宜约 ¥70 / 月，但[功能对照表](https://help.aliyun.com/zh/slb/application-load-balancer/product-overview/functions-and-features)里「重写或返回固定响应」一项基础版不支持，这个模块拦 `/internal/*` 用的正是固定响应，所以只接受标准版及以上。

## 安全上做了什么

- **入口只有 ALB。** ECS 安全组的入方向只有一条：8092，来源是 ALB 的两个交换机网段。没有 SSH 端口；实例的公网 IP 只用于出站。
- **`/internal/*` 两道拦。** 第一道在 ALB：路径 `/internal`、`/internal/*` 直接答 404（HTTP、HTTPS 两个监听都有）。第二道在应用：只应答「不带转发头、从本机来」的请求，所以两个监听都显式打开了「追加 `X-Forwarded-For`」，不依赖 ALB 的缺省值。应用只相信从 ALB 交换机网段连过来的 `X-Forwarded-For`（`TRUSTED_PROXY_CIDRS`）。
- **HTTPS**：配了证书之后 HTTP 一律 301 到 HTTPS；TLS 策略缺省是 `tls_cipher_policy_1_2_strict_with_1_3`（TLS 1.2 / 1.3，只有 ECDHE 密钥交换，没有 RSA 密钥交换和 3DES；[策略表](https://help.aliyun.com/zh/slb/application-load-balancer/user-guide/tls-security-policies)）。没有证书的明文形态必须显式开启并配来源白名单（见「用法」）。
- **RDS、Redis** 只有 VPC 内地址；放行的是「应用安全组的成员」（[RDS](https://help.aliyun.com/zh/rds/apsaradb-rds-for-mysql/set-security-group)、[Redis](https://help.aliyun.com/zh/redis/user-guide/add-security-groups) 都支持把安全组当白名单），不是交换机网段，所以与别的机器共用交换机也进不来。Redis 在 VPC 内也要口令。
- **OSS 桶**：私有、阻止公共访问、服务端加密（AES256）、版本控制；应用的 RAM 用户只有这一个桶的对象读写与列举权限。
- **实例元数据**：只允许带令牌访问（[仅加固模式](https://help.aliyun.com/zh/ecs/user-guide/view-instance-metadata/)），容器另有一条防火墙规则挡住元数据地址。
- **数据保护缺省打开**：见「销毁」。RDS 每日备份保留 7 天，Redis 每日备份。
- 口令全部随机生成（数据库、Redis、会话密钥、引导口令、运营口令），在 Terraform 里标为 sensitive，不出现在 plan 输出里。

### 口令落在哪里（这一版没有接密钥管理服务）

生成的口令、OSS 的 AccessKey、`extra_env` 里的值（如 OIDC 的客户端密钥）、私有仓库的密码，会出现在下面三处。这是这一版的已知弱点，不是「已妥善保管」：

1. **Terraform state**：全部都在，明文。示例根目录用本地 state，只适合试用；正式使用请换成带加密和锁的远端 backend（如 `oss`），并限制谁能读。
2. **ECS 的实例自定义数据（user data）**：容器的全部环境变量和仓库密码。读得到它的有：
   - 能调 `ecs:DescribeUserData` 的 RAM 身份（请收紧这个权限）；
   - **实例上的任何本机进程，不只是 root**：仅加固模式只挡得住「借应用之手伪造的请求」，本机进程照样可以先取令牌再读。所以这台实例上不要跑别的东西，也不要给不相干的人登录权限；
   - 容器里的进程按设计读不到：容器启动前会加一条防火墙规则挡住元数据地址（是否生效待首次 apply 确认，清单第 11 项）。
3. **实例磁盘**：`/etc/livepage/space.env`、`/etc/livepage/registry`、`/root/.docker/config.json`，都只有 root 可读；系统盘缺省加密。

要换掉某个口令，目前的办法是让 Terraform 重新生成（例如 `terraform apply -replace='module.livepage.random_password.ops'`），实例会随之重建。把口令放进 KMS 凭据管家、实例用 RAM 角色去取，是后续要做的事。

其它没做的：RDS 云盘加密不是缺省（RDS 在创建时只接受你自己的 KMS 密钥，见 `db_encryption_key_id`）；数据库、Redis 的连接走 VPC 内明文（应用目前没有给这两条连接配 TLS 的开关）。

## 对象存储：现状与未决问题

应用里有三种存储后端，对着阿里云 OSS 的情况：

| 后端 | 能不能对接 OSS | 说明 |
|---|---|---|
| `oss`（阿里云原生 SDK） | **这个模块用的就是它** | 托管版中国区在用的那条路。只认固定的 AccessKey，所以这里建的是 RAM 用户而不是实例角色 |
| `s3`（S3 兼容） | 目前不能 | 给了自定义端点就走路径式地址（`<端点>/<桶>/<键>`），而 OSS 的 S3 兼容接口只接受虚拟主机式（[官方说明](https://help.aliyun.com/zh/oss/developer-reference/compatibility-with-amazon-s3)），会被拒绝（`SecondLevelDomainForbidden`） |
| `fs`（本机盘） | 不涉及 | 不适合「无状态应用 + 负载均衡」，只在一台机器的 compose 里用 |

**签名版本：用的是 V4。** 阿里云已公告 OSS 的 V1 签名对 2025-03-01 之后的新账号、2025-09-01 之后新建的桶分阶段停用（[公告](https://www.alibabacloud.com/en/notice/notice_on_the_discontinuation_of_the_oss_v1_signature_algorithm_40f)），而这个模块建的正是一个新桶。应用的原生后端可以用 V4 签名（开关 `OSS_SIGNATURE_VERSION`，取值 `v1` / `v4`，自托管缺省就是 `v4`）；模块把 `OSS_SIGNATURE_VERSION=v4` 明确写进容器环境，`extra_env` 改不了它。随之而来的几条：

- **V4 把地域算进签名。** `OSS_REGION` 必须是桶真正所在的地域（`oss-<地域>` 的写法），并且与 `OSS_ENDPOINT` 是同一个地域；对不上、或者没有 `OSS_BUCKET` 时，应用拒绝启动并说明是哪一项。模块里这三项都从 provider 的地域和它自己建的桶推出来（`oss-<地域>`、`https://oss-<地域>-internal.aliyuncs.com`、桶名），不由人填写，自带测试钉住了这一点。
- **V4 的签名地址最长 7 天有效**（OSS 的上限）；应用要更长的有效期时会被截到 7 天。
- **镜像要够新。** 不认识 `OSS_SIGNATURE_VERSION` 的旧版应用会忽略它、照旧用 V1。构建镜像前确认源码里有这个开关：`grep -c OSS_SIGNATURE_VERSION selfhost/space.env.example` 应大于 0。起来之后，启动日志里 `[region]` 那一行应写着 `storage=oss(v4)`。

V4 的签名算法有单元测试对着官方文档逐项核对，但「真实的新桶认不认」只有对着真桶才能证明，所以它仍是首次 apply 的第一个检查点（见文末清单）。除了在实例上实际发布一页，源码里还有一条**缺省不跑、要显式给桶才跑**的契约测试，会用 V4 对真桶做写、读、列举、复制、删除和签名直传 / 直读（写的键都在 `contract/<随机串>/` 下，跑完自己删掉）：

```bash
# 在源码仓库的 core/space 目录下（先 npm ci）；凭据只放在这一条命令的环境变量里，不写进文件
STORE_CONTRACT_OSS_BUCKET=<桶名> STORE_CONTRACT_OSS_REGION=oss-<地域> \
STORE_CONTRACT_OSS_KEY_ID=<AccessKey ID> STORE_CONTRACT_OSS_KEY_SECRET=<AccessKey Secret> \
STORE_CONTRACT_OSS_SIGNATURE_VERSION=v4 npx vitest run src/storage/store.contract.test.ts
```

桶名是 `terraform output oss_bucket`。这条测试没有填 endpoint，走的是桶的公网地址，所以在能访问公网 OSS 的机器上跑。建议就用模块给应用建的那一对 AccessKey（在实例的 `/etc/livepage/space.env` 里）：这样同时证明了那个 RAM 用户的权限够用。

另外，上传与部分下载不经过 ALB：Agent / CLI 上传文件用的是 OSS 的签名直传地址，音视频播放会跳到 OSS 的签名直链，两者都指向桶的**公网**域名 `<桶名>.oss-<地域>.aliyuncs.com`。发布页面的人和读者的网络要能访问它。

## 数据流与出站清单

活页自己不带遥测、不查更新、不验许可证。下面是按这个模块的配置，实例会连到哪里（对照代码核过，不是猜的）：

| 去向 | 什么时候 | 备注 |
|---|---|---|
| RDS、Redis | 一直 | VPC 内 |
| OSS 内网端点 `oss-<地域>-internal.aliyuncs.com` | 一直 | VPC 内，HTTPS |
| `mirrors.cloud.aliyuncs.com` | 实例首次开机 | 阿里云内网镜像源，装 Docker |
| 你的镜像仓库 | 实例首次开机（部署时），只这一次 | 拉活页镜像；之后容器重启不再拉 |
| 你的 OIDC 身份源 | 配了 `OIDC_*` 之后，有人登录时 | 发现文档、令牌、JWKS、用户信息 |
| 任意公网 HTTPS 地址 | Agent 调 `publish_file` 并给了一个 URL 时 | 服务端去抓那个地址；只抓解析到公网 IP 的 https 地址，内网地址会被拒 |
| 阿里云云助手服务端（`100.100.0.0/16`） | 一直 | 操作系统自带的云助手 Agent，会话管理靠它 |

没配就不会连的：微信、短信、支付、AI 网关、内容审核厂商、邮件（AWS SES）、地图。托管版有两条通知钩子在生产模式下缺省指向托管方集群内的地址，这个模块已显式关掉（`KF_REVIEW_PUSH_URL=off`、`WXBOT_JOIN_PUSH_URL=off`）。

浏览器一侧：读者与作者的浏览器会直接访问上面说的 OSS 公网域名；在微信内置浏览器里打开页面时会加载微信的 JS-SDK。接入说明页（`/start`、`/examples`、`/help/*`、`/for-agents.md`）仍按托管版写，里面有指向托管版网站的链接，点了才会访问。

## 升级

1. 先在 RDS 控制台做一次手动备份（数据库迁移只有往前，没有自动回退）。
2. 构建并推送新镜像，把 `image` 改成新的地址，`terraform apply`。
3. Terraform 会**新建一台实例、把它挂进 ALB、再释放旧实例**。新实例要装 Docker、拉镜像、跑迁移，期间旧实例已被摘下，所以有几分钟不可用，请挑没人用的时候做。完成后按「排查」里的办法确认 `provision.status` 是 `ok`。

镜像只在这一步拉取。容器崩溃重启、实例重启用的都是本机已有的那一份，**不会**因为仓库里同一个标签被重新推送而悄悄升级。

任何会改变容器环境的变量（域名、`extra_env`、`bootstrap_enabled`…）也是同一个过程。

操作系统补丁：实例是可以随时重建的，最省事的办法是定期让它重建一次（缺省会用当时最新的 Alibaba Cloud Linux 3 镜像）：`terraform apply -replace='module.livepage.alicloud_instance.app[0]'`，中断时间与升级相同。

## 销毁

`deletion_protection = true`（缺省）时，`terraform destroy` **在第一步就报错停下，一样东西都不会删**。要销毁得分两步：

```bash
# 1) 先解除保护
#    terraform.tfvars: deletion_protection = false
terraform apply
# 2) 再销毁（会删除数据库、Redis 和桶里的全部文件，不可恢复）
terraform destroy
```

要留数据就先导出：RDS 备份下载或 `mysqldump`，OSS 用 `ossutil` 同步走。

为什么要这样做、它保护不了什么：

- 只靠云上的删除保护是不够的。RDS 的删除保护管的是实例，不管实例里的**数据库**：`destroy` 会按依赖顺序先删应用实例、授权、数据库、账号，最后才在受保护的 RDS 实例上失败，那时数据已经没了。所以模块里放了一道闸（[`guard.tf`](modules/stack/guard.tf)）：它依赖其它所有资源，销毁时最先轮到它，保护开着就失败，Terraform 随即停手。这个机制离线验证过（保护开着时销毁，全部资源原样留在 state 里）。
- **闸只在模块还在配置里时生效。** 把整个 `module` 块删掉再 apply、或者 `terraform destroy -target=…` 指名删某个资源，都会绕过它；此时 RDS 实例、Redis、ALB 仍有各自的删除保护，非空的桶也删不掉，但**数据库会被删**。不要用这两种方式拆一套在用的环境。
- 闸要在执行 Terraform 的机器上跑一条 shell 命令（`sh`，Windows 上是 `cmd`）。
- 数据库的名字、字符集、排序规则在 provider 里是「改了就重建」的属性，重建 = 删库再建。模块把这三项写死，并让 Terraform 忽略后两项的后续变化；不要去改它们。RDS 的时区同理（`db_time_zone`，建实例时定为 UTC，改它会重建整个实例）。

## 改了模块之后怎么自查

都不需要阿里云凭据，也不会创建任何资源：

```bash
terraform fmt -check -recursive .
(cd m && terraform init -backend=false && terraform validate)
(cd modules/stack && terraform init -backend=false && terraform test)   # 需要 Terraform ≥ 1.7
shellcheck modules/stack/files/*.sh                                       # 需要自己装 shellcheck
```

- `terraform test` 用模拟的 provider 把模块整个走一遍：三种形态（明文试用、HTTPS + 内容域、已有网络）各建出哪些资源、容器的环境变量和实例自定义数据拼得对不对、填错输入时会不会在 plan 阶段被拦下。模拟的 provider 什么参数都收，**它证明不了真实云服务的行为**。
- 开机逻辑全在 `modules/stack/files/` 下的普通脚本里（实例自定义数据只是一个把它们写到盘上再执行的壳，模板在 `templates/`），所以 `shellcheck` 可以直接查，不用先渲染。
- 改了 provider 版本约束后，重新生成各平台的校验值：`cd m && terraform providers lock -platform=linux_amd64 -platform=linux_arm64 -platform=darwin_arm64 -platform=darwin_amd64 -platform=windows_amd64`。provider 钉在 2.7.x：它更新很快，升小版本前请重读所用资源的文档。

## 已知限制

- **没有 S 规格（一台机器）的 Terraform。** 一台机器的形态请直接用[自托管 README](../../README.md) 的 compose。没有顺手做成 Terraform 的原因：compose 里的 MySQL / Redis 镜像来自 Docker Hub，境内 ECS 不配镜像加速基本拉不动；TLS 也要先定是用证书文件还是自动签发。模块里的 `files/install-docker.sh` 可以直接拿去装 Docker。
- **没有 L 规格（K8s 高可用）。**
- **没有成品镜像**，要自己构建（见「镜像从哪来」）。
- 口令在 state 和实例自定义数据里，没有接密钥管理服务（见「安全」）。
- 升级有几分钟中断（见上）；没有滚动发布、没有自动伸缩。
- RDS 缺省是基础系列（单节点）；Redis、RDS 都在第一个可用区，没有做跨可用区。
- 没有接日志服务与告警：应用日志在实例的 journald 里（`journalctl -u livepage`）。应用没起来时 Terraform 不会报错，要自己看（见「排查」）。
- 没有给出执行 Terraform 所需的最小 RAM 权限策略。
- 转换 worker（PPTX / Word / 压缩包）不在这一套里，与 compose 的限制相同。

## 第一次真实 apply 要验证的事

静态校验证明不了下面这些。首次付费测试请逐项过，哪一项不成立就是要改模块（或应用）的地方。

**先看这几项（最可能出问题）**

1. **OSS 用的是 V4 签名，要对着真实的新桶证明一次**（见「对象存储」）：应用起得来（桶、地域、endpoint 对不上时它会拒绝启动），启动日志 `[region]` 一行是 `storage=oss(v4)`；发布一页带图片和音视频的页面，上传（签名直传）、读取、音视频跳转到签名直链都成功；再跑一遍「对象存储」里那条契约测试，用的是应用自己的 AccessKey。
2. **apply 之后立刻再 `terraform plan`，应当是 No changes。** 重点看 OSS 桶：ACL、加密、版本控制、CORS 是独立资源管的，桶资源上配了 `ignore_changes`，不应再出现来回改；`alicloud_db_database` 不应出现「必须替换」（那等于删库）。
3. **数据库时区**：`SELECT @@global.time_zone;` 应为 `+00:00`（建实例时用的 `db_time_zone = "+00:00"` 被接受且生效；境内新实例不指定时是 `Asia/Shanghai`）。
4. **销毁保护**：保护开着时 `terraform destroy` 第一步就停、什么都没删；设成 `false` 并 apply 之后，`destroy` 能删干净（含开了版本控制的非空桶 `force_destroy`、RAM 用户与 AccessKey）。

**规格与参数是否被接受**

5. 缺省规格在所选可用区有售：`ecs.u1-c1m2.large`、`mysql.n2.medium.1`（基础系列）、`redis.shard.small.2.ce`（7.0，标准架构；规格名取自[规格表](https://help.aliyun.com/zh/redis/product-overview/instance-types-of-cloud-native-community-edition-instances)）。
6. RDS：建库时的排序规则 `utf8mb4_0900_ai_ci`；普通账号 + `ReadWrite` 授权够应用跑完全部迁移；用安全组放行（`security_group_ids`）后应用连得上，且同 VPC 里不在该安全组的机器连不上。
7. Redis：口令连接串 `redis://:<口令>@<地址>:6379/0` 能连上；用安全组放行（`security_group_id`）生效。
8. ECS：按名字正则 `^aliyun_3_x64_20G_alibase_` 找得到 Alibaba Cloud Linux 3 镜像；系统盘加密在账号上可用；**仅加固模式下 cloud-init 能正常取到自定义数据并执行**（要求 cloud-init ≥ 23.2.2，`cloud-init --version`）。
9. ALB：标准版实例建得出来；固定响应的写法（404、`text/plain`、正文 `Not Found`）被接受；证书 ID 的写法（`<ID>-<地域>`）被接受，扩展证书挂上后内容域能打开；TLS 策略 ID、`request_timeout = 180`、`x_forwarded_for_config` 被接受；明文试用形态下白名单（ACL）挂得上、名单外的来源确实被拒。
10. OSS：生命周期规则（含「清理过期删除标记」）被接受。

**行为是否如预期**

11. 开机脚本：`provision.status` 最终是 `ok`；Docker 从内网镜像源装得上；`docker network inspect bridge` 的网段是 `docker_bridge_cidr`；`iptables -S DOCKER-USER` 里有丢弃 `100.100.100.200` 的规则，容器里 `curl 100.100.100.200` 不通；故意填一个拉不到的镜像时，`provision.status` 是 `failed step=image-pull`，系统日志里看得到。
12. ALB 健康检查变绿（健康检查请求的 `Host` 是实例 IP，应用的 `/healthz` 要照样返回 200）；应用日志里没有 `[proxy]` 告警（说明 ALB 的回源地址确实落在它的交换机网段里，访客 IP 取对了）。
13. `/internal/*` 从公网访问是 404，包括变形写法：`/internal`、`/internal/`、`/Internal/bootstrap`、`/%69nternal/bootstrap`、`//internal/bootstrap`、`/x/../internal/bootstrap`。ALB 的路径匹配对大小写和百分号编码怎么处理没有验证过；即便某种写法绕过了 ALB 的规则，应用那一道（带转发头就拒绝）也应当返回 404，请两道都确认。
14. HTTP 会 301 到 HTTPS。
15. 会话管理连得上，`ecs-assist-user` 能 `sudo -i`；实例上 `livepage-bootstrap` 能建出账号；用返回的令牌经 MCP 发布一页、从内容域打开。
16. 重启实例后容器自己起来，且没有去拉镜像（`journalctl -u livepage`）。
17. 升级路径：改 `image` 后确实是「先建后拆」，以及实际中断多久。

**还没有答案的**

18. 执行 Terraform 的 RAM 身份最少需要哪些权限。
19. 实际月账单与上面估算的差距（尤其 ECS、RDS 两项没核对过的单价）。
20. `app_instance_count > 1` 没有试过。

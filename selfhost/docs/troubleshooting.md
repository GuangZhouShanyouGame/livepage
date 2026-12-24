# 监控与排错

## 先跑自检

```bash
node selfhost/lp.mjs doctor --base <SITE_URL> --token-file selfhost/.lp/owner-token --strict
```

它发布一张探针页，用匿名身份打开并交一行数据，导出、核对、试导入，最后删掉探针页。不带令牌只查配置，不建任何东西。从服务器以外的机器跑，才会检查「外面打不开内部接口和数据库」。

退出码：`0` 通过；`1` 失败；`2` 参数写错；`3` 出于安全拒绝执行；`4` 缺少前置条件；`5` 缺输入；`6` 部署完成但自检没过。加 `--strict` 后，警告和跳过的功能检查也算失败。

## 每一项没过是什么意思

| 检查 | 没过说明 | 怎么办 |
|---|---|---|
| `target` | 地址写错，或写成了托管版的地址 | 改 `--base` |
| `health` | `/healthz` 不是 200 | 看下面「起不来」。报证书错误就查证书 |
| `ready` | `/readyz` 回 503：进程活着，但连不上数据库或 Redis。后面的检查不再跑 | 结果里写着是哪一个（`not ready: database` 或 `not ready: redis`）。查那个服务和 `DATABASE_URL`、`REDIS_URL`；S 上看 `docker compose ps` 和 `docker compose logs mysql redis space` |
| `version` | 上传助手太旧，或代理删掉了响应头 | 更新部署文件，或从 `<SITE_URL>/cli/space.mjs` 下载 |
| `self-profile` | 只是信息：不是本机盘存储时看不出来 | 不用处理 |
| `tls` | 在非本机地址上用明文 HTTP | 配证书 |
| `http-redirect` | 80 端口没有跳到 HTTPS | 在代理上加跳转 |
| `hsts` | 只是信息，可选 | 可以在代理上加 |
| `security-headers` | 安全响应头被代理删了 | 让代理原样透传响应头 |
| `internal-proxied` | 带转发头的请求进了内部接口 | 严重。立刻在代理上拦 `/internal`，并清空 `BOOTSTRAP_TOKEN` 和 `OPS_INTERNAL_TOKEN` |
| `internal-external` | 从外面能访问内部接口 | 同上 |
| `db-ports` | 数据库端口对外开着 | 去掉端口映射，或收紧安全组 |
| `token` | 令牌错了、作废了，或属于别的实例 | 在 `/app/tokens` 建一个新的 |
| `mcp` | Agent 接口不通 | 看 `space` 日志，查代理有没有拦 `/mcp` |
| `space-cli` | 找不到上传助手 | 用 `--space-cli <路径>` |
| `publish` | 传不上去或发布没成功 | 上传地址按 `SITE_URL` 生成，确认它从你这里打得开；查代理的请求体上限、磁盘空间、用量上限 |
| `owner-read` | 取回的文件与传上去的不一样 | 查存储和代理有没有改写内容 |
| `anon-private` | **没公开的页面被匿名读到了** | 严重。先停止对外服务，再报告安全问题 |
| `anon-public` | 公开的页面打不开 | 多半是内容域的解析或泛域名证书 |
| `reader-row` | 读者交不了数据 | 看 `space` 日志 |
| `export`、`verify`、`import-dry-run` | 归档出错；显示 `skip` 是开关没开 | 见 [data-portability.md](data-portability.md) |
| `cleanup` | 探针页没删掉 | 手工删标题里带 “lp doctor probe” 的页 |

## 监控

| 看什么 | 怎么看 |
|---|---|
| 进程活着 | `GET /healthz` 回 200，适合负载均衡的存活检查。它**不检查数据库**，数据库断了它也是 200 |
| 能不能用 | `GET /readyz`：200 是数据库和 Redis 都连得上；503 是至少一个连不上，回包是 `not ready: database`、`not ready: redis` 或两个都列。每个最多等 2 秒。回包不带地址和账号，具体报错在应用日志里以 `[readyz]` 开头的行 |
| 容器状态 | `docker compose ps`，三个都应是 healthy。`space` 的 healthy 指 `/readyz` 通过：数据库或 Redis 断开时它会变成 unhealthy，恢复后自己变回来，容器不会因此重启 |
| 磁盘 | 宿主机的 `df -h`。满了会先表现为上传失败，然后是 MySQL 停写 |
| 证书 | 入口域和内容域两张的到期时间 |
| 备份 | 最近一份的时间和大小 |
| 定期自检 | 用 cron 跑 `lp doctor --json`，看退出码。带令牌时每次会建并删一张探针页 |

自托管没有随附指标采集和告警，请用上面这些接你自己的监控。

## 日志在哪

| | S（在 `selfhost/` 里） | M（在实例上） |
|---|---|---|
| 应用 | `docker compose logs -f space` | `journalctl -u livepage` |
| 数据库 | `docker compose logs mysql` | RDS 控制台 |
| 首次开机 | 无 | `/var/log/livepage-init.log`、`/var/lib/livepage/provision.status` |

S 用的是 Docker 缺省的日志驱动，不会自动轮转。请在 Docker 的 `daemon.json` 里设 `max-size` 和 `max-file`，免得日志占满磁盘。

日志里可以搜的字样：

| 字样 | 意思 |
|---|---|
| `space-web listening on` | 启动成功 |
| `缺必填配置` | 配置不全或口令太弱，拒绝启动，后面写着是哪一项 |
| `[region]` | 启动时打印的区域与存储方式，如 `storage=oss(v4)` |
| `[migrate]` | 数据库迁移 |
| `[proxy]` | 代理地址没有写进 `TRUSTED_PROXY_CIDRS`，或写的格式认不出 |
| `[instance]` | 工作区和管理员：谁被拒、他的登录标识是什么 |
| `oidc login rejected:` | 企业账号登录失败，后面是原因 |
| `[internal-source] 404` | 有请求被内部接口的来源检查挡下 |
| `[self-maintenance]`、`analytics-rollup:` | 每日清理 |
| `[mcp-401]` | Agent 的令牌不对 |

## 常见问题

**起不来，`space` 反复重启。** 看 `docker compose logs --tail 50 space`。最常见的是 `缺必填配置`；其次是连不上数据库，常见原因是只改了 `.env` 里的 `MYSQL_PASSWORD` 而没有改库里的，见 README「换数据库口令」。

**`compose` 报「没有 SESSION_SECRET」。** 没有 `.env`，或不在 `selfhost/` 目录里运行。

**`docker compose up` 或 `lp` 报找不到 `Dockerfile`。** 你的仓库里没有服务端源码。给 `lp` 加 `--image`，手工运行时加 `--no-build`。

**登录后又回到登录页。** 入口不是 HTTPS（localhost 除外），浏览器不保存登录 cookie；或者访问的域名与 `SITE_URL` 不一致。

**登录后看到「这个实例还没有准备好」。** 还没有工作区，而登录的人不在管理员名单里。按 [identity.md](identity.md) 点名管理员，或者先建第一个账号。

**登录页没有「企业账号登录」。** `OIDC_*` 三项没配齐，或者写进了 `space.env` 而不是 `.env`。其余 OIDC 报错见 [`docs/oidc-login.md`](../../docs/oidc-login.md) 的「排错」。

**一个人输错密码，大家都被锁。** `TRUSTED_PROXY_CIDRS` 没配。

**上传大文件失败。** 依次查：代理的请求体上限和超时、`STORAGE_FS_MAX_PUT_BYTES`、磁盘空间。返回 `invalid_files` 是超过了一次发布的大小上限；返回 `quota_exceeded` 是写了 `QUOTA_MODE=enforce` 并且到了存储总量上限。见 [sizing.md](sizing.md)。

**PPTX、Word、压缩包传不上去。** 自托管不带转换服务，这些格式不支持。先导出成 PDF。

**M：`apply` 成功但打不开。** 看 `provision.status`。`failed step=image-pull` 是拉不到镜像；`step=health` 多半是连不上数据库或 Redis，看 `journalctl -u livepage`。修好后运行 `sudo bash /opt/livepage/provision.sh`，可以重复执行。

## 提问时附上什么

`lp doctor --json` 的输出、镜像地址或摘要、出错前后的日志。`lp` 的输出不含口令和令牌；**日志、`.env`、`space.env` 贴出来之前请自己检查**，不要贴口令、令牌和读者数据。

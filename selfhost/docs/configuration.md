# 配置参考

## 写在哪

| 位置 | 用途 |
|---|---|
| S：`selfhost/.env` | 地址、口令、OIDC、端口。`compose.yml` 读它 |
| S：`selfhost/space.env` | 应用的其它开关，原样传进容器。可以没有这个文件 |
| M：`terraform.tfvars` 的 `extra_env` | 应用的开关和 OIDC。模块自己管理的变量不能在这里覆盖 |

- 下面标了 `.env` 的变量在 S 里**只能**写在 `.env`，写进 `space.env` 不起作用。
- 改完后：S 在 `selfhost/` 里运行 `docker compose up -d`；M 重新 plan、apply，会重建实例，有几分钟不可用。
- `space.env` 里带 `$` 的值要用单引号包起来。
- 只写在这里的开关属于自托管的支持范围。代码里还能看到许多别的环境变量，它们是托管版的功能开关，在自托管里没有测过，不要设。

## 必填

由 `init.sh` 或 `lp deploy apply` 生成；M 由模块生成。

| 变量 | 位置 | 说明 |
|---|---|---|
| `SITE_URL` | `.env` | 入口地址，缺省 `http://localhost:8092`。不是 localhost 就必须是 `https://` |
| `SESSION_SECRET` | `.env` | 登录会话和文件签名地址的密钥，至少 32 个字符。换掉它，所有人要重新登录 |
| `MYSQL_PASSWORD`、`MYSQL_ROOT_PASSWORD` | `.env` | **只在第一次建库时生效**。以后要换，先在库里改，步骤见 README「换数据库口令」 |
| `BOOTSTRAP_TOKEN` | `.env` | 建第一个账号的口令，至少 24 个字符。空 = 接口不存在。建完账号就该清空 |
| `OPS_INTERNAL_TOKEN` | `.env` | 处理举报用的口令，至少 24 个字符。空 = 接口不存在 |

`compose.yml` 已经写好、不用自己设的：`SPACE_REGION=self`、`DATABASE_URL`、`REDIS_URL`、`STORAGE_FS_DIR`（`/var/lib/livepage/objects`）。

入口不是 localhost 时，口令是示例值（`dev-only-` 开头）或长度不够，应用会拒绝启动。

## 网络与地址

| 变量 | 位置 | 缺省 | 说明 |
|---|---|---|---|
| `CONTENT_BASE` | `.env` | 空 | 内容域后缀，如 `pages.example.com`。只支持 HTTPS |
| `CONTENT_LINKS` | `.env` | 空 | `1` = 发出去的链接指向内容域。与上一项一起开 |
| `LIVEPAGE_BIND` | `.env` | `127.0.0.1` | 端口绑在宿主机哪个地址。前面有代理时不要改 |
| `LIVEPAGE_PORT` | `.env` | `8092` | 宿主机端口 |
| `TRUSTED_PROXY_CIDRS` | `.env` | 空 | 反向代理连过来的地址或网段，逗号分隔，只支持 IPv4。空 = 不相信任何转发头 |
| `INTERNAL_SOURCE_CIDRS` | `space.env` | 空 = 内置的本机与私有网段 | `/internal/*` 认哪些来源地址。一般不用改 |
| `SPACE_FIRST_PARTY_EMBED_ORIGINS` | `space.env` | 空 | 允许哪些站点把本实例的预览嵌进去，逗号分隔的 origin |

## 登录与成员

| 变量 | 位置 | 缺省 | 说明 |
|---|---|---|---|
| `OIDC_ISSUER`、`OIDC_CLIENT_ID`、`OIDC_CLIENT_SECRET` | `.env` | 空 | 三项配齐才有企业账号登录 |
| `OIDC_SCOPES` | `.env` | `openid profile email` | 申请的 scope，空格分隔 |
| `OIDC_LABEL` | `.env` | 「企业账号登录」 | 登录按钮上的字，最长 40 个字符 |
| `OIDC_ALLOWED_EMAIL_DOMAINS` | `.env` | 不限 | 只让这些邮箱域名登录，要求 `email_verified` 为真 |
| `OIDC_ALLOWED_GROUPS` | `.env` | 不限 | 只让这些组登录。组名带逗号时用 JSON 数组 |
| `OIDC_GROUPS_CLAIM` | `.env` | `groups` | 组信息在哪个 claim 里，可以用点号取嵌套字段 |
| `SELF_ADMIN_SUBJECTS` | `space.env` | 空 | 管理员，按 `sub` |
| `SELF_ADMIN_LOGIN_IDS` | `space.env` | 空 | 管理员，按 64 位登录标识 |
| `SELF_ADMIN_EMAILS` | `space.env` | 空 | 管理员，按已验证的邮箱 |
| `SELF_DEFAULT_ROLE` | `space.env` | `editor` | 其他人进来的角色：`editor` 或 `viewer`。写错了按 `viewer` |
| `SELF_GUEST_PUBLISH` | `space.env` | 关 | `on` = 免登录就能发布。见 [identity.md](identity.md) |
| `SELF_WORKSPACE_ID` | `space.env` | 空 | 指定一个已有的工作区作为实例的工作区。指定的不存在时谁也登不进来 |
| `SELF_WORKSPACE_NAME` | `space.env` | `团队空间` | 管理员登录建出来的工作区叫什么，最长 64 个字符 |
| `SELF_TERMS_URL`、`SELF_PRIVACY_URL`、`SELF_AUP_URL`、`SELF_COMPLAINT_URL` | `space.env` | 空 | 你自己的用户协议、隐私政策、使用规范、举报与投诉规则的地址（`http` 或 `https` 的完整地址）。写了，`/terms`、`/privacy`、`/aup`、`/complaint` 就跳过去；没写，那一页是一段说明：这是自托管实例，运营方还没提供这份文件。写得不对的会被忽略，启动日志里有提示。这四个地址从不显示活页托管版的条款 |
| `SAMPLE_SEED` | `space.env` | `1` | `0` = 不放示例页 |
| `REVIEW_LOGIN_USER`、`REVIEW_LOGIN_PASSWORD_HASH`、`REVIEW_LOGIN_EXTRA_ACCOUNTS` | `space.env` | 空 | 没有身份源时的临时账号密码 |

## 文件存储

| 变量 | 位置 | 缺省 | 说明 |
|---|---|---|---|
| `STORAGE_BACKEND` | `space.env` | `fs`；写了 `S3_BUCKET` 则 `s3` | `fs` 本机盘、`s3` S3 兼容桶、`oss` 阿里云 OSS |
| `STORAGE_FS_PUBLIC_URL` | `space.env` | 等于 `SITE_URL` | 上传和下载的签名地址用哪个 origin |
| `STORAGE_FS_MAX_PUT_BYTES` | `space.env` | `2147483648` | 单个文件上限，字节 |
| `STORAGE_FS_REQUEST_TIMEOUT_S` | `space.env` | `21600` | 一次上传最长多少秒，`0` = 不限 |
| `STORAGE_FS_PUT_IDLE_S` | `space.env` | `120` | 上传中途多少秒没有数据就断开 |
| `S3_BUCKET`、`S3_REGION`、`S3_ENDPOINT` | `space.env` | 空、`us-east-1`、空 | 自己的 S3 兼容桶 |
| `AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY` | `space.env` | 空 | 上面那个桶的凭据 |
| `OSS_BUCKET`、`OSS_REGION`、`OSS_ENDPOINT`、`OSS_ACCESS_KEY_ID`、`OSS_ACCESS_KEY_SECRET` | `space.env` | 空 | `oss` 时全部要写。`OSS_REGION` 带 `oss-` 前缀，必须与 endpoint 同地域。M 由模块写好 |
| `OSS_SIGNATURE_VERSION` | `space.env` | `v4` | `v1` 只留给还认 V1 签名的老桶 |
| `MEDIA_REDIRECT` | `space.env` | `fs` 时关，其余开 | 音视频是否跳转到桶的签名地址。`off` = 由应用转发 |
| `MEDIA_REDIRECT_TTL_S` | `space.env` | `600` | 上面那个签名地址有效多少秒，至少 60 |

换存储后端**不会搬走已有的文件**。换之前请先把文件搬到新的地方，或导出后重新导入。

## 数据保留与每日清理

| 变量 | 位置 | 缺省 | 说明 |
|---|---|---|---|
| `SELF_MAINTENANCE` | `space.env` | 开 | `off` = 关掉内置的每日清理 |
| `SELF_MAINTENANCE_HEAP_MB` | `space.env` | 空 | 清理子进程的内存堆上限，MB。至少 64，低于 192 按 192 算。空 = 与主进程相同 |
| `EVENTS_RETENTION_DAYS` | `space.env` | `365` | 阅读明细保留多少天。每日汇总不受影响 |

## 导入与导出

| 变量 | 位置 | 缺省 | 说明 |
|---|---|---|---|
| `SPACE_ARCHIVE_IMPORT` | `space.env` | 关 | `on` = 允许导入 `.lpz`。由 `lp` 新建的 `space.env` 里是开的 |
| `SPACE_ARCHIVE_EXPORT_WORKSPACES` | `space.env` | 空 = 关 | 哪些工作区可以导出，`*` = 全部。由 `lp` 新建的 `space.env` 里是 `*` |
| `SPACE_ARCHIVE_EXPORT_MAX_PER_PROCESS` | `space.env` | `1` | 每个进程同时导几份，每份约多用 200 MiB 内存 |
| `SPACE_ARCHIVE_EXPORT_MAX_CONCURRENT` | `space.env` | `2` | 共用一个 Redis 的所有进程合计几份 |
| `SPACE_ARCHIVE_EXPORT_DAILY_BYTES` | `space.env` | `0` = 不限 | 每个工作区每天（UTC）最多导出多少字节的归档，写不带单位的字节数。当天的第一份不管多大都放行 |

## 审核、AI、用量

| 变量 | 位置 | 缺省 | 说明 |
|---|---|---|---|
| `MODERATION_BACKEND` | `space.env` | `none` | `aliyun` 或 `rekognition` = 接云厂商审核。入口必须是公网能打开的 https 域名 |
| `ALIYUN_GREEN_ACCESS_KEY_ID`、`ALIYUN_GREEN_ACCESS_KEY_SECRET`、`ALIYUN_GREEN_REGION` | `space.env` | 空、空、`cn-shanghai` | 阿里云审核的凭据和地域 |
| `REKOGNITION_REGION`、`REKOGNITION_MIN_CONFIDENCE` | `space.env` | `us-east-1`、`60` | AWS 审核 |
| `B2B_SCAN_MODE` | `space.env` | `shadow` | 应用自带的关键词规则：`shadow` 只记录，`enforce` 会拦 |
| `AI_GATEWAY_BASE`、`AI_GATEWAY_KEY` | `space.env` | 空 | OpenAI 兼容的网关。两项都写才有 AI 功能 |
| `AI_GATEWAY_TIMEOUT_MS` | `space.env` | `8000` | 等网关多久，1000 到 120000 |
| `QUOTA_MODE` | `space.env` | 空 | 空 = 存储总量等托管版的套餐上限只记录不拦，链接数上限照拦；`enforce` = 都拦；`shadow` = 都只记录。见 [sizing.md](sizing.md) |
| `SPACE_PLAN_LIMITS` | `space.env` | 关 | 托管版的套餐限制，保持关闭 |

## 运行参数

| 变量 | 位置 | 缺省 | 说明 |
|---|---|---|---|
| `LOG_LEVEL` | `space.env` | `info` | `debug`、`info`、`silent` |
| `DB_POOL_SIZE` | `space.env` | `8` | 数据库连接数，2 到 32 |
| `DB_QUEUE_LIMIT` | `space.env` | `500` | 等连接的队列长度 |
| `DB_SELECT_TIMEOUT_MS` | `space.env` | `60000` | 单条查询的时限 |
| `REDIS_PREFIX` | `space.env` | `space:` | Redis 键的前缀。多个应用共用一个 Redis 时才改 |

## 构建镜像时才用

写在 `.env`，用成品镜像时不需要。

| 变量 | 缺省 | 说明 |
|---|---|---|
| `NPM_MIRROR` | `https://registry.npmmirror.com` | npm 源。境外机器可改成 `https://registry.npmjs.org` |
| `NODE_IMAGE` | `node:22.24.0-alpine3.25` | 基础镜像 |
| `BUILD_NODE_OPTIONS` | `--max-old-space-size=4096` | 编译时的内存堆 |

## 在自托管里没有的功能

微信登录与推送（`SPACE_WECHAT`）、支付（`SPACE_PAY_ENABLED`）、短信（`SMS_BASE`）、CDN 刷新（`SPACE_EDGE_PURGE`）缺省全关，依赖托管方的账号，不要打开。

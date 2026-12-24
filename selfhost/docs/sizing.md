# 规格与容量

## 选哪个

| | S：一台机器 | M：阿里云 |
|---|---|---|
| 适合 | 试用、小团队、只在内网用 | 不想自己管数据库和磁盘；文件放对象存储 |
| 形态 | Docker Compose，三个容器 | ALB + ECS + RDS + Redis + OSS |
| 数据库 | 同机的 MySQL 容器 | RDS，缺省基础系列（单节点） |
| 文件 | 本机盘，也可换成 S3 兼容桶或 OSS | 私有 OSS 桶 |
| 备份 | 自己做 | RDS、Redis 每日自动备份；OSS 保留旧版本 30 天 |
| 单点 | 整台机器 | 缺省仍有：1 台 ECS、单节点 RDS，都在一个可用区 |
| 费用 | 你的机器 | 估算每月 ¥850–950，另加流量；其中 ECS 和 RDS 的单价没有核对过官方价格页 |
| 验证程度 | 有端到端冒烟脚本 | **没有在真实账号上 apply 过** |

高可用（多可用区、滚动发布）和 Kubernetes 部署不在这两种规格里。

## S 的要求

| 项 | 要求 |
|---|---|
| Docker | Engine 24+，compose v2.24+（`docker compose version`） |
| Node.js | 20+，运行 `lp` 和上传助手用。只用 MCP 可以不装，但就要按 README 手工部署 |
| 内存 | 三个容器合计约 1 GB。机器建议 2 核 4 GB 起，与 M 的缺省 ECS 一致；这是留了余量的建议，不是压测结论 |
| 从源码构建镜像时 | 另要约 4 GB 可用内存 |
| 磁盘 | 镜像约 1 GB，加上发布的文件。`lp` 期望至少 3 GB 可用（用现成镜像）或 5 GB（自己构建），少于 2 GB 会停下 |
| 升级时的磁盘 | 每次 `lp upgrade` 都在本机留一份数据库和全部文件的压缩备份，请另外预留文件卷大小的空间 |
| CPU 架构 | 镜像的架构要与机器一致 |

## M 的要求

- Terraform 1.6+；一个能创建 VPC、ALB、ECS、RDS、Redis、OSS、RAM 的阿里云账号。
- 应用镜像放在这个地域的 ECS 拉得到的仓库里，建议阿里云容器镜像服务的 VPC 地址，并用摘要（`…@sha256:…`）引用。
- 缺省规格：ECS `ecs.u1-c1m2.large`（2 核 4 GB，系统盘 40 GB）、RDS `mysql.n2.medium.1`（20 GB）、Redis `redis.shard.small.2.ce`（1 GB）。
- 示例根目录 `terraform/aliyun/m` 没有把规格暴露成变量。要改，在它的 `main.tf` 里给模块传 `ecs_instance_type`、`db_instance_type`、`db_category`、`db_storage_gb`、`redis_instance_class` 等，名字见 `modules/stack/variables.tf`。
- `app_instance_count` 可以大于 1（代码支持），但只写过 1 台的情形，没有试过多台。

没有做过「多少人、多少访问量用多大机器」的压测，这里不给对照表。先按缺省规格上线，看内存和 MySQL 负载再加。

## 内置的用量上限

整个实例只有一个工作区，所以下面每一条实际都是整个实例的上限。

**缺省不拦的。** 托管版按套餐定的存储总量上限（2 GiB，所有者的信任等级在 2 以上时 20 GiB），以及转换时长、短信条数和全平台的月度总量线，在自托管上只记录、不拦：超过时审计里留一行 `quota.storage`，上传照常。**磁盘由你自己盯**（对象目录所在的盘，或桶的用量）。

**缺省照拦的。** 这几条防的是误用，和套餐无关：

| 项 | 上限 | 到了会怎样 |
|---|---|---|
| 每个页面的分享链接 | 20（建链接的账号信任等级在 2 以上时 100） | 新建被拒，`link_quota` |
| 每天新建的链接 | 50（同上，300） | 新建被拒，`link_quota` |
| 一次发布的文件合计、单个文件 | 200 MB、50 MB | 上传被拒，`invalid_files` |
| 单个直传对象（仅本机盘） | `STORAGE_FS_MAX_PUT_BYTES`，缺省 2 GiB | 上传被拒 |

`QUOTA_MODE`（写在 `space.env`，M 是 `extra_env`）可以改前两组：

| 写法 | 存储总量等托管版的套餐上限 | 链接数上限 |
|---|---|---|
| 不写（缺省） | 只记录 | 拦 |
| `QUOTA_MODE=enforce` | 拦，上传被拒并返回 `quota_exceeded` | 拦 |
| `QUOTA_MODE=shadow` | 只记录 | 只记录 |

一次发布的大小上限和 `STORAGE_FS_MAX_PUT_BYTES` 不受 `QUOTA_MODE` 影响。

归档的上限见 [data-portability.md](data-portability.md)。

`space` 进程里比较占内存的两件事：导出一份归档约多用 200 MiB，缺省同一时间只导一份；每日清理是一个独立的子进程，可以用 `SELF_MAINTENANCE_HEAP_MB` 限制它的内存。

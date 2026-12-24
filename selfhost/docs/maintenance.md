# 日常维护

## 每天自动做的事

`space` 自己每 15 分钟看一次，北京时间 01:20 之后每天跑一次汇总和清理，不用另配定时任务。那个时间机器关着，开机后会补上。失败了 2 小时后重试，一天最多试 2 次。多个实例共用一个 Redis 时只有一个会跑。

### 会删什么

这些删除**不可恢复**：

| 删什么 | 什么时候 |
|---|---|
| 回收站里的页面，包括记录和文件 | 删除满 30 天 |
| 已注销的账号 | 注销满 30 天 |
| 阅读明细 | 超过 `EVENTS_RETENTION_DAYS`（缺省 365 天），且当天的汇总已经成功 |
| 阅读回放 | 满 30 天 |
| 页面群聊的消息 | 满 30 天 |
| 没传完的上传 | 超过 24 小时 |
| 没有被提交用到的读者图片 | 超过 24 小时 |
| 过期的读者凭据、过期的免登录页面 | 到期后 |

页面的历史版本不会自动删。每日汇总的阅读统计一直保留。

### 控制它

| 想做的 | 怎么做 |
|---|---|
| 看它跑没跑 | `docker compose logs space \| grep -E 'analytics-rollup:\|self-maintenance'` |
| 现在手工跑一次 | `docker compose exec space node dist/analytics/rollup-main.js` |
| 补算最近几天的汇总 | `docker compose exec -e ROLLUP_DAYS=7 space node dist/analytics/rollup-main.js`，1 到 365 |
| 自己调度 | `space.env` 里写 `SELF_MAINTENANCE=off`，再用 cron 跑上面那条手工命令 |
| 机器内存小 | `SELF_MAINTENANCE_HEAP_MB=256`。低于 192 按 192 算；太小会让清理因内存不足失败 |

关掉它又不自己调度，已删除页面的文件和过期数据会一直留着。

M 上容器名是 `livepage`：`docker logs livepage`、`docker exec livepage node dist/analytics/rollup-main.js`。

## 不会自动做、要你安排的事

| 多久 | 做什么 |
|---|---|
| 每天 | 备份并拷到别的机器（S）；确认 RDS 备份成功（M） |
| 每周 | 看磁盘：`df -h`、`docker system df`。S 上文件卷和 `.lp/backups/` 会一直长 |
| 每周 | 看有没有待处理的举报，见下。**应用不会主动通知你** |
| 每月 | 核对「成员」页和「令牌」页，移出离职的人、作废不用的令牌 |
| 每月 | 看有没有新版本。应用不查更新 |
| 每季度 | 在测试机上恢复一次备份 |
| 到期前 | 续 TLS 证书，包括泛域名那张；续 OIDC 客户端密钥 |
| 及时 | 给宿主机和 Docker 打安全补丁。M 可以重建实例来换上新的系统镜像 |

## 处理举报

读者可以在页面上举报。自托管没有处理举报的界面，要在服务器本机上调接口。在 `selfhost/` 里：

```bash
OPS="$(grep '^OPS_INTERNAL_TOKEN=' .env | cut -d= -f2)"
curl -sS -H "x-internal-token: $OPS" -H 'x-ops-actor: it-admin' 'http://127.0.0.1:8092/internal/ops/reports?status=open'
```

下架、恢复、封禁的命令见 [自托管 README](../README.md) 的「处理举报」。

## 重启与停机

- `docker compose restart space`：重启应用，数据不受影响，登录状态保留。
- `docker compose down`：停掉全部，数据还在。
- `docker compose down -v`：**连数据一起删掉**。
- 机器重启后，容器会自己起来，前提是 Docker 设了开机启动。

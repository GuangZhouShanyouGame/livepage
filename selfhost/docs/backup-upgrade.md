# 备份、恢复、升级、回滚

## 要备份什么

| 内容 | S | M |
|---|---|---|
| 数据库 | `livepage_mysql-data` 卷 | RDS，每日自动备份，缺省保留 7 天 |
| 发布的文件 | `livepage_objects` 卷 | OSS，被覆盖和删除的旧版本保留 30 天 |
| 口令 | `.env`、`space.env` | Terraform state 和变量文件 |
| 应用镜像 | 正在用的镜像地址（最好带摘要） | 同左 |

Redis 不用备份，里面的东西都能重建。

**数据库和文件要取自同一时刻。** 只有数据库没有文件，页面打不开；只有文件没有数据库，什么都找不回来。

`.lpz` 归档不能代替备份：它不带成员账号、API 令牌、分享链接和阅读统计。

## S：做备份

在 `selfhost/` 里：

```bash
umask 077
docker compose stop space
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysqldump -ulivepage --single-transaction --no-tablespaces --routines --triggers livepage' | gzip > livepage-db.sql.gz
docker compose run --rm --no-deps -T objects-init sh -c 'tar czf - -C /var/lib/livepage/objects .' > livepage-objects.tar.gz
docker compose start space
```

连同 `.env` 和 `space.env` 一起**拷到别的机器上**，加密保存。备份里有全部内容和口令。可以写进 cron，挑没人用的时候跑；期间服务不可用，时长取决于文件多少。

确认备份可用：`gunzip -c livepage-db.sql.gz | tail -1` 应当是 `-- Dump completed …`；`tar tzf livepage-objects.tar.gz > /dev/null` 不报错。

## S：在新机器上恢复

> 命令与 `lp` 回滚时执行的相同，但「换一台机器恢复」这个完整过程没有演练过。请先在测试机上走一遍。

1. 放好与备份时**同一版本**的部署文件，把 `.env` 和 `space.env` 放回 `selfhost/`，权限设成 0600。`SESSION_SECRET` 要沿用。
2. 拉同一个镜像，并标成 compose 用的名字：`docker tag <镜像地址> livepage-space:selfhost`。
3. 在 `selfhost/` 里：

```bash
docker compose up -d --no-build objects-init mysql redis      # 等 docker compose ps 里 mysql 变成 healthy
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -e "DROP DATABASE IF EXISTS livepage; CREATE DATABASE livepage CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"'
gunzip -c livepage-db.sql.gz | docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot livepage'
docker compose run --rm --no-deps -T objects-init sh -c 'cd /var/lib/livepage/objects && tar xzf - && chown -R 1001:1001 .' < livepage-objects.tar.gz
docker compose up -d --no-build space
```

第二条会**清空目标机器上的 `livepage` 库**，只在新机器或确定要覆盖时运行。

4. 用 `lp doctor` 自检，再打开几个真实页面看图片在不在。

## S：升级

```bash
node selfhost/lp.mjs upgrade --image <新镜像地址> --yes
```

它依次做：

1. 确认现在是健康的，把当前镜像另存为 `livepage-space:rollback-<时间>`。
2. 拉新镜像。失败就停在这里，旧版本继续服务。
3. 停掉 `space`，**从这里开始不可用**。
4. 备份数据库、全部文件、`.env`、`space.env` 到 `selfhost/.lp/backups/<时间>/`，并校验。备份不合格就放弃升级，重新启动旧版本。
5. 启动新版本。新版本的数据库迁移在启动时自动执行。
6. 跑 `lp doctor`。

不加 `--image` 表示从源码构建新镜像，要有服务端源码。升级之前请先把部署文件（`compose.yml`、`lp.mjs` 等）也更新到同一版本，不要覆盖 `.env` 和 `space.env`。

要注意：

- **备份在同一台机器上，没有加密**，只靠 0600 权限保护。请拷走一份。可以用 `--backup-dir <目录>` 换位置。
- 旧备份和旧的 `rollback-` 镜像不会自动清理，盘会慢慢满。确认新版本没问题后自己删。

## S：回滚

```bash
node selfhost/lp.mjs upgrade --rollback selfhost/.lp/backups/<时间> --yes
```

它把数据库、文件、`.env`、`space.env` 和镜像**一起**恢复到备份那一刻，并清空 Redis。

**备份之后写进来的数据全部丢失**：新发布的页面、读者提交、留言、成员变动。所以升级后尽快验证，发现问题尽早回滚。

只换回旧镜像、不恢复数据库是不行的：数据库迁移只能往前，旧版本可能跑不了新的表结构。

## M：升级与回滚

`lp upgrade --target aliyun` 只打印步骤，不做任何改动。步骤是：

1. 在 RDS 控制台做一次手动备份，等它显示完成。
2. 把变量文件里的 `image` 改成新镜像的摘要，旧摘要记下来。
3. `lp deploy plan --target aliyun --var-file <文件>`。应当只看到应用实例被替换，RDS、Redis、OSS **没有**改动；有就停下。
4. `lp deploy apply --target aliyun --yes`。有几分钟不可用。
5. 登上新实例确认 `/var/lib/livepage/provision.status` 是 `ok`，再跑 `lp doctor --strict`。

回滚：把 `image` 改回旧摘要再 plan、apply。新版本已经迁移过数据库的话，要先用第 1 步的备份恢复 RDS。备份之后的数据同样会丢。

以上在真实账号上没有执行过。

## 升级基础组件

MySQL、Redis 的版本写死在 `compose.yml` 里，跟着部署文件一起升级。自己改版本号之前先做备份，MySQL 的数据目录升级后不能降回去。

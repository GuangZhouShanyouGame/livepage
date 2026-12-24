# 数据导出与导入

归档格式是 `.lpz`：一个 zip 文件，里面是普通文件和 JSON，格式公开在 [`docs/lpz-format.md`](../../docs/lpz-format.md)。不用账号、不联网，用 `space-cli.mjs` 就能核对、查看和解开，见 [`docs/lpz-view.md`](../../docs/lpz-view.md)。

上传助手有两种拿法：仓库里的 `cli/space-cli.mjs`，或从实例下载 `<SITE_URL>/cli/space.mjs`。两者功能相同，需要 Node.js 20+。

## 带什么、不带什么

| 带 | 不带 |
|---|---|
| 页面、每一版的文件和说明 | 成员账号和权限 |
| 数据表、读者提交的行、留言、读者上传的图片 | API 令牌 |
| 文件夹、好看地址 | 分享链接、口令（导入后重新生成） |
| 页面和版本的 id（保持不变） | 阅读统计 |

归档里的读者用假名表示，留言和提交的内容是原文，可能有个人信息。**归档不加密**，请按敏感文件保管。

## 谁能做

工作区的所有者，或者自托管实例里的负责人，用他本人的登录会话或 API 令牌。普通成员和 OAuth 连接器都不行。

## 开关

由 `lp` 部署的已经打开。手工部署的在 `space.env` 里写：

```bash
SPACE_ARCHIVE_EXPORT_WORKSPACES=*
SPACE_ARCHIVE_IMPORT=on
```

## 从自己的实例导出

```bash
export SPACE_TOKEN="$(cat <令牌文件>)"
node cli/space-cli.mjs export --workspace --out livepage.lpz --base <SITE_URL> --dry-run   # 先看会带多少
node cli/space-cli.mjs export --workspace --out livepage.lpz --base <SITE_URL>
node cli/space-cli.mjs verify livepage.lpz
```

只导一页用 `--proposal <页面 id>`，只导一个文件夹用 `--folder <文件夹 id>`。加 `--versions current` 只带当前版本。

**一定要写 `--base`**（或设 `SPACE_BASE`）。不写的话，上传助手连的是托管版。

## 每份归档的上限

| 项 | 上限 |
|---|---|
| 页面 | 500 |
| 版本合计 | 5000 |
| 文件条目 | 20000 |
| 解压后总大小 | 2 GiB |

整个工作区超过上限时，导出会自动分成 `livepage.part01.lpz`、`livepage.part02.lpz` 等，每一份都是完整的归档，**全部导入才是整个工作区**。单独一页就超限时，命令会列出它的 id 和单独导出的命令。

其它限制：每个工作区每分钟最多导出 10 次、导入 10 次，`--dry-run` 也算；一次导出最长 60 分钟；同时导出的份数到上限时命令会自己排队。

## 从托管版搬到自托管

1. **在托管版导出。** 由空间负责人本人操作，令牌在托管版控制台建：

   ```bash
   node cli/space-cli.mjs export --workspace --out cloud.lpz --base <托管版地址> --token <托管版令牌>
   ```

   托管版按工作区开放导出。返回 `not_enabled` 表示你的工作区还没开放，请联系托管版支持。
2. **准备好自托管实例**，先不要让其他人登录：有人进到空工作区时会放 5 张示例页。或者写 `SAMPLE_SEED=0`。
3. **试导入**，不写任何东西，只出报告：

   ```bash
   node cli/space-cli.mjs import cloud.lpz --base <SITE_URL> --token <自托管令牌> --dry-run
   ```
4. **导入**：去掉 `--dry-run`。有几份就都列上，或者给一个目录。中途断了，重跑同一条命令会接着导。想让页面先都变成私密，加 `--private`。
5. **核对**：看报告里有没有被拒的页，打开几个页面，看数据表的行数。
6. **通知大家**：成员用企业账号重新登录；分享链接和口令都是新的，**旧的托管版链接不会跳转到这里**。

归档很大、或者代理对上传有时间限制时，在服务器本机上导，不经过 HTTP。在 `selfhost/` 里：

```bash
docker compose exec -T space sh -c 'cat > /tmp/import.lpz' < cloud.lpz
docker compose exec -T space node dist/archive/cli-main.js archive-import --workspace <工作区 id> --file /tmp/import.lpz --dry-run
docker compose exec -T space node dist/archive/cli-main.js archive-import --workspace <工作区 id> --file /tmp/import.lpz
docker compose exec -T space rm /tmp/import.lpz
```

要注意：

- 导入的内容**不再经过审核**，只导入你信任的归档。
- 一个页面 id 在一个实例里只能属于一个工作区。
- 归档里成员写的东西都记在导入的那个人名下。

## 从自托管搬走

同样的归档可以导进另一个自托管实例。导进托管版要看托管版有没有给你的工作区打开导入，请先问清楚。

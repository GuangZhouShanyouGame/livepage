# 活页归档 `.lpz`（livepage-archive/v1）

一份 `.lpz` 是一页、一个文件夹或一整个工作区的可携带副本：每一版的原始文件、数据表与读者写回、留言、读者上传的图，打成一个 zip。它回答的是「我的内容能不能带走」——带走之后可以留档、可以离线看、可以导进另一个活页实例（自己部署的也算）。

这份文档是格式的规格。实现在 `src/archive/`：

| 文件 | 做什么 |
| --- | --- |
| `format.ts` | 常量、上限、路径规则、每个 JSON / NDJSON 文件的形状（zod）。改字段先改这份规格。 |
| `write.ts` | 从仓储与对象存储流式写出一份归档。 |
| `read.ts` | 打开、校验、逐个读归档里的文件。只用 Node 内置模块与 zod，不依赖服务端 —— 导入、离线查看器、命令行共用它。 |
| `service.ts` / `routes.ts` | 开关、判权、限频、占用与看门狗、审计，`GET /api/export`。 |
| `import.ts` | 把一份归档导入一个工作区（§12）。只经仓储与对象存储两个接口。 |
| `import-service.ts` / `import-routes.ts` / `cli-main.ts` | 导入的开关、判权、审计，`POST /api/import` 与服务器上的 `archive-import`。 |
| `compare.ts` | 逐个条目比较两份归档；往返判据与它的允许清单（§12.9）。只依赖 `read.ts` 与 `format.ts`。 |
| `parts.ts` | 把分份导出的一套归档（§13）合成一份来看：排顺序、查是不是完整的一套、给比较器一个合起来的视图。只依赖 `read.ts` 与 `format.ts`。 |

`manifest.json` 与 `page.json` 的 JSON Schema 公开在 `/schema/lpz-manifest.v1.json` 与 `/schema/lpz-page.v1.json`（与 `read.ts` 校验用的是同一份定义）。

## 1. 容器

- 标准 zip，后缀 `.lpz`，媒体类型 `application/vnd.livepage.archive+zip`。改后缀成 `.zip` 可以直接解开看。
- 条目名是相对路径：正斜杠，UTF-8，没有 `.`、`..`、空段、反斜杠、控制字符，不以 `/` 开头或结尾，UTF-8 编码后最长 1024 **字节**（不是字符数：一个汉字占 3 字节）。没有目录条目，没有重名。两个条目的数据区不许重叠。每个条目本地文件头里的名字与中央目录里的逐字节相同。
- 压缩方式只有 store（0）与 deflate（8）。已经压过的格式（图片、视频、字体、压缩包、Office 文件）原样存。
- **不用 ZIP64**。v1 的上限（§8）让一份归档远离 4 GiB 与 65535 个条目；读的一侧遇到 ZIP64 直接拒收。不加密。
- 每个条目的时间戳固定为 2000-01-01，权限固定 0644：同一份内容在同一个时刻导两次，逐字节相同（只有 `manifest.json` 的 `created_at` 随时间变）。
- JSON 文件：键按字典序、两格缩进、末尾换行、UTF-8、时刻一律 ISO 8601 UTC（`2026-12-18T08:00:00.000Z`）。
- NDJSON 文件：每行一个 JSON 对象，键按字典序；**第一行是表头**（`kind` 说这是什么文件），其余每行一条记录。
- **`manifest.json` 是最后一个条目**，它列了其余每个文件的大小与 sha256。其余条目的先后不属于格式（此刻的写法是先各页的内容，再各页的 `page.json`，最后 `workspace.json` / `folder.json` —— 指向别的页的 id 要等那些页写没写进来定了才写得出），读的一侧按路径取，不按顺序。
- **zip 注释**（文件最末尾）是一行 `livepage-archive/v1 manifest-sha256=<64 位十六进制>`，钉住 `manifest.json` 本身。导出是边打包边下发的，断在半路的文件没有这一行 —— 没有这一行的文件就是不完整的，读的一侧拒收。

校验一份归档 = 读注释 → 核对 `manifest.json` 的 sha256 → 核对 `manifest.files` 与 zip 里的条目一一对应、大小相同 → 逐个文件核对 sha256。前三步在打开时做（只读文件尾与目录），最后一步是 `verify()`（要把每个文件读一遍）。

## 2. 目录结构

导出整个工作区时的样子（按页 / 按文件夹导出的差别见下）：

```
manifest.json                                   清单：范围、计数、每个文件的 sha256、没带进来的东西
workspace.json                                  工作区的名字与资料、文件夹、成员名单（只在按工作区导出时有）
pages/
  01KA…PAGE/                                    一页一个目录，目录名 = 页面 id
    page.json                                   这一页的设置、版本清单、数据表设置
    versions/
      01KB…V1/                                  一版一个目录，目录名 = 版本 id
        version.json                            这一版的元数据、页面契约、文件清单
        files/                                  这一版上传时的原始文件，路径与字节原样
          index.html
          css/site.css
          img/cover.png
      01KB…V2/
        version.json                            没过审 / 没传完 / 已撤回的版本只有这一个文件
    data/
      prices.ndjson                             底表（Agent / 作者写的行）
      signup.ndjson
      signup.rows.ndjson                        读者与成员写回的行（一行都没有就没有这个文件）
    feedback.ndjson                             留言与反馈（一条都没有就没有这个文件）
    files.ndjson                                读者上传的图的登记（一张都没有就没有这个文件）
    files/
      01KC…FILE.jpg                             读者上传的图（平台重编码后的 JPEG）
      01KC…FILE.thumb.jpg                       缩略图
```

- 按文件夹导出：没有 `workspace.json`，有 `folder.json`（这个文件夹自己的资料）。
- 按页导出：两个都没有，只有 `manifest.json` 与 `pages/<id>/`。
- `derived/` 这个名字留给以后（逐页图、缩略图、转换出的文本这类可以重新生成的东西）；v1 不写它。
- 两条所有文件都守的上限（§8）：`.ndjson` 的**一行不超过 4 MiB**；任何 JSON 文件、任何一行 NDJSON 的**对象 / 数组嵌套不超过 64 层**。写的一侧不写超了的东西（记在 `skipped` 里，§7），读的一侧遇到就拒收。

## 3. id

页面、版本、版本文件、数据表、写回行、留言线程、留言事件、读者上传的图、文件夹、工作区、成员（用户）的 id **原样保留**。导入方可以原样用，也可以重新编号 —— 重新编号时要把这些引用一起改：

| 谁引用 | 指向 |
| --- | --- |
| `page.json` `current_version_id` · `versions[].id` | 版本 |
| `page.json` `folder_id` · `copied_from_proposal_id` | 文件夹 · 页面（可能不在这份归档的范围里；来源页没写进这份归档、导出者此刻也看不到时为 `null`） |
| 写回行 `version_id` · 留言 `version_id` | 版本（可能是已经不在的旧版） |
| 留言 `artifact_id` | `version.json` `files[].id` |
| `files.ndjson` `row_id` · `table_id` | 写回行 · 数据表 |
| 写回行 `row` 里图片字段的值 | `files.ndjson` 的 `id`：**一个字符串**，多张图用英文逗号连起来（`"01KC…A,01KC…B"`），一张图就是一个 id，没传图是空串或没有这一列 |
| `folder.cover_proposal_id` · `hero_proposal_id` · `layout` 里的 `p:<id>` | 页面（只会是这份归档里有的页，见 §4.2） |
| `created_by` · `updated_by` · `decided_by` · 作者的 `user_id` | 用户（`workspace.json` 的 `members[].user_id`；已经离开的成员不在名单里） |

读者不保留 id，见 §5。

## 4. 各个文件

所有对象都允许出现这里没写的字段（§9）。「可空」= 值可以是 `null`。

### 4.1 `manifest.json`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `format` | 字符串 | 固定 `livepage-archive/v1` |
| `created_at` | 时刻 | 导出的时刻 |
| `generator` | 字符串 | 写它的实现，如 `livepage-space/lpz-writer-1` |
| `source.base_url` | 字符串 | 导出它的实例的入口地址，没有末尾斜杠 |
| `source.region` | 字符串 | 实例所在的区（`cn` / `us`） |
| `source.service_version` · `source.commit` | 字符串，可空 | 实例的版本与提交；实例不知道自己的构建号时为 `null` |
| `scope.kind` | `page` / `folder` / `workspace` | 导出的范围 |
| `scope.id` | 字符串 | 页面 id / 文件夹 id / 工作区 id |
| `scope.workspace_id` | 字符串 | 内容所在的工作区 |
| `scope.name` | 字符串 | 页面标题 / 文件夹名 / 工作区名 |
| `scope.versions` | `all` / `current` | 每一版都带，还是每页只带当前生效版 |
| `scope.part` | 对象，可选 | 只有分份导出整个工作区的归档才有（§13）：`{after, next, readers?}`。`after` = 这一份从哪一页之后开始（`null` = 从头），`next` = 这一份管到哪一页（`null` = 后面没有了，这是最后一份），`readers` = 这一份里读者假名的代号（§5）。没有这个字段 = 一份完整的导出。不认识它的读的一侧照常打开：每一份本身就是一份合规的归档 |
| `counts` | 对象 | `pages` `versions` `version_files` `tables` `base_rows` `reader_rows` `feedback_threads` `feedback_events` `reader_files`，以及 `entries`（`files` 的长度）与 `bytes`（它们解压后的字节数之和） |
| `pages[]` | 数组 | `{id, title, dir, self_only?}`，按 id 排序；`dir` 是这一页的目录前缀。`self_only`（布尔，可选）与那一页 `page.json` 的 `self_only` 同值：`true` = 这一页在源站是「仅自己」，导入方与查看器不用逐页打开 `page.json` 就认得出（规矩见 §4.3）。没有这个字段的归档以 `page.json` 为准 |
| `skipped[]` | 数组 | 没带进归档的东西，见 §7 |
| `files[]` | 数组 | `{path, size, sha256}`：`manifest.json` 之外的每一个文件，按 path 排序 |

### 4.2 `workspace.json`（按工作区导出）

| 字段 | 说明 |
| --- | --- |
| `format` | 固定 `livepage-archive/v1` |
| `workspace` | `id` `name` `kind`（`personal` / `team`）`slug` `profile`（建空间时填的资料：名称、行业、用途）`home_visibility` `reader_comments` `reader_capsule` `created_at` |
| `folders[]` | 见下 |
| `members[]` | `user_id` `role`（`owner` / `editor` / `viewer`）`name`（账号昵称）`display_name` `title`（负责人填的实名与岗位）`joined_at` |

文件夹（`folders[]` 的每一项，也是 `folder.json` 的 `folder`）：`id` `name` `intro` `cover_proposal_id` `hero_proposal_id` `visibility` `paths`（指向它的好看地址）`layout` `created_by` `created_at`。

`layout` 是文件夹门户的排版：`{pinned: [ref…], sections: [{title, items: [ref…]}], rest: "auto" | "none", hidden: [ref…]}`，`ref` 是 `p:<页面 id>` 或 `l:<外链 id>`（外链本身是实例一侧的配置，不在归档里）；没排过版就没有这个字段。

**文件夹里指向页面的 id 只留这份归档里有的页**：`cover_proposal_id` / `hero_proposal_id` 指向的页没进归档（已删的、别的工作区的、按文件夹导出时不在这个夹里的、导出过程中被删掉的）⇒ `null`；`layout` 里这样的 `p:` 引用整项去掉。归档里不会出现没写进来的页的 id。

`folder.json`（按文件夹导出）：`{format, workspace_id, folder}`。

### 4.3 `pages/<id>/page.json`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `format` | 字符串 | 固定 `livepage-archive/v1` |
| `id` · `workspace_id` · `title` | 字符串 | |
| `folder_id` | 字符串，可空 | 页面行上记的文件夹 id，原样。它指的文件夹不一定在这份归档里：只导一页的归档不带文件夹；源站已经删掉的文件夹不在 `workspace.json` 的 `folders` 里，而旧的页面行上可能还留着它的 id。导入方只认此刻确实在目标工作区的文件夹，别的落在「未放入文件夹」（12.6 的 `folder_not_here`） |
| `created_by` | 字符串，可空 | 用户 id |
| `created_at` · `updated_at` | 时刻 | `updated_at` = 建页、各版的创建与发布、各表的更新里最晚的那个。表的那一份取的是写表那一刻读到的（就是 `tables[].updated_at` 写的那个值）：导出途中被写过的表，页面的时间跟着它，不停在开写之前读到的那个值；导出途中没人写的页，这个值与只读一次算出来的相同 |
| `visibility` | `private` / `passcode` / `public` | **口令本身不在归档里**：导入方给 `passcode` 的页重新生成一个 |
| `indexable` `internal` `allow_copy` `reader_subscribe_off` | 布尔 | 与 REST / MCP 同名的页面设置 |
| `self_only` | 布尔 | 「仅自己」：这一页在源站只有作者本人（`created_by`）和空间负责人看得到，别的成员看不到。见下面「仅自己的页」 |
| `suspended` | 布尔 | 被举报暂停中（写这一页时读到的状态）；暂停中的页版本文件不带（§7）。每一版到底带没带，以 `versions[].files_included` 为准 |
| `page_style` `poster_preset` `notify_override` | 字符串，可空 | |
| `share_card` `reader_view` `update_cadence` `assistant` | 对象，可空 | 分享卡、读者端按页设置、更新频率、页面助手设置，原样。哪一项嵌得太深（放进 `page.json` 后超过 64 层，§8）就写成 `null`（= 没设过），`skipped` 里记一条 `page_field`（§7） |
| `copied_from_proposal_id` | 字符串，可空 | 这一页复制自哪一页。按**真的写进来的页**判，不按开始导出时的打算：来源页写进了这份归档 ⇒ 留；没写进来（不在范围里）但导出者此刻看得到 ⇒ 留；其余（已删的 —— 包括导出过程中才删的、别的工作区的、看不到的）⇒ `null`。**归档里出现的页面 id，要么是写进来的页，要么是导出者此刻看得到的页** |
| `paths[]` | 字符串数组 | 指向这一页的好看地址（如 `/pricing`） |
| `current_version_id` | 字符串，可空 | 读者此刻看到的那一版。可能指向一个没写进归档的版本（`skipped` 里有它的 `kind: version` 那一条，§7）：那时 `versions[]` 里没有它，导入方按「还没有生效版」处理 |
| `data_revision` | 整数 | 页面数据的修订号 |
| `versions[]` | 数组 | `{id, seq, status, dir, files_included}`，`seq` 升序；`dir` 相对这一页的目录。`files_included` 记的是写的时候真的做了什么（§7） |
| `tables[]` | 数组 | 每张表的设置，见下 |
| `feedback` | 对象 | `{file, threads, events}`；没有留言时 `file` 为 `null` |
| `reader_files` | 对象 | `{file, count}`；没有图时 `file` 为 `null` |

`tables[]` 的每一项：`id` `name` `file` `rows_file`（没有写回行时为 `null`）`columns` `revision` `row_count` `bytes`，以及表的设置 —— `append_open` `members_only` `append_role` `append_review` `reader_rows` `assign_col` `access_rules` `member_import` `expose` `group_cols` `identity` `identity_visibility` `per_reader` `vote_key` `form_schema`（表单字段定义；`null` = 普通数据表）`amount` `table_class` `column_meta` `created_by` `updated_by` `created_at` `updated_at`。名字与取值同 MCP 的 `set_data` / `set_form`。

**仅自己的页**（`self_only: true`）。源站的规矩是：同一个空间里只有作者本人和**空间负责人**看得到这一页（负责人不受限，2026-12-18 定）。能导出的只有空间负责人（§10），他在产品里看得到这些页，所以归档里**会有成员设成「仅自己」的页**，`page.json` 与 `manifest.pages[]` 都标着 `self_only: true`，作者是 `created_by`。

- **导入方必须保持，绝不放宽**：`self_only: true` 的页导入之后仍是「仅自己」，而且**只归导入的那位负责人本人看得到**。归档里的 `created_by` 只是一个 id：目标空间里有 id 相同的成员也不把这一页归给他 —— 归档是可以手工拼的，一个 id 对得上不足以证明那是同一个人。不许因为导入变成全体成员可见；目标实例没有这一档时，只给导入者本人看或者不导这一页。
- 查看器与任何把归档转给别人的流程要把这些页标出来：它们是某位成员没打算给同事看的内容。

### 4.4 `pages/<id>/versions/<vid>/version.json`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `format` `id` `proposal_id` | 字符串 | |
| `seq` | 整数 | 第几版 |
| `status` | 字符串 | 源站的版本状态：`published` `preview_ready` `revoked` `review` `moderating` `uploading` 等 |
| `is_current` | 布尔 | 是不是 `page.json` 的 `current_version_id` |
| `created_by` | 字符串，可空 | 用户 id |
| `created_at` · `published_at` · `revoked_at` | 时刻（后两个可空） | |
| `hold` · `quiet` | 布尔 | 先不上线 · 这次不提醒 |
| `note` · `sample_key` | 字符串，可空 | |
| `tags[]` | 数组 | 指着这一版的版本标签：`{id?, name, title, note, created_at, moved_at}`。`id`（可选的增补字段）是源站的标签 id；没有它的归档按 `name` 认（一页里标签名唯一） |
| `manifest` | 对象，可空 | 这一版的页面契约：**只带下面名单里的键**（字段的含义见 `/schema/livepage.v1.json`），不是平台存的那一份整个照抄 |
| `files_included` | 布尔 | `false` = 这一版没有带全文件：通常是只有元数据；极少数是写到一半被拦下（§7），那时 `files[]` 里已经写进去的几个仍标着 `included: true` |
| `files_skip_reason` | 字符串，可空 | 为什么没带（全）文件，见 §7 |
| `files[]` | 数组 | `{id, path, size, sha256, mime, kind, role, included, skip_reason?}`，按 path 排序 |

带进来的文件在 `files/<path>`，字节与上传时一致；它在 `manifest.files` 里登记的 sha256 与这里的 `sha256` 相同（写的一侧边读边算，对不上就中止导出）。

`manifest` 带的键（`format.ts` 的 `LPZ_VERSION_MANIFEST_KEYS`，名单之外的一律不带；值原样）：

`title` `customer` `kind` `scene` `entry` `mobileEntry` `sourceEntry` `downloads` `share` `sections` `notes` `render` `theme` `theme_switch` `chrome` `reader` `images` `lang` `note` `cta` `demos` `actions` `fill` `name` `folder` `folder_link` `path` `forms` `analytics` `update_cadence` `tag` `assistant`

- 都是作者（或他的 Agent）发布时声明的内容与展示设置。其中 `sourceEntry`（转换前的入口文件名）与 `share.auto_desc` / `share.auto_excerpt`（平台从正文摘出来的分享文案）是平台从作者的内容里算出来的，属于内容，照带。
- **不带**：`virusScan`（附件病毒扫描的任务号、进度、结论、谁触发的、哪些文件扣着）、`blankCheck`（空白自检的结论与放行记录）、`downloadRevision`（下载设置的并发修订号）—— 平台自己的检查与并发状态，见 §6；以及名单里没有的任何键（以后平台往存的那一份里加的字段，默认不出归档，要带先改这张名单）。
- 病毒扫描的**结论**不靠 `virusScan` 带：没扫完 / 没通过的那个文件自己不带字节，`files[]` 里标 `included: false` 与原因（§7）。

`manifest` 里可能有演讲稿（speaker notes）这类只给作者看的内容 —— 归档是给负责人的，原样带。把归档转给别人之前要知道这一点。

### 4.5 `pages/<id>/data/<table>.ndjson`（底表）

- 表头：`{kind:"table", id, name, columns, revision, row_count, updated_at}`
- 每行：一个对象，列名 → 值（字符串 / 数字 / 布尔 / `null`）。顺序 = 表里的顺序。

### 4.6 `pages/<id>/data/<table>.rows.ndjson`（写回的行）

- 表头：`{kind:"table_rows", table_id, table, count}`
- 每行：

| 字段 | 说明 |
| --- | --- |
| `id` | 行 id |
| `status` | `approved`（读者可见）/ `held`（只有作者可见：待审或被拦） |
| `row` | 列名 → 值（字符串 / 数字 / 布尔 / `null`）。图片字段的值是一个字符串：`files.ndjson` 里的 id，多张用英文逗号连起来（`"01KC…A,01KC…B"`）—— 与平台存的、`get_data` 读到的一致 |
| `created_at` | |
| `version_id` · `data_revision` | 提交时看的那一版、当时的数据修订号 |
| `author` | 谁写的，见 §5。没认过身份的读者交的行 `name` 恒为 `null`：页面读回这一行时本来就没有名字（表单问的称呼是 `row` 里的一列） |
| `member_role` | 成员写的行：提交时的角色 |
| `decided_at` · `decided_by` | 作者放行 / 收回的时刻与人 |
| `preview_write` | 作者在预览里试写的 |
| `followed_up_at` · `followed_up_by` | 作者标「已跟进」的时刻与人 |

按提交时间升序。`row` 里以下划线开头的列是平台的标记列（如报名表的收款标记 `_paid_claimed_at` / `_paid_confirmed_at`），作者在控制台看得到它们，原样带。

### 4.7 `pages/<id>/feedback.ndjson`

- 表头：`{kind:"feedback", proposal_id, threads, events}`
- 每行一条线程：

| 字段 | 说明 |
| --- | --- |
| `id` | 线程 id |
| `channel` | `feedback`（发给作者的私下反馈）/ `page_comment`（页面留言，含位置留言） |
| `version_id` · `artifact_id` | 留言时看的版本与文件 |
| `anchor` | 位置，可空：`page`（逐页图的第几页）`blockId`（页面里那一块的结构路径）`textSnapshot`（那一块开头的原文）`sectionId` `rect` |
| `visibility` · `status` · `source` · `moderation` | 源站的取值原样 |
| `pinned_at` | 作者置顶的时刻，可空 |
| `form_labels` | 页内表单提交时的题目与选项原文，可空 |
| `author` · `created_at` | 谁开的线程，见 §5 |
| `events[]` | `{id, type, body, body_omitted?, author, ts, moderation}`，`type` = `comment` / `reply` / `status` / `delete`，按时间升序 |

线程按创建时间升序。被判为红线内容（`moderation: "blocked"`）的留言不带正文：`body` 为 `null`，`body_omitted: "moderation_blocked"`。整条线程被拦 ⇒ 留言的人写的每一句（`comment` / `reply`）都不带 —— 留言的人是读者，或以成员身份留言的人（`author.kind` 为 `member`：他的留言同样过审，被拦的就是他写的那几句）；作者一侧的回复（`publisher` / `agent`）照带。只是某一句追问被拦 ⇒ 只去那一句。

### 4.8 `pages/<id>/files.ndjson` 与 `files/`

- 表头：`{kind:"reader_files", proposal_id, count}`
- 每行：`id` `table_id` `field_key` `row_id` `bytes` `width` `height` `status`（`ok` / `blocked`）`created_at` `included` `skip_reason?` `file` `thumb_file`
- `file` / `thumb_file` 是相对这一页目录的路径（`files/<id>.jpg`、`files/<id>.thumb.jpg`）；没带字节时为 `null`。

只带挂在「带进归档的行」上的图。传了没提交的图、审核没过的图不带字节；审核没过的只留 `status: "blocked"`，命中了哪些审核标签不带（§6）。

## 5. 人

`author` 对象：

| `kind` | 字段 | 说明 |
| --- | --- | --- |
| `reader` | `id` `identified` `name` | 读者。`id` 是**归档内的假名** |
| `member` | `user_id` `name` | 以工作区成员的身份写的：成员交的行、成员在页面上的留言；`name` 是账号昵称 |
| `publisher` | `user_id` `name` | 作者一侧在后台 / 页面上写的回复与回填（登录着的成员本人）；`name` 是账号昵称。2026-12-18 之前写出的归档里这一种也记成 `member` |
| `agent` | `user_id` `name` | 成员的 Agent 经令牌写的；`user_id` 是令牌的主人（认不出时为 `null`）。令牌本身不进归档 |
| `system` | `name` | 平台自己 |

读者的假名：

- 形如 `r000001`。写归档时按第一次出现的顺序编号（页面按 id、表按名字、行与留言按时间 —— 顺序是确定的，所以同一份内容导两次编号相同）。
- **分份的归档**（`scope.part`，§13）不按出现的先后编号 —— 那样每一份各编各的，同一位读者在两份里对不上。它的假名是 `r` + 24 位十六进制：用一把只在源实例进程里的密钥（由实例的密钥与工作区 id 派生）对「这位读者归一后的键」算 HMAC-SHA256，取前 24 位。同一个工作区分份导出的每一份里，同一位读者是同一个假名；`scope.part.readers`（同一把密钥算出的 16 位十六进制）是这套假名的代号 —— **代号相同的几份归档，假名说的是同一批人**；代号不同（别的工作区、别的实例、实例换过密钥）就不是。没有那把密钥的人，照样对不回源站的任何 id，也对不上别的工作区的归档。
- **同一份归档里**，同一位读者在写回行与留言里是同一个假名。认过身份的读者（`identified: true`，用微信或邮箱参与）按他在这个工作区的身份归一；没认过的（`identified: false`）按设备归一 —— 同一个人换了设备会是两个假名，这与作者在控制台看到的一致。
- 除了上面说的「代号相同的几份」，换一份归档不保证相同；任何情况下都对不回源站的任何 id。源站的访客行 id、读者身份 id 不进归档：读者身份 id 是由工作区与微信 openid 派生的，带出去等于带出一个可以跨归档对人的标识。
- `name`：认过身份的读者是他授权给作者看的昵称；没认过的，在**留言**上是他留言时自己填的称呼（没填为 `null`），在**写回行**上恒为 `null` —— 页面读回一行时对匿名读者本来就不给名字，归档不把他在留言里的自称搬到行上（同一个假名在留言里有名字、在行上没有，是正常的）。这些作者在控制台本来就看得到。

## 6. 不进归档的东西

| 不带什么 | 为什么 |
| --- | --- |
| 页面口令、文件夹与主页的口令、任何口令的哈希 | 凭据。导入方重新生成 |
| 分享链接（token、专属收件人、到期、访问授权与邀请） | token 是凭据；链接在另一个实例上本来也不成立 |
| API 令牌、OAuth 授权、会话、访客的管理凭据 | 凭据 |
| 账号上的微信 openid / unionid、手机号、邮箱、头像 | 个人标识。成员只带 user id、昵称、负责人填的实名与岗位 |
| 访客行 id、读者身份 id、IP 哈希、设备与来源 | 见 §5 |
| 套餐、订阅、订单、收款码、额度用量 | 付费状态属于账号与平台，不属于内容 |
| 数据表的通知收件人（`notify`） | 里面是收件人的邮箱地址。导入方重新配通知 |
| 版本的过审档位（`cleared_tier`）与推迟审核状态（`mod_deferred`） | 平台的审核状态：说的是源站怎么审的，不是作者的内容；导入方按自己的规矩重新审。结论照带 —— 这一版带没带文件、为什么没带（`files_skip_reason`，被补审下架的是 `moderation_takedown`） |
| 读者上传的图命中了哪些审核标签（`labels`） | 平台的审核状态，同上。只带结论 `status`（`ok` / `blocked`） |
| 版本契约里的 `virusScan`（附件病毒扫描：任务号、摘要、进度、谁触发的、扣着的文件）与 `blankCheck`（空白自检的结论与放行记录） | 平台的检查状态，同上。只带结论：没扫完 / 没通过的文件不带字节，标 `scan_pending` / `scan_blocked`（§7） |
| 版本契约里的 `downloadRevision`，以及 §4.4 名单之外的任何键 | 并发修订号换一个实例从头算；名单之外的键默认不出平台 |
| 写回行的当月额度序号（`quota_seq`） | 平台的计费状态：这一行是这个工作区当月第几条读者写回，用来算免费版能看到哪些。换一个空间要重新算 |
| 逐次访问的阅读事件、会话回放、阅读统计 | v1 不带分析数据 |
| 逐页图、缩略图、转换出的文本 | 可以从版本文件重新生成（`derived/` 留给以后） |
| 工作区图标、作者名片、主页版式、自定义域名、推送订阅与定时任务、群聊房间 | 实例一侧的配置，换一个实例要重新配 |
| 已删除的页面与文件夹 | 删了就是删了 |
| 免费版超出当月可见条数的读者写回 | 作者在产品里看不到它们；`skipped` 里记条数 |

写的一侧靠「只抄点名的字段」保证这张表，不是先全抄再删；`archive.test.ts` 在归档的原始字节与每个解压后的文件里找种进去的口令、令牌、openid、访客 id，一个都不许出现。

用户自己填进内容里的东西不在这张表里：读者在表单里填的手机号是一行数据，作者写在页面里的邮箱是页面内容，原样带。

分享链接不带有一个连带后果：`reader_rows: "assigned"` 的表按 `assign_col` 那一列里写的链接 id 或标签认人，这一列是作者写的底表内容，原样带；链接与名单不在归档里，导入之后这些分配要重新建立。

## 7. `skipped`：登记了但没带字节的东西

每一项 `{kind, reason, page_id?, version_id?, table?, path?, count?}`。

| `kind` | `reason` | 含义 |
| --- | --- | --- |
| `version_files` | `status_<状态>` | 这一版不是 `published` / `preview_ready`：`status_uploading`（没传完）`status_review` / `status_moderating`（没过审或在审）`status_revoked`（已撤回）等。只有 `version.json` |
| `version_files` | `moderation_takedown` | 这一版事后被下架 |
| `version_files` | `page_suspended` | 这一页被举报暂停中，所有版本都只带元数据 |
| `version_files` | `page_gone` | 导出过程中这一页被删了，或被改成导出者看不到：还没写的版本只带元数据 |
| `version_files` | `version_gone` | 写这一版的文件时它被删了 |
| `version_files` | `changed_during_export` | 开始导出时这一版还不能带文件（没过审 / 没传完），导出过程中变成能带了：这一份照旧不带，再导一次就有 |
| `version` | `version_gone` | 开始导出之后、写到它之前这一版被删了：连 `version.json` 也没有，`page.json` 的 `versions[]` 里也没有 |
| `version` | `too_deep` | 这一版的页面契约嵌套太深（放进 `version.json` 后超过 64 层，§8；托管实例收得下更深的）：整版不带 —— 没有 `version.json`、没有文件，`versions[]` 里也没有；页面的别的版本、数据、留言照常 |
| `version` | `import_pending` | 导到一半停下的导入（§12.7）留下的占位版本：不是一版内容，整版不带 |
| `page` | `import_pending` | 导到一半停下的导入留下的占位页（私密、仅自己、没有生效版的空页）：不进归档，不在 `pages[]` 里；只导这一页 ⇒ `not_found` |
| `page` | `too_large` | 只在分份的归档里（§13）：这一页自己就超过一份归档的上限（§8），哪一份都装不下 —— 不进归档，不在 `pages[]` 里，游标照常往后走。`path` = 超的是哪一条（`versions` / `entries` / `bytes`）；没有 `count`（别处的 `count` 都是没带的条数）。办法：这一页单独用「只带当前版」导出（`proposal=<id>&versions=current`） |
| `page_field` | `too_deep` | 页面设置里的某一项（`path` = `share_card` / `reader_view` / `update_cadence` / `assistant`）嵌套太深：`page.json` 里那一项写成 `null`，页面照常 |
| `workspace_field` | `too_deep` | 工作区资料卡（`path` = `profile`）嵌套太深：`workspace.json` 里写成 `null` |
| `page_data` | `page_gone` | 导出过程中这一页被删了或看不到了：它的数据表、留言、读者上传的图都没带 |
| `version_file` | `file_<状态>` | 这一个文件自己没过校验或没传完 |
| `version_file` | `missing` | 对象存储里已经没有这个文件 |
| `version_file` | `scan_pending` | 这个附件的病毒扫描还没扫完（或扫不了）：读者此刻下载不到它，归档也不带它的字节。扫完再导一次就有 |
| `version_file` | `scan_blocked` | 这个附件没通过病毒扫描：读者永远下载不到它，归档不带 |
| `version_file` | `unsafe_path` / `duplicate_path` | 路径进不了归档 |
| `reader_rows` | `plan_quota_hidden` | 免费版超出当月可见条数的写回行；`count` 是条数 |
| `reader_file` | `moderation_blocked` | 这张图审核没过 |
| `reader_file` | `missing` | 对象存储里已经没有这张图 |
| `table` | `gone` | 导出过程中这张表被删了 |
| `table` | `line_too_long` / `too_deep` | 底表里有一行写出来超过一行的上限（4 MiB）/ 嵌套超过 64 层（§8）：读的一侧不收这样的行，而底表少一行就不是原来那张表，所以整张表不带。`too_deep` 也可能是表的设置（表单定义、读写规则、列的说明 …）放进 `page.json` 后超过 64 层：设置是表的一部分（去掉规则还会放宽谁能读写），同样整张表不带。表不带，它的写回行与读者上传的图也不带 |
| `reader_rows` | `line_too_long` / `too_deep` | 同上的两条上限，落在写回的行上：超了的那几行不带，别的照常；`count` 是条数 |
| `feedback_thread` | `line_too_long` / `too_deep` | 一条留言连同它的全部动态是一行：超了上限的那一条不带，`path` 是留言 id |

`version_files` 的 `count` = 这一版因此没带的文件数。预估（`plan=1`）里的 `skipped` 没有 `count`：预估不为只带元数据的版本查文件清单。预估只读页面行、版本行的状态与表头，所以它预告 `page` · `import_pending`、`page` · `too_large` 与 `page_field` · `too_deep`，不预告版本契约 / 表的设置太深（`version` / `table` · `too_deep`，写的时候才判）；占位版本在预估里是一条 `version_files` · `status_revoked`，写出来的是 `version` · `import_pending`。

`too_deep` / `line_too_long` / `import_pending` / `too_large` 说的东西**整个没写进归档**：导入后目标实例上也没有它，所以从那里再导出的归档里不会再登记这一条（往返允许项 `skipped_not_carried`，§12.9）。

已放弃的上传（`abandoned`）不算版本，不进归档也不记。

**`skipped`、`page.json`、`version.json` 记的是事实，不是打算。** 一次导出可能要写很久（写的速度跟着下载的人走），其间页面可能被暂停、某一版可能被下架、页面可能被删。写的一侧在每一页开写前重读页面行，在每一版开写前重读版本行，一版的文件写得久就每隔几秒再读一次，按同一条判据决定带不带：

- 开写前就被暂停 / 下架 ⇒ 这一版一个字节都不带，同规划时就不带一样。
- **两个文件之间**发现这一版不能带了 ⇒ 后面的文件不带；`files_included: false`、`files_skip_reason` 是原因、`skipped` 里一条 `version_files`（`count` = 没带的文件数）；已经**整个**写进去的文件在 `files[]` 里仍是 `included: true`（流式写出的 zip 收不回已经发出去的字节）。
- **一个文件写到一半**发现它所属的版本不能带了（被下架、页面被暂停、页面或版本被删）⇒ **整份导出中止**（`taken_down`）：这个文件剩下的字节不再发出，流以错误结束。写了一半的文件既不能算带了、也收不回来，所以不出「完整」的归档 —— 下载的人收到的是没有文件尾那一行的半截文件，读的一侧拒收（§2）；再导一次即可，那时这一版按上面两条只带元数据。
- 一页在开写前就被删、或被改成导出者看不到 ⇒ 整页不进归档，不留痕迹（与一开始就看不到的页一样）。
- 一页写到一半被删 / 看不到了（按工作区或文件夹导）⇒ 这一页还没写的版本只带元数据（`version_files` · `page_gone`），数据表、留言、读者上传的图不带（`page_data` · `page_gone`），别的页照常。正在写的那个版本文件按上一条中止整份导出。
- **只导一页**（`proposal=`）而这一页在开始之后被删、被改成看不到、或被暂停（开始时还没有）⇒ **整份导出失败**（`not_found`），不出一份「完整」却只剩元数据的归档：这份归档只有这一页，那样的结果会被当成导出成功。开始导出时就已经暂停的页不算 —— 照常导出一份只带元数据的归档（`page_suspended`）。

保证的到底是什么（写的一侧每隔 `recheckMs` = 5 秒重读一次，文件与文件之间、同一个文件的字节与字节之间都按这个节奏）：

- 平台做出决定（下架、暂停、删除）之后**最多再过一个复查间隔（5 秒）加上已经交给网络的那一段**，这一版就不再有新的字节发出。不是「立刻」：决定之前、以及间隔之内已经发出去的字节收不回来 —— 它们在那一刻也是读者拿得到的。
- 一份**通过校验的归档**（有文件尾那一行、`verify()` 过了）里：每个标着 `included: true` 的文件都是完整的、与上传时逐字节相同；没有哪个文件是写了一半的；只导一页的归档里这一页在写完时还在、还看得到，而且没有在导出过程中被暂停。
- 归档通过校验**不等于**它的每一版都带了文件：看 `files_included` 与 `skipped`。
- 中止的导出不留可用的东西：响应是 200 加半截文件（状态码在第一个字节之前就发出去了，改不了），审计记 `archive.export_failed` 与原因（§10）；`space.mjs export` 核对不过、不留文件。

原则：**没过审的内容不出平台**。导出不是绕过审核的路 —— 版本的字节只有在读者（或作者预览）此刻本来就拿得到时才带。附件的病毒扫描同理（`scan_pending` / `scan_blocked`，与读者面出字节的口是同一个判据）。

## 8. 上限

写的一侧：

| 上限 | 值 | 说明 |
| --- | --- | --- |
| 页数 | 500 | |
| 版本数 | 5000 | 版本多的页面用「只带当前版」 |
| 归档里的文件数 | 20000 | 含 `manifest.json`。zip32 最多 65535 个条目 |
| 归档里每一个文件解压后的字节数之和（`manifest.json` 除外） | 2 GiB | 版本文件、数据表、读者写回、留言、读者上传的图与缩略图、各个 JSON 说明文件都算。一次发布最大 1 GiB |

前三条与大小的预估（版本文件 + 数据表 + 读者写回 + 读者上传的图）在出第一个字节之前算完，超了整份不出，回 `archive_too_large` 并说清楚超的是哪一条、现在是多少。办法是换小一点的范围：按文件夹、按页，或只带当前版；整个工作区一份装不下时**分份导出**（§13）：每一份都在这张表的上限之内。

大小还有第二道：写的时候逐字节累计，真要越过 2 GiB 就当场中止（流以错误结束，收到的半截文件没有文件尾那一行）。所以**合规的 v1 归档解压后不超过 2 GiB + 一份 `manifest.json`**，离 zip32 的 4 GiB 线很远，写的一侧永远不会切到 ZIP64。

读的一侧（都在打开时判，读任何文件内容之前）：

| 上限 | 值（`format.ts` 的常量） | 超了 |
| --- | --- | --- |
| 条目数 | 20000（`LPZ_LIMITS.maxEntries`） | `too_many_entries` |
| 中央目录的大小 | 32 MiB（`LPZ_LIMITS.maxDirectoryBytes`） | `too_large` |
| 中央目录声明的解压后大小之和 | 2 GiB + 64 MiB（`LPZ_LIMITS.maxTotalBytes` = 写的一侧的 2 GiB + 一份最大的 `manifest.json`） | `too_large` |
| 单个 JSON 文件（整份读进内存的） | 64 MiB（`LPZ_LIMITS.maxJsonBytes`） | `too_large` |
| NDJSON 的一行 | 4 MiB（`LPZ_LIMITS.maxLineBytes`）。按字节找换行，每个分片只扫一遍；一行攒到上限就停，不会把几十 MiB 的一行整段攒进内存 | `too_large` |
| 任何 JSON 文件 / NDJSON 一行的嵌套（对象、数组） | 64 层（`LPZ_LIMITS.maxJsonDepth`；标量 0 层，`{}` / `[]` 1 层）。解析之后、别的任何处理之前判，判的时候不递归 | `too_deep` |
| 条目名 | UTF-8 编码后 1024 字节（`LPZ_MAX_PATH_BYTES`） | `bad_entry` |

写的一侧占的内存不跟着归档里的文件数涨，靠两条（`write.ts`，判据 `parts.test.ts` ⑪，`scripts/lpz-export-memory.ts` 量这两件事）：

- **一个文件被归档库读完才开下一个。** 比流的缓冲（64 KiB）小的文件整个躺在缓冲里就算「交出去了」；写的一侧如果这时就往前走，下游（压缩、下载的一方）跟不上时，没写出去的小文件全攒在内存里 —— 一页一万多个小文件、对方又下得慢，攒的是整份归档。等读完再开下一个，没写出去的最多是管道里几段缓冲（十几个小文件）。
- **写完的文件的流当场放掉**（`lazySource`）：归档库把每个条目留到归档结束，不能让条目拿着它的流。归档结束前留着的只有每个条目的名字、大小与摘要，一个文件约 1 KB：一份 20000 个文件的归档二十来 MiB。

后两条写的一侧同样守着（`write.ts`）：一行超过 4 MiB 或嵌得太深的写回行 / 留言不写，各记一条 `skipped`（§7）；底表有这样的行则整张表不带。说明文件（`page.json` / `version.json` / `workspace.json` / `folder.json`）里作者能写任意 JSON 的地方只有版本契约、页面的四项设置、表的设置与工作区资料卡，托管实例收得下比 64 层更深的；写的一侧**从不因为嵌套让整份导出失败**：版本契约太深 ⇒ 整版不带，页面设置 / 资料卡太深 ⇒ 那一项写成 `null`，表的设置太深 ⇒ 整张表不带，各记一条 `skipped`（§7）。其余字段形状固定，到不了这么深。产品自己写得出来的行内容远在这两条以内（一行写回最多 16000 个字符，一格最多 4000 个字符）；64 层取在 MySQL 的 JSON 列上限（100 层）以内，导入方把归档里的值写进 JSON 列不会因为嵌套被数据库拒收。

另外：两个条目的数据区重叠 ⇒ `bad_entry`（几十个条目指着同一段压缩数据，是几十 KiB 的文件解出几个 GiB 的那类炸弹）。这一条判两次：打开时按中央目录算（文件头 30 字节 + 名字 + 压缩数据）；读每个条目时再按它本地文件头里真实的名字长度 + 扩展区长度算数据的起点，从那里起的压缩数据越过下一个条目的文件头或中央目录 ⇒ `bad_entry`、内容一个字节都不给（谎报的扩展区长度能把一个条目的「数据」挪到下一个条目身上，按目录算的那一次看不见）；条目本地文件头里的名字与中央目录里的不一致 ⇒ `bad_entry`，这一条在读那个条目时判、内容一个字节都不给（按目录读与顺着文件头解的两种程序会把同一段内容当成两个不同的文件；`manifest.json` 在打开时就读，`verify()` 把每个文件都读一遍）；任何一个条目解出来的字节数超过它声明的大小 ⇒ 当场停，`size_mismatch`；ZIP64 ⇒ `zip64_unsupported`。合起来：`verify()` 解出来的总量不会超过 2 GiB + 64 MiB。其余文件一律流式读。

## 9. 版本与兼容

- `format` 是 `livepage-archive/v<大版本>`。`manifest.json`、`workspace.json`、`folder.json`、`page.json`、`version.json` 都带它。
- **读者必须忽略不认识的字段**，包括 NDJSON 表头与每一行里的。v1 之内加字段、加文件、加取值都不改 `format`。
- **枚举是开放的**。只有 `scope.kind`（`page` / `folder` / `workspace`）与 `scope.versions`（`all` / `current`）是封闭的；其余所有取值有限的字段 —— 可见性、成员角色、`author.kind`、版本与留言的各种状态、表的各项设置、`skipped[].kind` / `reason` —— 以后都可能多出新的取值。这份规格里列的是此刻有的那些。读者遇到不认识的取值不拒收，按最保守的那一种处理：不认识的可见性当 `private`，不认识的角色当 `viewer`，不认识的写回行状态当 `held`，不认识的 `author.kind` 当匿名的读者，不认识的表设置当「关」。
- **读者必须忽略不认识的文件**（它们照样列在 `manifest.files` 里、照样核对 sha256）。
- 写的一侧不许在 v1 之内删字段、改字段的含义或类型、改路径规则。要那样改就是 `v2`；v1 的读者遇到别的大版本拒收（`unsupported_format`），不猜。
- `generator` 只是说明，读者不拿它分支。

## 10. 导出

### 谁能导出

只有**空间负责人**本人 —— 这个空间归属的那个人（空间行上的所有者）。归档里有成员名单、读者留下的资料、只有作者看得到的行、成员设成「仅自己」的页 —— 协作者、只读成员、沙箱档的应用授权都不行。

**被升成 owner 的成员也不行**（`forbidden`）：成员表里的角色是 owner，但空间不归属他。全站「谁看得到仅自己页」的判据（`access/member-sees.ts`）只认空间负责人，升上来的 owner 看不到别的成员的仅自己页；给他一份悄悄少了几页的「整个工作区」不如直说导不了，所以导出用的就是判据的那一个谓词。按页、按文件夹导也一样。

范围里的每一页、每个文件夹仍然过同一条判据：别的工作区的 id、已删的页 ⇒ `not_found`。

「本人」指凭据是空间负责人自己拿着的：

| 凭据 | 能不能导 |
| --- | --- |
| 控制台的登录会话 | 能，但请求要**同源**：别的站点、或活页内容域上的页面带着 cookie 发来的请求（`Sec-Fetch-Site` 是 `cross-site` / `same-site`，或 `Origin` 不是控制台自己）⇒ `forbidden` |
| 空间负责人自己建的 API 令牌，以及由会话 / API 令牌派生的上传助手（CLI）令牌 | 能 |
| 应用授权（OAuth 连接器：ChatGPT、WorkBuddy 等）及由它派生的 CLI 令牌 | 不能（`forbidden`）。连接器拿到的是「替我发布」的授权，不是「把整个工作区连同读者资料拿走」的授权 |
| 合作方令牌、绑定令牌 | 不能 |

功能按工作区开放：环境变量 `SPACE_ARCHIVE_EXPORT_WORKSPACES`（逗号分隔的工作区 id，`*` = 全部；缺省空 = 关）。没开放时接口回 `not_enabled`。

### 接口

```
GET /api/export?proposal=<页面 id> | folder=<文件夹 id> | workspace=1
              [&versions=all|current]
              [&plan=1]
              [&parts=1 | &after=<页面 id>]      ← 只与 workspace=1 一起用，分份导出（§13）
```

- 只认 `GET`。`HEAD`、`POST` 等一律 `405`（`Allow: GET`），不开导出。
- 凭据：`Authorization: Bearer <令牌>` 或控制台会话，限制见上。
- 判断的顺序：开没开放 → 凭据与角色 → 参数 → 限频 → 每日额度（今天已经用满的）→ 占用 → 并发名额 → 规划 → 每日额度（加上这一份）。没开放的工作区不管传什么都只得到 `not_enabled`。
- `plan=1`：只回 JSON —— 会带多少页 / 版 / 文件 / 字节（预估）、哪些不带、上限是多少。不出字节，不占并发名额，也不算进每日额度（见下）。
- 否则回归档的字节流，`Content-Disposition: attachment; filename="livepage-<范围>-<id>-<日期>.lpz"`。没有 `Content-Length`（边打包边下发）；完整与否看文件尾的注释。
- 同一个工作区同一时间只出一份；预估与导出合计每分钟 10 次。四种 429 都带 `Retry-After`（秒）：`archive_rate_limited` 是 60（计数的那一分钟从第一次请求算起，等满一分钟一定过了），`archive_busy` 是 5（上一份的流一结束占用就放），`archive_at_capacity` 是 30（见下），`archive_daily_limit` 是到下一个 UTC 0 点的秒数（见下）。连着要好几份的脚本按它等，不用猜 —— 只有最后一种不该等：那是几个小时，停下来改天再导。
- **并发名额**（与是哪个工作区无关）：整个实例同时只出几份归档，每个进程同时只出几份。写一份归档时进程要多占内存（量过：一次整个工作区的导出约多占 200 MiB），上面两条都是按工作区的，挡不住几个工作区同时导。
  - `SPACE_ARCHIVE_EXPORT_MAX_PER_PROCESS`（缺省 `1`）：一个进程同时写几份。按上面的数，同一个副本上两份就贴着内存上限，所以缺省是一份。
  - `SPACE_ARCHIVE_EXPORT_MAX_CONCURRENT`（缺省 `2`）：共用同一个 Redis 的所有进程合计同时写几份。计数放在 Redis 里（一个带过期的计数信号量：占的进程每 15 秒续一次，60 秒没有续的名额自己回来 —— 进程被杀也不会把名额永远占住）。
  - 两项都是 1–1000 的整数；没写、写错、≤ 0 都按缺省值。
  - 超过任何一项 ⇒ `429 archive_at_capacity`，`Retry-After: 30`，`error.detail.scope` 说是哪一项（`process` / `instance`）。什么都没有读、没有导出，也不记审计；这一次请求仍然算进每分钟 10 次里。
  - 这种 429 的意思是**排队**，不是这一次请求有什么不对：别人的一份下载完（最长 60 分钟）名额就回来。自己写客户端的：按 `Retry-After` 等了再问，**在它上面加一点随机量、别往下减**（一起被挡下的几个人不要同一刻回来；30 秒问一次是每分钟 2 次，问得更勤会撞上每分钟 10 次的限频），并且给自己定一个总共等多久。名额是**每一次请求各拿各的**：分份导出（§13）的每一份都要重新拿，服务端不替一整套把名额从头占到尾 —— 所以两份之间可能要排队，客户端要等得起。
  - 名额在规划之前拿，与工作区的占用同一刻放：下载的人读完、走了、太久不取、超时、流出错，或开流之前就出了错（`not_found`、`archive_too_large` …）。进程正常退出（SIGTERM）时把自己占着的当场放掉。
  - `plan=1` **不占名额**：预估只读元数据、不读对象也不打包，几秒就完，而且已经有每分钟 10 次的限频；让它占名额，`--dry-run` 与分份导完对页数的那一次就会被别人的下载挡住。
  - Redis 连不上 / 出错时不拦人：只剩每个进程自己的那一道（每个进程的内存仍然守得住，全实例合计可能超过上限）。单进程的实例上两道是一回事。
  - 运维要知道的三件事（都只关系到全实例那一项，每个进程自己的那一项不受影响）：
    - 计数靠各个进程自己的钟判「谁的名额到期了」，判成到期的行会被别的进程删掉。一个进程的钟比别人慢出约 45 秒以上，或它的心跳断了超过 60 秒（进程卡住、连着写不进 Redis），它占着的那一份就会被别人**少数一个**，全实例可能多放一份；它下一次心跳（至多 15 秒后）会把自己写回来。钟差一直超过 60 秒的进程之间互相看不见。**进程之间要对时**。
    - Redis 连不上的时候，每一次导出开头要先等 Redis 客户端把那一条命令判成失败才放行（连接被拒时一两秒之内；网络不通、连包都不回时要等到连接超时）。慢这一下，不会被拒。
    - 进程收到 SIGTERM 时，放名额这一步最多再占 2 秒（在排空连接之后、关 Redis 之前；Redis 这时连不上就等满 2 秒）。没放成的名额 60 秒后自己回来。
- **每日额度**（按工作区）：同一个工作区在一个 UTC 自然日里真的导出的归档，按每一份开导时的**预估大小**（`plan=1` 里的 `estimate.bytes`）累计，有一个上限。上面几条都不管总量：没有它，一个负责人可以把 2 GiB 的归档一份接一份下一整天。
  - `SPACE_ARCHIVE_EXPORT_DAILY_BYTES`：一个不带单位的非负整数（字节），`0` = 不限。托管服务缺省 `21474836480`（20 GiB，一份的大小上限的 10 倍）；自己部署的实例（`SPACE_REGION=self`）缺省 `0`。没写、或写得不是这个形状 ⇒ 缺省值。
  - 放行的规矩：**今天还没有导过 ⇒ 放行；否则「今天已经记的 + 这一份的预估」不超过额度才放行。** 所以今天的第一份不管多大都导得出（一份本身不会超过 §8 的上限），预估比额度还大的工作区每天能导一份。
  - 超过 ⇒ `429 archive_daily_limit`，`Retry-After` = 到下一个 UTC 0 点的秒数；`error.detail` 里有 `used`（今天已经记的字节）、`budget`（额度）、`resets_at`（重置的时刻，ISO 8601）。什么都没有读、没有导出，不记审计，被拒的这一次也不留在计数里。
  - 记在开流之前；**流开了就不退**：下到一半断了、对方走了、超时，这一份照样算进今天（字节已经在往外走了）。开流之前就失败的（`not_found`、`archive_too_large`、没拿到并发名额 …）不记。
  - 分份导出（§13）的每一份各记各的。预估不含 `manifest.json` 与压缩包自己的结构，比真的写出来的略小，不追这点差。
  - `plan=1` 不记也不挡：到了额度仍然可以看会带多少。
  - 这种 429 **不是「过一会儿再试」**：自己写客户端的，收到它就停下，把 `resets_at` 告诉用户，已经导好的几份留着，改天从上一份的 `manifest.scope.part.next` 接着要。
  - Redis 连不上 / 出错时不拦人（这一天等于不限）；没有 Redis 的单进程实例上这一道不存在。
- 写的速度跟着下载的人走：取一段才写一段。下载的人走了（连接断开）、连续 2 分钟不取下一段、或整次导出超过 60 分钟 ⇒ 流被掐断，占用放掉。

| 状态 | `error.code` | 什么时候 |
| --- | --- | --- |
| 403 | `not_enabled` | 这个工作区没开放 |
| 403 | `forbidden` | 不是空间负责人（协作者、只读成员、被升成 owner 的成员）；凭据不是空间负责人本人的（应用授权、合作方令牌）；带着 cookie 的跨站 / 同站不同源请求 |
| 405 | — | 不是 `GET` |
| 403 | `sandbox_token` | 沙箱档的应用授权 |
| 404 | `not_found` | 页面 / 文件夹不存在、已删除、不在这个工作区 |
| 413 | `archive_too_large` | 超过 §8 的上限。整个工作区（没带 `parts` / `after`）超了：导出回 413，`fix` 里写着分份的办法；预估（`plan=1`）不回 413，见 §13 |
| 422 | `bad_request` | 范围没给或给了不止一个；`versions` 不认识；`parts` / `after` 用在了不是整个工作区的范围上；`after` 不是一个 id 的形状 |
| 429 | `archive_busy` | 这个工作区已经有一份在导出 |
| 429 | `archive_rate_limited` | 这个工作区一分钟里预估 + 导出的次数到了上限 |
| 429 | `archive_at_capacity` | 同时在导出的归档到了上限（全实例合计，或这一个进程上）；与是哪个工作区无关 |
| 429 | `archive_daily_limit` | 这个工作区今天导出的归档按预估大小累计到了每日额度；UTC 0 点重置（`plan=1` 不受影响） |

每次导出写审计：开始 `archive.export`；结束 `archive.export_done`（带 `manifest.json` 的 sha256 与计数；分份的每一份各记一次，带 `part`）—— 只在下载的人把最后一段取走之后记；别的任何结束方式记 `archive.export_failed`，`error` 说是哪一种：`aborted`（对方走了）、`stalled`（太久不取）、`timeout`（超过最长时限）、`too_large`（写的时候越过大小上限）、`integrity`（对象存储里的字节与登记的不符）、`taken_down`（一个文件写到一半，它所属的版本不能带了，§7）、`not_found`（只导一页而这一页在开始之后没了 / 被暂停了，§7）。

### 命令行

```
node space.mjs export --proposal <id> | --folder <id> | --workspace  --out <file.lpz> [--versions current] [--dry-run]
                      [--after <页面 id>]      ← 只与 --workspace 一起用：从这一页之后接着分份导出（§13）
```

边收边写到 `<file>.part`，收完逐个文件核对 sha256，全对才改名成 `<file>`；对不上或断了不留文件。已存在的 `<file>` 不覆盖。`--dry-run` 对应 `plan=1`。

每分钟 10 次的限频按请求算，预估与导出合计。先 `--dry-run` 看一眼再导出是 2 次请求，整套重来一遍 4 次；`--dry-run` 遇到网络失败最多重发到 3 次，全算上也只有 8 次，正常用够不着。脚本里一个工作区连着按页导十几份会碰到 `archive_rate_limited`：改成按文件夹或按工作区导一份，或每分钟不超过 10 份。

`--workspace` 一份装不下时命令行自己分份（§13）：先照常要一份（装得下就是从前那一份 `<file>`，一个字节不差）；服务端回 `archive_too_large` 才改成一份一份地要，写成 `<name>.part01.lpz`、`<name>.part02.lpz` …（`<name>` = `--out` 去掉 `.lpz`），每一份收完照样逐个文件核对，下一份从这一份 `manifest.scope.part.next` 之后接。遇到 `archive_rate_limited` / `archive_busy` 按 `Retry-After` 等了再要（一次最多等 120 秒，同一份最多等 8 回），所以十几份连着导不用自己掐表：超过每分钟 10 次的那一份会等到下一分钟。并发名额满着（`archive_at_capacity`）是另一回事 —— **排队等名额**，不算进那 8 回：每回按 `Retry-After`（30 秒）再加 0–25% 的随机量等了再问（每分钟至多 2 次，撞不到限频），一开始说一句在排队、之后隔几回说一句已经等了多久，等到了接着导；同一份总共等满 60 分钟还没有才停（`--capacity-wait <秒>` 或环境变量 `SPACE_EXPORT_CAPACITY_WAIT_S` 改这个数，`0` = 不等），退出码 2，并说清怎么接着导：已经写好的几份留着，同一条命令加 `--after <游标>`（单个文件的导出则是过一会儿重跑）。分份导出的每一份各拿各的名额，所以导到一半、下一份要排队是正常的。到了每日额度（`archive_daily_limit`）则**不等也不重试**：照服务端的话说清什么时候重置，退出码 2；已经写好的几份留着，重置之后同一条命令加 `--after <游标>` 接着导。一份下到一半断了（连不上、流断了、网关回 502 / 503 / 504、收下来的没过核对）：命令行删掉半截文件，等 1 秒、3 秒，从同一处再要，同一份最多要 3 次 —— 分份与单个文件的导出都一样。写本地文件出的错（盘满了、输出目录写不了）不再要 —— 再要一次还是写不下，当场停下并说是本地的错。3 次都不行才停：已经写好的几份都是完整的，`--after <最后一份的 next>` 接着导，编号接在已有的 `partNN` 后面（命令行失败时会把这一句打出来）。

分份时命令行另外守着几条：

- **一套要有收尾的那一份。** 后面的页在两份之间删光了，最后要到的是一份没有页的归档（`next: null`）—— 照样写下来（`--after` 接着导时，只要目录里已有的某一份的 `next` 正是这个 `--after`，也一样）。没有它，这一套里没有哪一份说「到头了」，导入与验收脚本会说它不是完整的一套。
- **同一套的读者假名是同一套。** 每一份的 `scope.part.readers` 必须相同（`--after` 接着导时与目录里已有的几份比）。不同 = 服务端算假名的密钥在两份之间换过（实例换了 `SESSION_SECRET`）：那一份不留文件，命令行停下，提示换一个 `--out` 重新导一整套。`import` 同样：一条命令里给的几份代号不一样，一份都不传。
- **服务端回的游标先看形状。** `scope.part` 的 `after` / `next` 不是页面 id 的样子（字母、数字、`_`、`-`，1–64 位）⇒ 不用它去要下一份，也不打印进「接着导」的那条命令里；`--after` 的值同样只收这个形状。
- **导完对一遍页数。** 最后一份到手之后再要一次 `parts=1&plan=1`（只是预估，不下载；算进每分钟 10 次里），把源站此刻的页数与这一套里的页数比一下，少了就说少了几页（§13.1 的边界：导出期间从回收站恢复的、带旧 id 导入进来的页）。只比个数：导出期间删了一页又恢复了另一页，数对得上、看不出来。预估没要到、或 `--after` 接着导而目录里前面几份读不全时，说一句「没有核对」，不算失败。
- **超限没带的页导完列出来**，带着单独导它的命令（`export --proposal <id> --versions current`）；分份到头只有一个文件时也说。一份下到一半断了、原因是其中一页写出来越过了上限时，重跑同一条命令就行：服务端已经记下那一页，这一次会跳过它（§13.3）。
- `<name>.part01.lpz` 在不在只在真的要分份的时候才看：工作区一份装得下时照常写 `<file>`，目录里有同名的 `partNN` 文件不碍事；服务端一说要分份（413）、而它已经在，当场停，不先把第一份下完。

## 11. 读归档

`archive/read.ts`：

```ts
const lpz = await openLpzFile("backup.lpz");        // 或 openLpz(bufferSource(buf))；只读文件尾与目录
lpz.manifest;                                        // 已校验
await lpz.verify();                                  // 逐个文件核对 sha256
for (const p of lpz.manifest.pages) {
  const page = await lpz.page(p.id);
  for (const v of page.versions) {
    const version = await lpz.version(p.id, v.id);
    for (const f of version.files) if (f.included) lpz.versionFile(p.id, v.id, f.path);   // Readable
  }
  for (const t of page.tables) {
    const base = await lpz.table(p.id, t.name);      // { header, lines }，lines 是异步迭代
    const rows = await lpz.tableRows(p.id, t.name);  // 没有写回行时为 null
  }
  const feedback = await lpz.feedback(p.id);         // 没有留言时为 null
  const files = await lpz.readerFiles(p.id);
}
await lpz.close();
```

`openLpz` / `openLpzFile` 在返回之前已经按 §8 的上限判过条目数、目录大小、声明的解压总量、条目名与数据区重叠；拿到 `lpz` 之后再读内容，单个条目解过声明的大小会当场停。对着来路不明的归档（导入）也是这一条路。

打不开时抛 `LpzError`，`code` 说是哪一种：`not_zip` `zip64_unsupported` `bad_entry` `duplicate_entry` `too_many_entries` `comment_missing` `manifest_missing` `manifest_mismatch` `unsupported_format` `manifest_invalid` `entry_missing` `entry_unlisted` `size_mismatch` `sha256_mismatch` `too_large` `invalid_json`。

## 12. 导入

导入把一份 `.lpz` 放进一个**已有的工作区**：页面、每一版的文件、数据表与写回、留言、读者上传的图、文件夹、好看地址。它回答的是「带走之后能不能接着用」—— 从托管的活页带着归档离开，在自己部署的活页上继续用同样的地址提供同样的页面。

**导入只给自己部署的实例用。** 归档里的内容导入时不再过内容审核，页面的契约也不重新校验；所以它由实例一级的开关控制，缺省关，托管服务上不开。

### 12.1 导入方的义务

任何实现导入的程序（不只是活页自己）都应当做到：

1. **先核再写。** 文件尾的校验行、`manifest.json`、`manifest.files` 里每个文件的大小与 sha256 全部核完，才写第一个字节。核不过整份拒收。
2. **不认识的大版本整份拒收**（§9），不猜。
3. **不认识的枚举不拒收**，按最保守的那一种落，并在报告里说出来（§9 与下面 12.6）。
4. **id 原样。** 页面、版本、文件、表、行、留言、图、版本标签的 id 都不换 —— 页面的地址、页面里写死的引用靠它继续有效。
   代价：v1 不换号，所以一个 id 在本实例上已经归别的工作区时，那一条只能拒收（12.4）。在多个工作区共用的实例上，知道一个页面 id 的人可以抢先在自己的工作区里占住它，让别人导不进这一页（占号）；它拿不到那一页的任何内容。导入的预期用法是自己部署的、只有一个租户的实例，那里没有这个问题。
10. **先占号再写。** 一页的 id 先在目标工作区占住（建成谁也够不到的样子），占到了才写挂在它下面的东西，最后才放开（12.7）。挂在页面下面的每一样东西，认「已经有了」时既核对它在哪一页、也核对它在哪个工作区。
    **版本同样先占号**：版本行先建在已经占到的页面名下（建成任何读取路径都不出字节的样子），拿到这一行之后才登记它的文件、才往它的存储前缀下写字节，最后才改成真的。版本的文件挂在版本 id 下、自己不带工作区 —— 不先拿到版本行就写，别的工作区就能往你的版本里塞文件或盖掉你的文件。
12. **归档给不了信任。** 归档是不可信的输入：它不能替目标实例声明「这一版审过了」「这一版不用扫描」「这一页被平台处置过」。凡是在目标实例上意味着放行、豁免或处置的状态，由目标实例自己定（12.10）。
11. **只收紧，不放松。** 本实例上已有的处置 —— 页面被暂停 / 下架、留言与写回行被按住或拦下、读者上传的图被拦下、「仅自己可见」、内容收紧开关 —— 导入一律不解除，带 `overwrite` 也一样（12.5）。
5. **口令重新生成。** 归档里没有口令（§6）；`visibility: "passcode"` 的页面与文件夹导入时得到一个新口令，由作者在产品里查看。新口令不出现在导入的报告、日志与审计里。
6. **没带的保持没带。** `files_included: false` 的版本、`included: false` 的文件、`skipped` 里登记的东西，导入后仍然没有；不许用别处的字节补上，也不许把没过审的版本变成可见的。写到一半被拦下的版本（§7：`files_included: false`，个别文件已经在归档里、仍标着 `included: true`）整版按没带处理，那几个文件也不导入。
7. **不替归档建账号。** 成员名单只是名单：不建账号、不加成员、不发邀请。
8. **读者是假名。** `author.kind: "reader"` 的 `id` 只在这一份归档里有意义；导入后的读者不许与本实例上任何真实的账号、设备或登录身份对上。
9. **把归档当成不可信的输入。** 文件名里的绝对路径、`..`、目录条目一律拒收；解压后的大小（单个文件与总和）先按 zip 目录里声明的数过一遍上限，解压时再保证解出来的不比声明的多；失败时不留临时文件。

### 12.2 开关与谁能导入

- 开关：环境变量 `SPACE_ARCHIVE_IMPORT`（`on` / `1` / `true` / `yes`；缺省关）。没开时 `POST /api/import` 回 404 `not_enabled`，在认人之前就回。
- 只有目标工作区的**空间负责人** —— 工作区归属的那个人，与导出同一个判据（§10）。成员表里被设为 owner 的成员不行：整个工作区里有别的成员设成「仅自己可见」的页，只有空间负责人看得到。
- 凭据只认两种（与导出同一条规矩，§10）：负责人自己的登录会话，或他自己建的个人令牌 / 由它派生的命令行令牌。连接器（OAuth）及由它派生的命令行令牌、合作方、绑定、沙箱档的授权都不行；浏览器里别的站点带着负责人的 cookie 发来的请求也不行。
- 导入引擎自己再守一条：目标工作区里导入的人**看不到**的页（别的成员的「仅自己可见」页）一律当作不在这个工作区 —— 与「id 在别的工作区」同一个回答（`id_in_other_workspace`），不确认它存在，`dry_run` 也一样。
- 同一个工作区同一时间只导一份；`dry_run` 也占着这一份（它同样要把整份归档读一遍）。
- 导入**不占套餐名额**。
- **内容审核由本实例做，归档给不了放行**（12.5、12.10）：带字节的版本导入后一律只放给工作区成员（`cleared_tier = P` + `mod_deferred = private`）；页面对工作区外可见时，导完当场交给本实例的审核（经 `archive-import` 导入的，第一位工作区外的读者打开时审）。运营方明确选了不审核的自建实例（`MODERATION_BACKEND=none`）没有「还没审过」这一档：版本导进来就是完全过审，第一位读者直接拿到内容。只有归档里标着已放行的留言不再过本实例的审核 —— 这一条是「只给自己部署的实例用」的原因。

### 12.3 接口

```
POST /api/import [?dry_run=1] [&overwrite=1] [&private=1]
请求体 = .lpz 文件的字节（Content-Type: application/vnd.livepage.archive+zip）
```

| 选项 | 作用 |
| --- | --- |
| `dry_run=1` | 只出报告，内容一个字都不写（不落库、不写对象存储）；审计照记，标着 `dry_run`。报告与真导入的那一份相同，只有 `dry_run` 不同。上限、占用、判权与真导入走同一条路 |
| `overwrite=1` | 本工作区已有、而且已经导完的同 id 页面：补上这里缺的（版本、表、行、留言、好看地址），设置、表、行、留言状态、标签与归档不同时用归档里的盖掉。**版本永远不盖**；本地的暂停、按住、拦下、仅自己可见不会被放开（12.5） |
| `private=1` | 所有页面与文件夹一律按私密导入，不管归档里是什么；不生成口令。目标工作区里已有的、不是私密的文件夹不会被改，新页也不放进去（12.5） |

请求体流式收到服务器的临时文件里，导完（或失败）就删。上传的连接断开，或传到一半很久没有新的字节，导入当场停下并放开这个工作区的占用。

| 状态 | `error.code` | 什么时候 |
| --- | --- | --- |
| 404 | `not_enabled` | 这个实例没开放导入 |
| 405 | — | 不是 `POST` |
| 403 | `forbidden` | 不是空间负责人（被设为 owner 的成员也不是），或凭据不是他自己的登录 / 个人令牌 / 命令行令牌 |
| 403 | `sandbox_token` | 沙箱档的应用授权 |
| 413 | `archive_import_too_large` | 上传的文件、它解压后的大小，或清单里的页数 / 版本数 / 文件夹数、归档里的读者数超过上限（12.8）。个数在写任何东西之前就判，`dry_run` 也一样 |
| 422 | `archive_invalid` | 不是归档、下载不完整、被改过、不认识的大版本、请求体是空的 |
| 429 | `archive_import_busy` | 这个工作区已经有一份在导入 |
| 429 | `archive_import_rate_limited` | 这个工作区一分钟里导入（含 `dry_run`）超过 10 次。在读请求体之前就回 |
| 400 / 408 | `bad_request` | 上传的连接断开 / 传到一半不动了 |

两种 429 都带 `Retry-After`（秒）：`archive_import_rate_limited` 60，`archive_import_busy` 5 —— 一份接一份导一套分份归档（§13）的脚本按它等。

审计：开始 `archive.import`，结束 `archive.import_done` 或 `archive.import_failed`；`dry_run` 也记，`meta.dry_run` 为真。审计里的内容是定长的：`manifest.json` 的 sha256、归档的范围与大小、各类条数、每种结果各有几页、拒收原因的计数 —— 不放页面清单，也不放归档里的任何自由文本（截断并去掉控制字符的范围名除外）。

命令行与服务器上的入口：

```
node space.mjs import <file.lpz | 目录> [<file.lpz> …] [--dry-run] [--overwrite] [--private] [--json]
node dist/archive/cli-main.js archive-import --workspace <工作区 id> --file <服务器上的 .lpz> [--dry-run] [--overwrite] [--private] [--json]
```

`space.mjs import` 先在本地把归档逐个文件核对一遍，坏的不上传。给了好几个文件、或一个目录（取里面的 `*.lpz`）时：全部先核对完才开始传，有一份坏的就一份都不传；分份的归档（§13）按游标排好顺序一份一份导，不是完整的一套（缺第一份、中间断了、没有最后一份）先说一声再照常导手上这几份；每一份一次 `POST /api/import`，遇到 429 按 `Retry-After` 等；`--json` 打一个数组，一份一个报告。两个入口把报告打成人读的几行时，凡是归档里来的字（标题、名字、地址、id、原因里带的细节）先去掉控制字符（ESC、回车换行等 C0 / C1）、零宽字符与双向控制符，过长的截断 —— 归档改不了终端上显示的东西；`--json` 打的是数据本身，这些字符写成 `\uXXXX`，仍是合法的 JSON、值不变。`archive-import` 在服务器上直接读本机文件（不经 HTTP），导入的人是那个工作区的负责人；它受同一个开关控制。归档很大、或者实例前面的代理对上传有时限时，用 `archive-import`。

边缘缓存（`SPACE_EDGE_PURGE`，自建实例缺省不开）：新导入的页此前不存在，占位期间是私密的，边缘上没有它的任何缓存，**新导入不需要刷新**。`overwrite` 可能把一张已经公开的页改窄，那要刷新边缘：`POST /api/import` 经过的仓储本来就带着刷新的钩子（与控制台里改可见性是同一条路）；`archive-import` 不在服务进程里、够不到刷新队列，所以**开着边缘刷新的实例上 `archive-import --overwrite` 不执行**，提示改走 `POST /api/import?overwrite=1`（`--dry-run` 与不带 `--overwrite` 的照常）。

### 12.4 本实例上已有的 id

| 归档里的东西 | 本实例上的情况 | 结果 |
| --- | --- | --- |
| 页面 | id 不存在 | 先占号（12.7），导完再放开。报告里是 `created` |
| 页面 | id 在目标工作区，是**同一份归档**上一次没导完留下的占位页（占位标记里记着那份归档清单 sha256 的前 16 位，对得上） | 接着导完：缺的补上。报告里是 `created`，带 `resumed: true` |
| 页面 | id 在目标工作区，是**另一份归档**留下的占位页（那 16 位对不上） | 这一页拒收，`id_claimed`，占位页原样。带 `overwrite` 才接手：标记换成这一份的，按这一份导完 |
| 页面 | id 在目标工作区、已经导完，与归档一样 | 跳过（`skipped_identical`） |
| 页面 | id 在目标工作区、已经导完，与归档不同或这里少了东西 | 不带 `overwrite`：**什么都不写**，报 `differs_needs_overwrite`；这里没有的东西逐条报 `missing_here_needs_overwrite`，好看地址报 `missing`。带 `overwrite`：补上缺的、盖掉不同的 |
| 页面 | id 在目标工作区、已经导完，唯一的不同是本地更紧的安全状态 | 不动（`kept`），原因 `suspended_here` / `held_here` / `moderation_kept_here`。带不带 `overwrite` 都一样 |
| 页面 | id 在**别的工作区**；或是导入的人看不到的「仅自己可见」页；或页面行不在、但这个 id 名下已经有版本 / 表 / 留言 | 这一页拒收，`id_in_other_workspace`（三种情况同一个回答）。不换号，也不动那一边 |
| 页面 | 占号的那一刻被并发的另一份导入抢先建了 | 这一页拒收：`id_claimed`（对方就在本工作区）或 `id_in_other_workspace`。不是 500 |
| 页面 / 文件夹 | id 在目标工作区、但已被删除 | 拒收，`deleted_here`。导入不让删掉的东西回来 |
| 文件夹 | id 不存在 / 在目标工作区 / 在别的工作区 | 同页面：新建 / 一样就跳过、不同时带 `overwrite` 才盖 / 拒收 `id_in_other_workspace` |
| 文件夹的封面 / 首屏页 / 排版 | 文件夹已在目标工作区、已经导完；这一份是分份的归档（§13）、这一次新建了页；本地的值正好等于「归档里的值、只留这一次导入之前就在的页」 | 不带 `overwrite` 也补上这一截（文件夹报 `updated`）：差的只是这一份刚带来的页，本地没人改过。本地改过的（与上面那个值有任何不同）照旧不动（`kept`） |
| 版本 | id 已在这一页，文件与归档一样 | 跳过 |
| 版本 | id 已在这一页，文件不同 | **不盖**（带 `overwrite` 也不盖），报 `version_differs` |
| 版本 | id 在这一页，是上一次没导完留下的占位（12.7） | 接着导：它名下已有的文件登记必须正是这份归档要的那几行（多一行、路径 / 大小 / sha256 差一点 ⇒ 这一版拒收 `file_conflict`，不往里补），缺的补上，字节重写一遍 |
| 版本 | 没有这个版本行，但这个版本 id 下已经有文件登记行、或存储里它的前缀下已经有对象 | 这一版拒收，`id_in_other_page`：那些东西不是这次导入写的，不认领、不覆盖，一个字节都不写 |
| 版本的文件 | 某个文件 id 已经登记在别的版本名下 | 这一版拒收，`file_id_taken`。这一版的文件登记是一次事务：一行都不留，也不写任何字节 |
| 读者 | 这份归档的某位读者在本工作区应落的那一行（id 由工作区 + 归档 + 假名派生；分份的归档按「工作区 + 假名的代号 + 假名」，§13）已经被不是「导入的读者」的行占着 | 不认领；用到这位读者的写回行 / 留言 / 图拒收，`reader_id_taken` |
| 版本 / 表 / 行 / 留言 / 图 | id 在别的页面、别的工作区（或别的表、别的留言）名下 | 这一条拒收（`id_in_other_page` `id_in_other_table` `id_in_other_thread` `file_id_taken`）。认「已经有了」时页面与工作区两样都核对 |
| 版本 / 行 / 留言 / 图 | 写入的那一刻 id 被别处抢先用了 | 这一条拒收，`id_taken` |
| 版本标签 | id 已被别的版本的标签用了 | 换一个新 id 落下，`lossy` 里记 `tag_id_regenerated`；对方的标签不动 |
| 表 | 这一页已有另一张同名的表 | 拒收，`name_taken` |
| 写回的行、留言的状态、标签 | 已有且不同 | 同页面：带 `overwrite` 才盖。留言里的每一句只增不改 |
| 好看地址 | 空着 | 设上（`restored`）。已经导完的页不带 `overwrite` 时不设，报 `missing` |
| 好看地址 | 已经指着同一个页面 / 文件夹 | `present` |
| 好看地址 | 指着别的东西 | 不抢，报 `taken` |

**已经导完的页，不带 `overwrite` 再导一遍是真的什么都不写。** 导入之后在这里删掉的写回行、留言、好看地址不会被悄悄补回来；要它们回来（或要归档里的设置盖过这里的），带 `overwrite`。只有两种情况会往已有的页面下面添东西：接着导一张没导完的占位页，或带了 `overwrite`。

覆盖一张表时它的修订号往前走一格，页面的数据修订号也是：修订号只增不减。覆盖只改归档带着的那些设置，归档没带的本地设置（比如表的通知收件人）原样留着。

### 12.5 导入后是什么样

- **版本文件**逐字节写进对象存储，放在读者端本来就认的位置；每个文件登记的大小与 sha256 取自 `manifest.files`，写的同时再核一遍。
- **版本状态**：带着字节的版本，`published` / `preview_ready` 原样，别的取值落成 `preview_ready`。没带字节的版本（没传完、没过审、被下架、页面被暂停）一律落成 `revoked` —— 这个实例上没有它的字节，也不替源站补审。页面的当前版只指向带着字节的版本；否则这一页按「还没有生效版」导入。
- **放行状态由本实例定**（12.10）：带着字节的版本导入后一律是「本实例还没审过、只放给工作区成员」（`cleared_tier = P`、`mod_deferred = private`，与本实例上「私密先发、变宽时再审」的版本同一种状态）。页面对工作区外可见（公开 / 口令 / 在对外的文件夹里）时，导完当场交给本实例的审核过一遍；没过之前工作区外的读者看到的是等待页，不是内容。经 `archive-import` 导入的不当场审，第一位工作区外的读者打开时审（那一次他看到的是等待页）。
  **`MODERATION_BACKEND=none` 的自建实例例外**：那里没有审核这一步，本实例自己发布的版本从来都是完全过审（`cleared_tier` 空），导入的版本也直接落成这样（`POST /api/import` 与 `archive-import` 都是）—— 第一位匿名读者的第一次请求就是内容。这一档来自本实例的配置（只在 `SPACE_REGION=self` 下认），不来自归档；用真的审核后端的实例不变。连带的一点：这样落下的版本不再过本实例的本地规则扫描（批量个人信息那一条，`B2B_SCAN_MODE`）—— 出厂是只记录的 `shadow`，没有差别；运营方改成了 `enforce` 的实例上，导入的内容不会被这条规则拦下，也不记 `scan_results`。这次改动之前导进来、库里还记着「只放给成员」的版本，在这样的实例上由读者侧当场补完（不排后台），同样不出等待页。
- **扫描状态**：归档不带平台的扫描 / 自检状态（§4.4），导入的版本在本实例上**没有扫描状态** —— 与没开异步病毒扫描的实例上发布的版本一样，附件照常下载。它不是「被拦下」，也不声称扫过。源站没扫完 / 没通过的附件本来就没带字节（§7），导入后登记成「不在」，读者取不到。
- **示例标记**（`sample_key`）不导入：带着它的版本在平台上不过安全扫描、不计用量，那是平台给自己种的示例打的（`lossy`: `sample_key_not_imported`）。
- **可见性**缺省原样（`private=1` 时一律私密）。`indexable` 原样 —— 口令页 / 私密页上存着的 `true` 也带过来（产品里把开过收录的公开页改成口令页就会留下它）：读的一侧只对公开页认它（响应头、壳页的 robots、站点地图），存着不等于放出去，以后改回公开时与源站同一个结果。只有导入自己把这一页改窄时才清掉：`private=1`、源站暂停着的页、不认识的可见性。
- **源站暂停着的页**（`page.json` 的 `suspended: true`：被举报暂停 / 运营下架）：暂停是那个实例的处置，**不搬过来** —— 导入不在本实例上设任何暂停（暂停在这里意味着「这个工作区有违规记录」）。这一页改成**私密**导入、不许搜索收录（`lossy`: `source_suspended_private`）；它的版本本来就没带字节（§7），所以导入后没有生效版。
- **本地的安全状态只会更紧。** 导入**从不设、也从不解除**本地的暂停：被暂停 / 下架的页带 `overwrite` 也仍然暂停，它的生效版也不动（`suspended_here`）；页面还是占位的时候被运营下架了，接着导、收尾都不撤这次下架，也不给它设生效版。本地被拦下、隐藏、待审、被举报的留言不会被归档里「正常」的状态放出来（`moderation_kept_here`）；本地被按住的写回行不会被放行（`held_here`）；本地已有的读者上传的图（包括被拦下的）一个字节都不动；「仅自己可见」只收紧；工作区与页面的内容收紧开关导入从不碰。这些地方报成 `kept`，原因写明。
- **文件夹**：新页只放进「不比它原来的文件夹更开放」的本地文件夹。`private=1` 时本地文件夹必须是私密的，否则新页落在根上（`lossy`: `folder_not_private`）；不带 `private` 时，本地已有的文件夹比归档里那个文件夹的可见性更开放（归档里不认识的可见性按私密算），新页同样落在根上（`folder_wider_here`）。报告里文件夹的 `visibility` 是它此刻在本地的真实可见性。文件夹的封面、首屏页与排版里的引用在全部页面导完之后才解析，只认此刻确实在目标工作区的页面与链接，别的丢掉（`folder_cover_dropped` / `folder_layout_refs_dropped`）。
- **作者一侧的种类**：`author.kind` 是 `publisher` 的留言与回复落成作者后台的回复，`member` 的落成成员在页面上写的。旧归档（2026-12-18 之前写的，整份里没有 `publisher`）沿用原来的推断：页面留言频道里的 `member` 是成员写的，别处的是作者后台写的。
- **成员**不建。归档里成员建的页、写的留言、交的行，记在**导入的人**名下；当时的角色（成员行的 `member_role`）原样留着。唯一的例外：归档里的账号 id 此刻就是目标工作区的成员（同一个实例内搬家），那就原样。报告的 `members` 列出归档里的名单，供重新邀请。
- **「仅自己可见」的页**（`page.json` 的 `self_only: true`）导入后仍是仅自己可见，**作者一律记成导入的人** —— 归档里写的作者即使碰巧是目标工作区的成员也不认（上一条的例外对这种页不适用）。仅自己可见的页只有它的作者与工作区负责人看得到，所以导入后看得到它的人就是导入的人（通过接口导入的一定是负责人；服务器上的 `archive-import` 用的也是负责人），目标工作区别的成员、读者都看不到。它原来的作者要重新看到它，得由负责人在自己的实例上另行处理（改成全员可见，或交还给他）。§4.3 对任何导入方的要求是「保持、不放宽」；这个导入实现取更紧的一种（一律归导入的人）。`page.json` 与 `manifest.pages[]` 两处的 `self_only` 对不上时，任何一处说是就按是。
  已在目标工作区的页：本地是仅自己可见的，带 `overwrite` 也不会被归档改成全员可见（只许收紧）；归档里是仅自己可见、本地不是，带 `overwrite` 才收紧，作者不换人。
- **读者**：归档里的每个假名在目标工作区落成一位「导入的读者」。它的 id 由（目标工作区、这份归档、假名）派生（分份的归档把「这份归档」换成 `scope.part.readers` 那个代号：同一套的几份导进来，同一位读者只落一位，§13），带固定的前缀，不是本实例上真实读者 id 的形状；它不挂在任何真的分享链接下，没有设备、没有登录身份。`identified: true` 的读者另有一条只带昵称的身份记录，页面留言上照样显示成认过身份的读者。读者的称呼、写回行的内容与状态、留言的正文与时间原样。
  同一份归档再导一遍，同一个假名落在同一位读者上。**换一份归档**（哪怕出自同一个源站）假名不保证相同，同一个真人会落成两位读者。原来的读者用自己的设备再来，认不回「这是我交的那一行」。
- **指向别处的引用只认此刻确实在这里的**：页面的「复制自」只在那一页此刻在目标工作区、导入的人看得到时保留（归档里一起带着的源页先导），否则落空（`lossy`: `copied_from_not_here`）；留言「当时看的是哪一版、哪个文件」、写回行「交的时候是哪一版」只认这一页名下此刻确实有的版本与那一版名下的文件，否则落空（`thread_version_not_here` / `row_version_not_here`）。归档里写一个别的工作区的页面 / 版本 / 文件 id，换不来对它的任何引用。
- **落单的半个字符**（孤立的 UTF-16 代理项）：标题、正文、格子、设置里的换成 U+FFFD 再落库；进存储路径或当标识用的地方（文件路径、表名、列名、标签名）不洗，那一条拒收。报告与审计里同样没有它们。
- **工作区自己的设置**（名字、地址、资料卡、主页）不改：导入的目标是已有的工作区。
- 归档没带的东西（§6）导入后没有：分享链接、阅读统计、通知收件人、套餐状态 … 逐页图等可以重新生成的东西由这个实例自己生成。

### 12.6 报告

`POST /api/import` 回 200 与一份 JSON（`dry_run` 时是「会发生什么」）：

```jsonc
{
  "format": "livepage-archive/v1",
  "dry_run": false,
  "options": { "overwrite": false, "as_private": false },
  "archive": { "manifest_sha256": "…", "created_at": "…", "generator": "…", "source_base_url": "…", "scope": { "kind": "workspace", "id": "…", "name": "…", "versions": "all" }, "files": 123, "bytes": 456789 },
  "target": { "workspace_id": "…" },
  "changed": true,                       // 这一次有没有写任何东西；同一份归档导第二遍是 false
  "totals": { "pages": { "created": 7, "identical": 0, "updated": 0, "kept": 0, "refused": 0 }, "versions": { … }, "version_files": { … }, "tags": { … }, "tables": { … },
              "reader_rows": { … }, "reader_files": { … }, "feedback_threads": { … }, "feedback_events": { … }, "folders": { … }, "paths": { … } },
  "folders": [ { "id": "…", "name": "…", "outcome": "created", "visibility": "private", "passcode_regenerated": false, "paths": [ { "path": "/docs", "outcome": "restored" } ] } ],
  "pages": [ {
    "id": "…", "title": "…",
    "outcome": "created",                // created | skipped_identical | updated | kept | refused
    "reason": "…",                       // refused / kept 时：为什么
    "resumed": true,                     // 只在「接着上一次没导完的」页上有
    "visibility": "passcode",
    "passcode_regenerated": true,        // 口令本身不在报告里
    "self_only": true,                   // 只在导入后是「仅自己可见」的页上有
    "counts": { "versions": { "created": 3, … }, … },
    "paths": [ { "path": "/pricing", "outcome": "taken" } ],
    "problems": [ { "kind": "version", "id": "…", "outcome": "kept", "reason": "version_differs", "detail": "…" } ],
    "problems_omitted": 0
  } ],
  "readers": { "total": 4, "identified": 1, "created": 4 },
  "incomplete": [ { "id": "…", "title": "…", "archive": "…" } ],   // 目标工作区里此刻还没导完的占位页（12.7），最多 100 条；archive = 占着它的那份归档清单 sha256 的前 16 位
  "incomplete_omitted": 0,
  "members": [ { "user_id": "…", "role": "editor", "name": "…", "display_name": null, "title": null, "on_this_instance": false } ],   // 最多 500 条
  "members_omitted": 0,
  "skipped_in_archive": [ … ],           // 归档的 manifest.skipped 原样：导入后仍然没有。最多 200 条
  "skipped_in_archive_total": 1,
  "lossy": [ { "code": "passcode_regenerated", "page_id": "…", "count": 1 } ]
}
```

文件夹的 `reason`：`differs_needs_overwrite`（已有、与归档不同、没动）· `refs_extended_rest_needs_overwrite`（分份归档补上了封面 / 排版里的引用，`outcome` 是 `updated`；名字、简介这些别处的不同没动，要盖就带 `overwrite`，§13.5）。

每一类的五个数：`created` 新建，`identical` 已有且相同，`updated` 覆盖了，`kept` 已有、没动（与归档不同或这里没有而没带 `overwrite`，或本地的安全状态更紧），`refused` 拒收。`dry_run` 时这些数是「会写多少」；真导入时只数写成了的。一页的 `outcome` 是 `refused` 且 `reason` 是 `differs_needs_overwrite`，意思是这一页已在目标工作区、与归档不同、这一次什么都没写；`outcome` 是 `kept`，意思是除了导入不会去放松的本地安全状态，它与归档一样。好看地址的 `outcome`：`restored` `present` `taken` `invalid` `missing`。

`problems[].reason`（拒收或没动的原因）：`invalid_id` `invalid_page` `invalid_version` `invalid_file` `invalid_table` `invalid_row` `invalid_rows` `invalid_files` `invalid_feedback` `invalid_name`（归档里这一条不合规，包括出了范围的整数、进路径或当标识用的地方带落单的半个字符）· `field_too_large` `field_too_deep` `too_large` `too_many_files` `too_many_tables` `too_many_rows` `too_many_events` `table_too_large`（超过 12.8 的上限；`too_large` 在这里 = NDJSON 的一行太长）· `id_in_other_workspace` `id_claimed` `id_in_other_page` `id_in_other_table` `id_in_other_thread` `id_taken` `file_id_taken` `reader_id_taken` `seq_taken` `name_taken` `conflict`（与本实例上已有的东西撞了）· `deleted_here` · `differs_needs_overwrite` `missing_here_needs_overwrite` `version_differs` `file_conflict`（已有且不同，或这里没有而没带 `overwrite`）· `suspended_here` `held_here` `moderation_kept_here`（本地的安全状态更紧，不动）· `file_missing_in_archive` `version_not_imported` `row_not_imported`（它依赖的东西没导进来）· `unknown_event_type`。

`lossy[].code`（导入后与源站不完全一样的地方）：

| 代号 | 含义 |
| --- | --- |
| `passcode_regenerated` | 口令页 / 口令文件夹得到了新口令 |
| `authors_mapped_to_importer` | 归档里的成员账号在这里不存在，他们的东西记在导入的人名下；`count` 是账号数 |
| `reader_devices_not_carried` | 读者按假名落下，原来的设备与身份认不回来；`count` 是读者数 |
| `self_only_author_is_importer` | 「仅自己可见」的页原来是别人的，导入后作者是导入的人：只有他与工作区负责人看得到 |
| `self_only_kept` | 已在目标工作区的页本地是「仅自己可见」，归档里不是：没有放开 |
| `workspace_settings_not_applied` | 归档里工作区一级的设置没有套用 |
| `version_without_files_revoked` | 没带字节的版本落成了 `revoked`；`subject` 是它原来的状态与原因 |
| `current_version_unavailable` | 当前版没带字节，这一页导入后没有生效版 |
| `folder_not_here` | 页面所在的文件夹不在归档里、也不在目标工作区，页面落在根上 |
| `folder_cover_dropped` | 文件夹的封面 / 首屏页指向的页面此刻不在目标工作区，丢掉了 |
| `folder_layout_refs_dropped` | 文件夹排版里指向不在目标工作区的页面 / 文件夹 / 链接的引用，丢掉了；`count` 是条数 |
| `folder_not_private` | `private=1`，页面原来的文件夹在本地已有、不是私密的：页面落在根上 |
| `folder_wider_here` | 页面原来的文件夹在本地比归档里的更开放：页面落在根上 |
| `text_clipped` | 超过长度上限的字（标题、名字、版本说明、文件夹简介、留言正文 …）截断了；`subject` 是哪一个字段 |
| `tag_id_regenerated` | 版本标签的 id 在本实例上已被占用，换了一个新的 |
| `pending_comment_held` | 还在等审核的留言落成「被拦下，作者可放行」 |
| `system_author_as_publisher` | 平台自己写的留言记成作者一侧 |
| `version_manifest_dropped` | 版本的契约不是一个对象，没有带进来 |
| `version_manifest_keys_dropped` | 版本的契约里有名单（§4.4）之外的键（平台的扫描 / 自检状态之类）：那些键没有带进来 |
| `sample_key_not_imported` | 版本带着示例标记：没有导入 |
| `source_suspended_private` | 源站暂停着的页：暂停没有搬过来，这一页改成私密导入 |
| `copied_from_not_here` | 「复制自」指向的页面此刻不在目标工作区（或导入的人看不到）：落空 |
| `thread_version_not_here` | 留言「当时看的版本 / 文件」不在这一页名下：落空 |
| `row_version_not_here` | 写回行「交的时候的版本」不在这一页名下：落空 |
| `unknown_visibility_private` | 不认识的可见性 → 私密 |
| `unknown_version_status_preview` | 带着字节、状态不认识的版本 → 可预览，不算已发布 |
| `unknown_file_kind` | 不认识的文件种类 / 角色 → 普通文件 / 资源 |
| `unknown_file_mime_octet_stream` | 版本文件的 `mime` 认不下来（超过 128 个字符、不是 `类型/子类型` 的形状、带控制字符）→ `application/octet-stream` |
| `unknown_table_setting` | 不认识的表设置 → 最紧的那一种（谁能写：只有负责人；先审后显；读者只看自己的；认不出的身份模式同时关掉读者写回）。`subject` 是「表名.字段」 |
| `unknown_row_status_held` | 不认识的行状态 → 只有作者看得到 |
| `unknown_member_role_viewer` | 不认识的成员角色 → 只读成员 |
| `unknown_author_kind_reader` | 不认识的作者种类 → 匿名的读者 |
| `unknown_file_status_blocked` | 不认识的图片状态 → 不可见 |
| `unknown_thread_setting` | 留言不认识的频道 / 可见范围 / 状态 / 来源 → 发给作者的私下反馈 / 仅内部 / 未处理 / 其他 |
| `unknown_notify_override` | 不认识的通知设置 → 跟随工作区 |

### 12.7 占号与半路停了再跑

导入不是一个事务。靠的是顺序：

1. **先占号。** 一页的第一步是把页面行建出来，建成谁也够不到的样子：私密、仅自己可见（作者是导入的人）、没有生效版；页面行的原因栏（`suspend_reason`）里放着固定的标记 `lpz-import:claim:<这份归档 manifest 的 sha256 前 16 位>`。**占位页不是暂停的页**（`suspended_at` 是空的）：暂停是本实例运营 / 举报的处置，导入从不设它，占位也不算这个工作区的违规记录。页面 id 的主键就是锁：别的工作区、或并发的另一份导入再建同一个 id 会撞主键，那一页当场拒收（12.4）。
2. **再写挂在它下面的东西**：版本 → 标签、表、行、图、留言 → 好看地址。每一样认「已经有了」时都核对页面与工作区。**每个版本自己也先占号**，顺序是：
   1. 版本行，建成占位：状态 `revoked`（读者端与作者预览都不给 `revoked` 的版本出字节，它不计空间、不参与文件去重）、页面契约的位置上放着标记 `{"lpz_import":"pending"}`。版本 id 的主键是锁。没有版本行、这个 id 下却已经有文件登记行或对象 ⇒ 不是我们的，这一版拒收（12.4）。
   2. 这一版的文件登记行，**一次事务**（撞了别的版本的文件 id ⇒ 一行都不留）。
   3. 文件的字节，写进 `v/<版本 id>/` 下。到这一步版本行与登记行都已经是我们的；别人要往同一个前缀写，得先拿到那一行。
   4. 把版本行改成真的：状态、契约、说明、时刻、放行状态（12.5）。
3. **最后放开**：把页面的真实设置写上、指好生效版、撤掉标记。撤标记是一条带条件的更新（只在「没有暂停、原因栏正是这份归档的标记」时才清）；页面在这期间被运营暂停了 ⇒ 不指生效版、暂停与它的原因原样留着（12.5）。

所以：

- 半路停下（进程退出、连接断开、存储报错）时，已经放开的页面是完整的；正在写的那一页是一张私密、仅自己可见、没有生效版的占位页，正在写的那一版是一个不出字节的占位版本 —— 读者够不到已经写进去的部分，**别的工作区也认领不走、塞不进、盖不掉**（页面 id 与版本 id 都已经占住）。
- 把**同一份归档**再导一遍：认出自己占的号（标记里的 16 位对得上），接着导完（报告里 `resumed: true`）；已有的东西按 id 认回来，缺的补上，不会写第二份。跑完的结果与一口气导完的相同。**换一份归档**（同一个页面 id、别的内容）接不上别人占的号：`id_claimed`；确实要用新的那份盖过去，带 `overwrite`。
- 一直没人接着导的占位页列在每一份报告的 `incomplete` 里（带着占它的那份归档的 16 位）。它在控制台里是一张私密的空页，不要了就删掉；删掉之后这个 id 在本实例上按「已被删除」处理（`deleted_here`）。
- 被拒收的占位版本（`file_conflict` / `file_id_taken`）留在那一页名下，是一个撤回状态、不出字节的版本；问题解决后再导同一份归档会接着导它。
- 文件夹同理：新建的文件夹先带一个「还没导完」的排版标记，封面、首屏页与排版在全部页面导完之后才写上；带着标记的文件夹重跑时接着导。
- 判据在每一步写入之前各停一次，逐一验证重跑后的结果；另有判据验证导到一半的页别的工作区拿不走、并发撞号是拒收。

### 12.8 上限

| 上限 | 值 |
| --- | --- |
| 上传的 `.lpz` 文件 | 2 GiB + 64 MiB |
| 解压后单个文件 | 1 GiB |
| 解压后全部文件之和 | 2 GiB + 64 MiB（就是 §8 读的一侧的那条上限：合规的 v1 归档不会更大） |

| 清单里的页数 / 版本数（全部页面合计） | 500 / 5000（就是 §8 写的一侧的上限）。超了整份拒收，在核对之前就判，`dry_run` 也一样 |
| 文件夹数 | 1000。超了整份拒收 |
| 一个版本登记的文件数 / 标签数 | 20000 / 200 |
| 一页 / 一个文件夹的好看地址 | 50 |
| 一页的数据表数；一张底表的行数 / 字节数 | 40；50000 行 / 20 MiB（产品的大表档）。边读边数，读到上限就停，那张表拒收 |
| 一张表的写回行数 | 25000（产品的上限：读者 5000 行 + 成员 20000 行）。超了**那一页**拒收（`too_many_rows`），在占号之前就判 |
| 一条留言的动态数 | 2000（产品没有上限；一条留言是一行 NDJSON，另受 4 MiB 的行上限）。超了那一条留言拒收（`too_many_events`） |
| 一份归档里不同的读者（假名）数 | 50000：每位读者在目标工作区落一行。超了**整份归档不导**（413，`what: readers`），按文件夹或单页分几份导 |
| NDJSON 的一行；JSON 的嵌套 | 4 MiB；64 层（§8 读的一侧的上限）。`page.json` / 写回行 / 留言里超了 ⇒ 那一页拒收（`too_large` / `field_too_deep`），在占号之前就判，不留占位；`version.json` 超了 ⇒ 那一版拒收；底表超了 ⇒ 那张表拒收；`manifest.json` / `workspace.json` / `folder.json` 超了 ⇒ 整份拒收（422） |
| 每个工作区每分钟的导入次数 | 10，`dry_run` 也算（它同样要把整份归档读一遍）。超了 429 `archive_import_rate_limited` |
| 版本说明、文件夹简介、留言正文 | 20000 个字符，超出的截断并在 `lossy` 里记 `text_clipped`。标题、名字按各自的列宽截断 |
| 一个 JSON 字段（分享卡、读者端设置、留言位置、表的各项设置、一行的格子 …） | 256 KiB；版本的页面契约 1 MiB。超了那一条拒收（`field_too_large`） |
| 整数（版本号、修订号、宽高、字节数 …） | 出了数据库列的范围，那一条拒收（`invalid_*`） |

解压后的两条在解压第一个字节之前按 zip 目录里声明的大小判；解压时每个文件解出来的字节数不许超过它声明的。个数、长度与嵌套都在写库之前判，超了的那一条在报告里逐条说明，不会留到写库时才报数据库的错（也不会是 500）；`dry_run` 走同一条路、判同样的上限。

### 12.9 往返判据

`roundtrip.test.ts`：在实例 A 造一个内容尽量全的工作区（多文件的 HTML 页、Markdown、PDF、演示页、多个版本、口令页 / 私密页 / 公开页、文件夹、好看地址、带写回与「只看自己交的」的表、读者上传的图、带位置与回复的留言），导出；导入实例 B 上另一个负责人的空工作区；然后断言：

1. 每个版本的每个文件，经读者端的内容地址在 A 与 B 取到的字节相同，B 的对象存储里就是归档里的那些字节。
2. 数据接口在 A 与 B 的回答相同：整表、带条件 / 排序 / 聚合的查询、作者看到的写回行、「只看自己交的」的表对一位新读者是空的。
3. 留言在 A 与 B 相同（正文、位置、回复、状态、时间），只有读者的身份换成了导入的读者。
4. 从 B 再导出一份，与 A 的归档**逐个条目**比（`compare.ts` 的 `compareArchives`）：除了下面这张允许清单，逐字节相同。比之前两份归档各自先核一遍（`verify()`）；清单与内容对不上的归档直接拒绝，不出结论。
5. 同一份归档导第二遍，报告是「没有要改的」。

允许清单（`compare.ts` 的 `ROUNDTRIP_ALLOWED`，全部在这一个常量里，一条一个理由）：

| 允许项 | 哪里可以不同 | 为什么 |
| --- | --- | --- |
| `export_time` | `manifest.created_at` | 两次导出不在同一刻 |
| `exporting_instance` | `manifest.source.*` | 第二份归档出自导入方那个实例 |
| `target_workspace_scope` | `manifest.scope.workspace_id`；整个工作区的归档还有 `scope.id` / `scope.name` | 目标是另一个工作区 |
| `target_workspace_settings` | `workspace.json` 的 `workspace` 一节 | 导入不改目标工作区自己的设置 |
| `members_not_created` | `workspace.json` 的 `members` | 成员不建账号；再导出时是目标工作区自己的成员 |
| `target_workspace_id` | `page.json` / `folder.json` 的 `workspace_id` | 内容现在在目标工作区 |
| `members_mapped_to_importer` | 只有这几处：`workspace.json` 的 `/folders/<n>/created_by`；`folder.json` 的 `/folder/created_by`；`page.json` 的 `/created_by`、`/tables/<n>/created_by`、`/tables/<n>/updated_by`；`version.json` 的 `/created_by`；写回行文件（`*.rows.ndjson`）里每一行自己的 `decided_by`、`followed_up_by`。**第二份里的值必须正是导入的那个人的账号 id** | 成员的账号在另一个实例上不存在，记到导入的人名下 |
| `member_authors_mapped_to_importer` | 只有这几处：写回行文件里每一行的 `author.user_id` / `author.name`；`feedback.ndjson` 里每一条留言与每一句的 `author.user_id` / `author.name` —— 而且两边的 `author.kind` 都是作者一侧的（`member` `publisher` `agent` `system`）。**第二份里必须是导入的那个人的账号 id 与他的昵称** | 同上。读者的假名与称呼、作者的种类（`kind`）不在此列，必须原样 |
| `byteless_version_revoked` | 没带字节的版本的 `status` 与没带的原因代号。**第二份里只许是 `revoked` 与 `status_revoked`** | 这样的版本导入后一律是 `revoked` |
| `skipped_file_reason` | 带字节的版本里个别没带的文件的原因代号。**第二份里只许是 `file_absent`** | 导入后只登记一行，再导出时原因统一 |
| `current_version_without_bytes` | 当前版没带字节的页面的 `current_version_id`（**第二份里只许是空**，指到别的版本不算）与那一版的 `is_current`（只许 `true` → `false`） | 这样的页面导入后没有生效版 |
| `source_suspension_not_carried` | 源站暂停着的页的 `page.json`：`suspended`（只许变成 `false`）、`visibility`（只许变成 `private`）、`indexable`（只许变成 `false`） | 暂停不搬过来，这一页改成私密（12.5） |
| `version_ref_not_in_archive` | 留言的 `version_id` / `artifact_id`、写回行的 `version_id`，而且第一份里那个版本不在这一页列出来的版本里。第二份里只许是空 | 只带当前版的归档、或那一版早被清掉了：目标实例上没有它 |
| `copied_from_not_in_archive` | `page.json` 的 `copied_from_proposal_id`，而且第一份里那个页面不在归档带的页面里。第二份里只许是空 | 目标工作区里没有那一页 |
| `folder_not_in_archive` | 整个工作区的归档（`scope.kind` 是 `workspace`，分份的也是）里 `page.json` 的 `folder_id`，而且第一份里那个文件夹不在归档带的文件夹里（`workspace.json` 的 `folders[]`）。第二份里只许是空 | 源站的文件夹已经删了、页面行上还留着它的 id；目标工作区里没有那个文件夹，页面落在「未放入文件夹」（`lossy`: `folder_not_here`）。归档带着那个文件夹而页面没放进去的，照常算不同。只导一页的归档不认这一条：它本来就不带文件夹，页面掉出文件夹照旧报成不同 |
| `sample_key_not_imported` | `version.json` 的 `sample_key`，第一份里有、第二份里是空 | 示例标记不导入（12.10） |
| `current_version_not_in_archive` | `page.json` 的 `current_version_id`，而且第一份里那个版本不在这一页的 `versions[]` 里、并登记在 `skipped` 的 `kind: version` 里。第二份里只许是空 | 生效版没写进归档（嵌套太深 …，§7）：目标实例上没有它，这一页导入后没有生效版 |
| `skipped_not_carried` | `manifest.skipped` 里第一份有、第二份没有的整条，原因只许是 `too_deep` / `line_too_long` / `import_pending` / `too_large`（单独比，不按下标） | 这些东西整个没写进第一份归档，目标实例上也没有，再导出时不会再登记 |
| `table_bytes_recomputed` | `page.json` 的 `/tables/<n>/bytes`。**第二份里的数必须正好等于第二份那张底表按平台口径算出来的实际大小**（`{columns, rows}` 的 JSON 字节数，比较器自己从底表文件算）；别的数不放 | 这个数是平台记的账（数据上限、大表的处理都看它），导入时重算、不照抄归档里写的（12.10）。源站那一行记的数与实际对不上时（见过记成 0 的旧行），往返之后是实际的大小 |
| `page_time_behind_own_tables` | `page.json` 顶层的 `updated_at`，而且第一份里它早于这一页自己最晚的那张表（`tables[].updated_at`）。**第二份里的值必须正好等于那张表的时间** | 2026-12-19 之前写出来的归档：导出途中被写过的表，页面的时间还停在开写之前读到的值上（§4.3）。导入照表自己的时间落，再导出时页面的时间是自洽的那个值。新写的归档里页面不会早于自己的表，用不到这一条 |
| `derived_from_allowed` | `manifest.files` 里某个文件的大小 / sha256，与 `counts.bytes` | 它们是从文件内容算出来的；只有当那个文件的不同全部属于上面各项时才算 |

不在这张表里的任何不同都算失败，比较器给出条目路径、JSON 里的位置与两边的值。

**允许项按「哪种文件 + 文件里的确切位置」认，不按字段名认。** 作者自己起的列名、读者填的格子、页面契约里的键都可能恰好叫 `created_by` / `updated_by` / `workspace_id` / `status` —— 那些是内容，往返必须原样。所以底表（`data/<表>.ndjson`）、读者上传的图的清单（`files.ndjson`）与一切非 JSON 的文件里没有任何允许项；写回行里读者填的格子（`/<行>/row/…`）下面一处都不认。夹具里故意放了叫 `created_by` / `updated_by` 的列与格子，判据对每一条规则各有一组反例：同名的字段落在不被允许的位置上，有不同就报出来。

**允许项还钉住第二份里的值。** 位置对、值不对也不放：成员的账号变成了导入的人**以外**的任何账号、没带字节的版本在第二份里成了 `published`、当前版没带字节的页在第二份里指到了别的版本 —— 都算不同。「导入的人是谁」由调用方传给比较器（`opts.importer`：账号 id 与昵称）；不传，成员归属的两条一处都不放。

**解析后看不出来的不同也算。** 两边不一样的 JSON / NDJSON 文件，各自都必须是写的一侧那种稳定序列化的原样（键按字典序、没有重复的键、数字是最短写法、没有 `__proto__` 这类解析时会丢的键）；不是 ⇒ 记一处不同（`canonical`），不管这个文件里别处命中了多少允许项，它的摘要也不再算「跟着允许项变的」。`manifest.json` 自己也按这一条看。比不了的只有一种：两边字节完全相同的文件不再解析 —— 它们本来就一样。判据（`roundtrip.test.ts` ⑦ ⑧）对每一条规则各有一组反例，另有一组「位置对、值不对」与「解析后看不出来」的反例，以及内容被改过一个字节、清单没跟着改的归档。

这张表有意不收一种少见的情形：归档里有写到一半被拦下的版本（§7）。它已经写进归档的那几个文件不导入，第二份归档里就没有它们，比较器照实报「第一份有、第二份没有」。这样的归档导入本身没有问题；要一份对得上的，等源实例上那一版的状态定下来之后重新导出。

### 12.10 归档能设什么、不能设什么

归档是不可信的输入。下面是归档里每一个在目标实例上带着「信任」含义的字段，与这个导入实现的决定。原则：**意味着放行、豁免或处置的状态一律由本实例定；作者本来就能在产品里一键改的设置原样带**（导入的人是空间负责人，他拿这份归档做不到任何他在控制台里做不到的事）。

| 归档里的东西 | 在目标实例上意味着什么 | 决定 |
| --- | --- | --- |
| 版本的 `sample_key` | 不过安全扫描、不计用量 | **不导入**，一律为空 |
| 版本的放行档（归档里没有这个字段） | 这一版审到了哪一档、谁能看 | 归档给不了。带字节的版本一律 `cleared_tier = P` + `mod_deferred = private`（只放给成员），对外由本实例的审核放开（12.5）。`MODERATION_BACKEND=none` 的自建实例没有这一档，直接是完全过审 —— 那是本实例的配置给的，不是归档给的 |
| 版本契约里的 `virusScan` / `blankCheck` / `downloadRevision` 与名单外的任何键 | 平台的扫描、自检、并发状态 | **不导入**（按 §4.4 的名单过滤）。导入的版本没有扫描状态：不是拦下，也不声称扫过 |
| 版本的 `status` | 这一版能不能出字节 | 带着字节：`published` / `preview_ready` 原样，别的落成 `preview_ready`。没带字节：一律 `revoked`。能不能给工作区外的人看另由放行档管 |
| 版本的 `hold` · `quiet` · `note` · 时刻 | 先不上线 · 不提醒 · 说明 · 历史 | 原样（导入本身不发任何通知）。说明以 `[退回]` 开头在本实例上算一次「被退回」的记录 —— 只会让本工作区更紧，原样 |
| 页面的 `suspended` | 平台的处置；本实例上 = 这个工作区有违规记录 | **不导入**。那一页改成私密（12.5） |
| 页面的 `visibility` · `indexable` | 谁能看、搜不搜得到 | 原样（`private=1` 时一律私密；不认识的取值按私密；`indexable` 原样，只在导入自己把这一页改窄时清掉 —— 读的一侧只对公开页认它，见 12.5）。对外可见不等于对外放行：见上面的放行档 |
| 页面的 `self_only` | 只有作者与负责人看得到 | 只收紧：导入后仍是，作者一律记成导入的人（12.5） |
| 页面的 `internal` · `allow_copy` · `reader_subscribe_off` · `notify_override` · `share_card` · `reader_view` · `update_cadence` · `assistant` · `page_style` · `poster_preset` | 作者在控制台里能改的设置 | 原样，过长度 / 嵌套 / 取值的校验；不认识的取值按最保守的那一种。`assistant`（读者问答）用的是目标工作区自己的额度 |
| 页面的 `copied_from_proposal_id` | 指向另一页 | 只在那一页此刻在目标工作区、导入的人看得到时保留 |
| 页面 / 文件夹的 `paths` | 工作区里的好看地址 | 空着才设，已经指着别的东西不抢；保留名、不合规的不设 |
| 表的设置（谁能写、先审后显、读者看谁的行、身份、每人一行、规则 …） | 读者与成员能读写什么 | 原样；不认识的取值按最紧的那一种（12.6 `unknown_table_setting`）。通知收件人不导入 |
| 写回行的 `status` | `approved` = 按表的设置对读者可见 | 新行原样（不认识的 → 只有作者看得到）；本地被按住的行不放行 |
| 留言的 `moderation` · `visibility` · `status`，每一句的 `moderation` | 这条留言有没有过审、谁看得到 | 新留言原样，`pending` 落成「被拦下，作者可放行」；本地更紧的状态不放开。**归档里标着已放行的留言不再过本实例的审核** —— 这是「只给自己部署的实例用」的一部分 |
| 读者上传的图的 `status` | `ok` = 可见 | 新图原样（不认识的 → 不可见）；本地已有的图（含被拦下的）一个字节都不动 |
| 读者的 `identified` | 页面上显示成认过身份的读者 | 落成一条只带昵称的「导入的读者」身份：对不上本实例任何真实的账号、设备或登录 |
| 作者的 `kind` 与账号 id | 谁写的 | 成员一侧的一律记到导入的人名下（账号此刻就是目标工作区成员的除外）；不建账号、不加成员。`system` 记成作者一侧 |
| 写回行的 `member_role` | 当时的角色 | 原样，只是一条历史标注，不带来任何成员身份 |
| 表的 `bytes` · `row_count` | 平台记的账：数据上限、大表的处理 | **不照抄**，按导入后实际存下的列与行重算（往返里 `bytes` 与归档写的不一样时是 12.9 的 `table_bytes_recomputed`） |
| 文件的 `mime` | 读者端回的 Content-Type | 过格式校验（整个值不超过 128 个字符，类型 / 子类型各 1–127 个字符、RFC 6838 的字符），不合规的按 `application/octet-stream` 并记一笔 `lossy`（`unknown_file_mime_octet_stream`）；文件的大小与 sha256 以清单里核过的为准 |
| 留言 / 写回行指向的版本、文件 | 「当时看的是哪一版」 | 只认这一页名下此刻确实有的（12.5） |
| 工作区的设置、成员名单 | — | 不套用、不建（12.5） |

### 12.11 真 MySQL 上的判据

导入只经仓储接口，内存仓与 MySQL 仓走同一份代码；但有几样只有真库说了算：撞键是不是 `ER_DUP_ENTRY`、文件登记那一批是不是一个事务、占位标记的条件更新、数据表的整行替换、JSON 列收不收我们放行的嵌套与洗过的字。`src/archive/import-mysql.test.ts` 在一次性的 MySQL 8.0 上验这些（默认 skip）：

```
bash test/run-app-registry-mysql.sh src/archive/import-mysql.test.ts
```

另外，设上 `LPZ_SUITE_MYSQL_PORT=<一次性容器的端口>` 可以把 `import*.test.ts` 与 `roundtrip.test.ts` 里每一个导入的目标实例改接真库（每个实例一个新库、跑全部迁移），整套在 MySQL 上跑一遍（`--maxWorkers=1`）。

## 13. 分份：一份装不下的整个工作区

§8 的上限是**一份归档**的上限。页数、版本数、文件数、大小任何一条超了的工作区，分成几份导出：每一份都是一份普通的、合规的 `livepage-archive/v1` 归档（都在 §8 之内，`verify` / `view` / `unpack` / 导入各自照常），**全部导进同一个工作区 = 整个工作区**。只有按整个工作区导出才分份；一页、一个文件夹装不下的办法仍然是 §8 说的那几个。

### 13.1 游标

```
GET /api/export?workspace=1&parts=1                 ← 第一份
GET /api/export?workspace=1&after=<上一份的 next>     ← 下一份（带了 after 就是分份，不用再带 parts）
… 直到某一份的 manifest.scope.part.next 是 null
```

- 页面按 id 排（字符串序，§3）。一份 = id 在 `after` 之后、从前往后**装得下的那些页**：页数、版本数、文件数按 §8 的数装满为止；大小按上限的九成装（预估不含 JSON 说明文件、留言与缩略图，留出余量）。第一页只要自己装得下就带，所以游标每一次都往前走。
- `manifest.scope.part = { after, next, readers }`：这一份管的是 id 在 `(after, next]` 里的页。`next` = 这一份管到的最后一页的 id（那一页可能是没带进来的，见下），**后面还有页时才有值**；`null` = 后面没有了。下一份的 `after` 用它。分份要到的归档**总有** `scope.part`，哪怕第一份就把整个工作区装完了（`{after: null, next: null}`）。
- **以 manifest 里的 `next` 为准。** 规划时的大小是估的，写的时候每开一页之前再看一眼真写了多少：已经写的加上这一页估的超过九成 ⇒ 在页与页之间收住，`next` 记的是真的写到的那一页，剩下的归下一份。所以 `plan=1` 说的 `next` 可能比写出来的靠后，不能拿预估的 `next` 当下一份的 `after`。
- 用的是游标而不是「第几份」：每一份的边界在要它的那一刻现算。两份之间新建的页 id 更大，落在后面的某一份里；两份之间删掉的页，还没导到的就不在后面的份里，已经导出的那一份里照旧有。**不会有一页被两份都带、也不会有一页被跳过** —— 前提是一套归档沿着同一条游标链要下来，而且导出期间没有页出现在游标**之前**。
- **游标只往后走。** 导出期间出现在游标之前的页 —— 从回收站恢复的旧页、带着旧 id 导入进来的页（id 是创建时刻排的，恢复与导入都不换 id）—— 哪一份里都没有，**也不在 `skipped` 里**：这一套归档自己看不出少了它。最后一份（`next: null`）要完之后才新建的页同样不在这一套里。能发现它的办法是再数一遍：导完之后再要一次 `workspace=1&parts=1&plan=1`，这一份的页数 + 这一份里超限没带的页数 + `pages_left` 就是源站此刻的页数，与这一套里的页数（加上各份 `skipped` 里 `page · too_large` 的页）对不上就是缺了。命令行导完最后一份会自己对这一遍，少了几页就说（§10）。要一套不缺页的：工作区不再变动时重新导一套；或把缺的页按页导出。**不要往一套已经有 `next: null` 的归档后面再接一份** —— 那样这一套里有两份没有后继，`orderLpzParts` 不认它是完整的一套。
- **哪一份都可以再要一次。** 一份下到一半断了（网络、服务端在滚动更新或缩容时正给这一份的进程被收走），用同一个 `after` 再要就是：边界现算，工作区这段时间没变的话，再要到的是同样的那些页。断掉的那半截不是归档（没有文件尾），不要留。命令行自己会再要（§10）。
- 一次请求的工作量有上限：规划只为游标之后最前面的 500 页读版本与文件清单，与工作区总共多大无关。
- `after` 只看形状（1–64 位的字母、数字、`_`、`-`），不查这个 id 在不在：要回答的只是「它之后有哪些页」。游标之后一页都没有 ⇒ 一份没有页的归档，`next: null`。

不带 `parts` / `after` 的 `workspace=1` **一个字节都不变**：装得下就是从前那一份（没有 `scope.part`，假名是 `r000001` …）；装不下仍然回 413 `archive_too_large`，`fix` 里写着分份的办法。服务端不悄悄把它换成「只有前几百页的整个工作区」—— 分不分份由要的人说。

### 13.2 预估

`plan=1` 加上 `parts=1` / `after=…` 回这一份的预估（§10 的那些数说的是这一份），另有

```json
"part": { "after": null, "next": "<id>", "pages_left": 970, "parts_left_min": 2 }
```

`pages_left` = 这一份之后还剩多少页；`parts_left_min` = 剩下的至少还要几份（只按页数算的下界 —— 版本多、文件大的工作区会更多）。`next: null` ⇒ 这是最后一份。

没带 `parts` / `after` 的 `workspace=1&plan=1`，一份装不下时**不回 413**：回分份导出的第一份的预估，带上面的 `part`，另有 `"whole": { "fits": false, "what": "pages", "actual": 1470, "max": 500 }` 说清一份装不下的是哪一条。没有 `whole` 也没有 `part` = 一份装得下。

### 13.3 自己一页就超限的页

一页自己的版本数、文件数就超过 §8，或者大小估出来超过上限的**九成** —— 哪一份都装不下。它不进归档，记一条 `skipped`：`{kind: "page", reason: "too_large", page_id, path: "versions" | "entries" | "bytes"}`（§7），游标照常往后走，后面的页不受影响。大小与装一份时用的是同一条九成的线：预估不含 JSON 说明文件、留言与缩略图，贴着上限的一页真写出来会在半路越线。这一页可以单独用 `proposal=<id>&versions=current` 试（只带当前版；每一版都带的单页导出是照 §8 的整条上限判的，装不下的话那一次的 413 会说现在是多少）。命令行导完会把这样的页列出来，并给出这条命令。

预估过了九成的线、真写出来还是越过了上限的页（预估不含的那几样特别大）：那一份照 §8 的第二道当场中止 —— 流断在半路，收到的不是一份完整的归档，什么都不该留下。服务端把**正在写的那一页**记下来：审计 `archive.export_failed` 的 `meta.page_id` 与 `meta.first_in_part`，另在这个工作区名下记一天。越线时正在写的页不一定是太大的那一页（1.5 GB 别的页后面排着一页 600 MB 的，越线的是它，它自己却装得下），所以分两步：

- 越线时它**前面还有别的页** ⇒ 这一天之内再分份要，这一份在它之前收住（`next` 是它前面那一页），它落到下一份里排第一个，自己试一次。装得下就照常带，哪一页都没被跳过。
- 它**排第一个**还是越线 ⇒ 这才算自己一页就超限：再要时规划直接跳过它，登记成 `page · too_large`（`path: "bytes"`），游标走得过去。

所以同一个 `after` 重跑（命令行自己会重跑）最多断两回就能接着导，不会每一次都停在同一页上。记录按 `versions` 分开（每一版都带时越线的页，`versions=current` 时多半装得下），每一条从它自己记下的时刻起算一天、后来记的别的页不会把它续上。这条记录只影响分份的导出（不分份的导出没有「跳过一页」这回事，照旧 413 或照旧中止）。它放在实例的键值存储里：接了 Redis 的实例几个进程共用；没接的是进程里的那一份，服务一重启就忘了，再中止一次会重新记上。越线发生在全部页面写完之后的收尾文件上时没有「正在写的那一页」，不记。

### 13.4 每一份里有什么

每一份都能单独导入，所以工作区一级的东西**每一份都带全**：`workspace.json` 里的设置、成员名单、**全部**文件夹（不只是这一份的页用到的）。

文件夹的封面、首屏页与排版（§4.2）在不分份的归档里只指向这一份里的页。分份的归档还留着「别的几份里的页」的 id：这位导出者此刻看得到、没删、不是占位页、id 不在这一份的 `(after, next]` 里的页。排版的先后只有整份才说得清，所以每一份都带完整的那一份排版；导入方每导一份补上一截（13.5）。读这种归档的工具要知道：`workspace.json` 里的页面引用可能指向这一份里没有的页。

读者的假名见 §5：分份的归档用密钥算，同一套里同一位读者是同一个假名，`scope.part.readers` 是这套假名的代号。同一个工作区以后再分份导出，代号与假名也相同（只有负责人能导出，假名对不回任何真实的 id）；实例换了密钥，代号跟着变。

### 13.5 导入一套

一份一份导进**同一个**工作区，先后不限（`space.mjs import` 给一个目录或几份文件时按游标排好了导，§12.3）。每一份是一次普通的导入，§12 的规矩一条不少；专为分份多出来的只有两处：

- **读者只落一位。** 有 `scope.part.readers` 的归档，「导入的读者」的 id 由（目标工作区、这个代号、假名）派生，不是由这一份归档派生：同一位读者在三份里出现，目标工作区里是一位。他的称呼以几份合起来为准，**只往空着的地方补，不改已有的**：认过身份的读者的昵称是他交过的行上的那个；这一份里他没交过行、但发过**页面留言** ⇒ 昵称取页面留言上的名字（认过身份的读者在页面留言上显示的就是昵称；这一句导进来之后再导出，名字也只从昵称上取 —— 记成称呼的话，哪一份里都没交过行的读者在页面留言上的名字就丢了）；这一份里他只发过私下反馈 ⇒ 那上面的名字是昵称还是他自己填的称呼说不清，先只记成称呼、昵称空着，带着他的行或页面留言的那一份导进来时补上昵称；没认过身份的读者，哪一份的留言上有他自己填的称呼就记上。再导出时留言上的名字 = 昵称，没有昵称才是称呼，所以与几份导进来的先后无关，落成的样子与一份就装下的归档导进来的相同；只有一种情形拿不准：没有昵称的读者在几份的留言里自己填的称呼不一样时，取先导进来的那一份里的。已经有昵称的读者，后来的一份里行上的名字不一样 ⇒ 不动；要以这一份为准就带 `overwrite`。这一条是防归档的：代号与假名都是归档自己写的，一份照抄了别人那一套的代号与假名的归档会落在已有的导入读者上 —— 它能往上面挂自己的行与留言（那本来就是导入），能把空着的名字填上，但不带 `overwrite` 换不掉、也抹不掉已有的名字。
- **文件夹的引用补一截，不用 `overwrite`。** 第一份导进来时，文件夹的封面 / 排版里指向「还没到的页」的条目被去掉了（报 `folder_cover_dropped` / `folder_layout_refs_dropped`，这是预期的）。后面的份导进来时，已有文件夹的封面、首屏页与排版改成「归档里的值、只留此刻在这里的页」—— 条件是本地的值正好等于「归档里的值、只留**不在这一份归档里**的页」，也就是差的只是这一份带来的页，本地没有人动过。「这一份带来的页」= 这一次导入认下来的页（新建、已有且相同、更新了，或只差本地更紧的安全状态），不按这一次有没有新建：一份导到一半断了再重跑，它的页已经在这里（这一次一页都没新建），引用照样补得上，后面的份也不受连累。清单里列着、导入时被拒收的页（比如这里已有而且与归档不同）不算 —— 清单是归档自己写的，不能凭它把一张没带来的页塞进已有文件夹的排版或封面里。只有一种被拒收的页算：设置与当前版本都和归档相同，差的全是「这里缺、这一次又没能补上」的东西（一张表超了大小上限、一行或一条留言里有超长的字段、一个地址超了路由上限 …，报告里是 `missing_here_needs_overwrite`）—— 这一页确实是这一份带来的，与「已有且相同」是同一条线，只是有一样东西落不下来；不这样算的话，这样的页所在的那一份断了再重跑，文件夹指向它的引用要带 `overwrite` 才补得上。副作用要知道：本地的排版如果正好等于「归档里的值去掉这一份的页」，不带 `overwrite` 重导这一份会把指向它自己那几页的引用加回来 —— 比如导完之后在本地把这几页从排版里全拿掉了、别的没动，再导同一份，它们又回到排版里。在目标工作区里改过这个文件夹的排版 ⇒ 不动（`kept`），要归档里的就带 `overwrite`。引用补上了、文件夹别处还有不同（比如本地改了名）⇒ 报 `updated`，`reason` 是 `refs_extended_rest_needs_overwrite`：写了的是引用，别处没动。
- **只有真的分份归档有这两条。** `scope.kind` 是 `workspace`、`scope.part` 的 `after` / `next` 两项都在而且各是 `null` 或一个游标的形状（1–64 位的字母、数字、`_`、`-`，与导出接口收的 `after` 相同），才算；一页 / 一个文件夹的归档带一个 `part` 不算（照普通归档导：读者按这一份归档派生，文件夹的引用要 `overwrite` 才动），形状不对的 `part` 整份不收（422 `archive_invalid`）。真的分份归档仍然能不带 `overwrite` 给一个封面空着的已有文件夹设上封面 —— 这正是「补一截」要做的事；介意的话导入前先 `dry_run` 看报告。

只导了其中几份：导进来的那些页是完整的，工作区不是 —— 文件夹的排版里缺着没到的页，剩下的份补导进来就齐了。两份之间源站改了文件夹的排版：先导进来的那一份说了算，后面的份因为对不上而不动（`kept`）；要最新的，最后一份带 `overwrite` 再导一遍。

### 13.6 合起来看与往返判据

`archive/parts.ts`：

- `lpzPartOf(manifest)`：这份归档的 `scope.part`（不是分份的 ⇒ `null`）。
- `orderLpzParts(parts)`：按游标排好；不是完整的一套就抛错并说清缺什么 —— 没有第一份（没有 `after: null` 的）、中间断了（某一份的 `next` 没有别的份接）、没有最后一份（没有 `next: null` 的）、同一个 `after` 有两份、几份的 `readers` 代号不同。
- `mergeLpzParts(parts)`：把一套合成**一份虚拟的归档**（一个 `LpzArchive`，可以直接交给 `compareArchives`）：页面是各份的并集；`workspace.json` 取最后一份的，文件夹引用只留这一套里有的页；读者的假名按不分份的写法重新编号（`r000001` …，顺序与 `write.ts` 相同）；改写过的文件重算大小与摘要；清单里没有 `part`。只给一份不是分份的归档 ⇒ 原样返回。

判据（`parts.test.ts`）：同一个工作区整份导出与分份导出，`mergeLpzParts(各份)` 与整份的归档**除了导出时刻逐字节相同**；把各份导进另一个实例的空工作区（顺着导、倒着导都试），再从那里整份导出、分份导出，合起来与源站的比，除了 §12.9 的允许清单逐字节相同。另有一组按真的上限跑的：1003 页的工作区，不分份 413，分份 500 + 500 + 3，全部导入、再分份导出、合起来比 —— 相同。

验收脚本 `scripts/lpz-acceptance-compare.ts` 的每一边可以是一份 `.lpz`、一个放着各份的目录，或逗号分开的几份：先各自 `verify()`，再合起来比。有一边不是完整的一套 ⇒ 不出结论，退出码 2。

合起来的重新编号有一处与整份导出不同的可能：一位读者**第一次出现**的那一行 / 那条留言因为超长没带进归档（§7 的 `line_too_long` / `too_deep`）。整份导出时那一行已经占了一个编号，合起来看时它不存在，后面的编号会整体错开一位。编号只是假名，内容不受影响；比较器会把它报成不同。

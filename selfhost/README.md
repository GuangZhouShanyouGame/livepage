# 活页 LivePage · 自托管（一台机器）

> **关于镜像。** 本仓库不含服务端源码，不能构建应用镜像。下文带 `--build`、`docker compose build`、`git pull` 后重新构建、`npm ci`、`smoke.sh`，以及用到 `src/`、`scripts/lpz-*.ts` 的步骤，都要有服务端源码才能执行。用成品镜像时，给 `lp` 加 `--image <镜像地址>`，手工做法见 [`docs/install.md`](docs/install.md)。

给要在自己机器上跑活页的 IT / 运维看。这一套是**同一个镜像、同一份代码**，只是换了一组缺省配置（`SPACE_REGION=self`）：

| | 托管区（中国区 / 美国区） | 自托管 |
|---|---|---|
| 发布的文件 | 对象存储（OSS / S3） | 本机盘上的一个卷（也可以换成你自己的 S3 兼容桶或阿里云 OSS 桶） |
| 内容审核 | 接云厂商，未过审不出工作区 | **不审核**，发布即生效（内容由你自己负责） |
| 登录 | 微信扫码等 | 企业账号（OIDC 单点登录） |
| 工作区 | 每个人注册就有一个自己的，可以再建团队的 | **一个实例一个工作区**：经你的身份源登录的人都进这一个，不另建个人工作区（见「一个实例一个工作区」） |
| 微信登录 / 推送、支付、短信、CDN 刷新、AI 功能 | 有 | 缺省全关 |
| 依赖 | 云上的托管服务 | 只要 MySQL 8 和 Redis 7（compose 里带了） |

> **现在的状态**：这是自托管的第一步，够在一台机器上把「Agent 发布页面 → 别人打开 → 收数据」跑通。
> 从托管的活页把工作区搬过来见「从托管的活页搬过来」；阿里云上用托管数据库和对象存储的形态见 [`terraform/aliyun/`](terraform/aliyun/README.md)；还没有的东西（Helm、成品镜像）见文末「已知限制」。
>
> 给 IT 管理员的分主题文档（架构、规格、身份、配置、备份升级、安全、排错）在 [`docs/`](docs/README.md)。

## 需要什么

- Docker Engine 24+ 与 docker compose **v2.24+**（`docker compose version`）
- 构建镜像时约 **4 GB 可用内存**（编译 TypeScript 要 2.5 GB 堆）；跑起来之后三个容器合计 1 GB 左右
- 磁盘：镜像约 1 GB，其余取决于你发布多少文件
- 首次构建要联网拉基础镜像和 npm 包。缺省用境内 npm 镜像；境外机器在 `.env` 里写 `NPM_MIRROR=https://registry.npmjs.org` 会快一些
- 上传助手（`cli/space-cli.mjs`）要 Node.js 20+；只用 MCP 的话不需要

## 最快的路：`lp` 三步（推荐）

`lp`（`selfhost/lp.mjs`，只要 Node.js 20+，不装依赖）把下面「五分钟试用」里的手工步骤、首个账号、自检和升级备份串成三条命令。也可以把 `selfhost/SKILL.md` 交给你的编码 Agent（Claude Code、Codex 等），让它照着部署。

```bash
node selfhost/lp.mjs deploy plan                  # 只看不动：查 docker / compose 版本、端口、磁盘，列出会建哪些容器、卷、端口
node selfhost/lp.mjs deploy apply --yes           # 生成口令（已有的 .env 不覆盖）→ 构建并启动 → 等 healthy → 建第一个账号 → 关掉引导口 → 自检
node selfhost/lp.mjs doctor --base http://localhost:8092 --token-file selfhost/.lp/owner-token --strict
```

- 正式域名：`deploy plan --site-url https://lp.example.com --content-base c.example.com`（反向代理见下面「正式使用」）。
- 第一个账号的 API 令牌写在 `selfhost/.lp/owner-token`（只有你能读，0600）；`lp` 从不把口令和令牌打到屏幕或 `--json` 里。
- `doctor` 会发布一页探针、按私密 / 公开各打开一次、以匿名读者交一行数据、导出归档并核对、试导入一次，最后删掉探针页。
- 升级：`node selfhost/lp.mjs upgrade --yes`（先备份库、文件卷和 `.env` 到 `.lp/backups/<时间>/` 并校验，再换新版本、跑自检）；回退：`… upgrade --rollback selfhost/.lp/backups/<时间> --yes`。
- 阿里云：`deploy plan --target aliyun --var-file <你的 tfvars>` 只跑 `terraform plan` 并存下这份计划，`deploy apply --target aliyun --yes` 只执行存下的那份（见 `selfhost/terraform/aliyun/README.md`）。
- 每条命令都可加 `--json`（一个对象打到标准输出）；退出码：0 成功、1 失败、2 用法错、3 拒绝执行、4 缺前置条件、5 缺输入、6 起来了但自检没过。`lp --help` 看全部参数。

下面是手工的做法，`lp` 做的就是这些。

## 五分钟试用（就在这台机器上）

```bash
git clone <本仓库> && cd <本仓库>
selfhost/init.sh                                  # 只做一次：生成这台机器自己的随机口令，写进 selfhost/.env
docker compose -f selfhost/compose.yml up -d --build
docker compose -f selfhost/compose.yml ps         # 等 space 变成 healthy（首次要跑完全部数据库迁移，一两分钟）
```

起来之后入口是 <http://localhost:8092>。数据库迁移不用另外执行：`space` 每次启动都先跑迁移（有账本，跑过的不重跑）再开始接请求。

**为什么要先跑 `init.sh`**：仓库是公开的，写在仓库里的缺省口令等于没有口令 —— 拿到 `SESSION_SECRET` 的人能伪造登录会话，也能伪造文件的签名地址、读写任何一个已发布的文件。所以 `compose.yml` 里没有任何缺省口令：没有 `.env` 时 `docker compose` 当场报错。活页自己还有第二道：入口地址不是 localhost 时，口令是示例值（`dev-only-…`）或太短就拒绝启动。

下面的命令都在 `selfhost` 目录里执行（`cd selfhost`），这样 `docker compose` 不用每次带 `-f`。

### 1. 建第一个账号和实例的工作区

一个实例只有一个工作区。它由两件事之一建出来（各只建一次）：**引导口令**（这一步），或**管理员名单里的人第一次用企业账号登录**（第 3 步「一个实例一个工作区」）。两样都没做之前，别人登录只会看到「这个实例还没有准备好」。

只想让 Agent 连上来、完全不开浏览器，或者要先导入归档，就用引导口令。**在装活页的这台机器上**执行：

```bash
BOOT="$(grep '^BOOTSTRAP_TOKEN=' .env | cut -d= -f2)"
curl -sS -X POST http://127.0.0.1:8092/internal/bootstrap \
  -H "x-bootstrap-token: $BOOT" \
  -H 'content-type: application/json' \
  -d '{"nickname":"管理员","workspace":"我们公司"}'
```

返回里有三样东西：用户、工作区、一把 API 令牌（`token.plain`，形如 `sk-space-xxxxxxxx-…`）。**令牌明文只出现这一次**，记下来。

第一次调：建出实例的工作区（名字是你给的 `workspace`），这个账号是它的创建者。之后再调：只新建一个账号 + 一把令牌，进**同一个**工作区当负责人，不会建第二个工作区（`workspace` 那个名字不再起作用）。引导口令建的账号没有浏览器登录方式，只能凭令牌用。它属于内部口（`/internal/*`），只在三条同时成立时应答，否则一律 404：

- 连接来自本机或内网地址（回环与 10/8、172.16/12、192.168/16；`INTERNAL_SOURCE_CIDRS` 可改）；
- 请求上没有 `X-Real-IP` / `X-Forwarded-For` / `Forwarded`（有 = 经过了反向代理 = 不是在这台机器上直接打的）；
- `Host` 是 `localhost` / `127.0.0.1`（所以上面用的是 `http://127.0.0.1:8092`，不是你的域名）。

**账号建完就把它关掉**：`.env` 里把那一行改成 `BOOTSTRAP_TOKEN=`（留空），再 `docker compose up -d`。空 ⇒ 这条路由不存在。

### 2. 让 Agent 连上来（MCP）

MCP 地址是 `<入口地址>/mcp`，用 API 令牌做 Bearer 认证，不需要 OAuth：

```json
{
  "mcpServers": {
    "livepage": {
      "type": "http",
      "url": "http://localhost:8092/mcp",
      "headers": { "Authorization": "Bearer sk-space-xxxxxxxx-…" }
    }
  }
}
```

（`type` 这个字段各家客户端叫法不同：Claude Code 是 `http`，有的客户端是 `streamableHttp`。）
连上之后让 Agent「把这份报告发成活页」，它会调 `publish_file` 并把链接给你。

不经 Agent、直接传一个目录：

```bash
node cli/space-cli.mjs push ./我的页面目录 \
  --base http://localhost:8092 --token sk-space-xxxxxxxx-… --proposal <页面 id>
```

（页面 id 来自 `POST /api/proposals` 或 MCP 的 `create_proposal`。）

### 3. 浏览器登录

控制台在 `<入口地址>/app`。

**登录 cookie 要求安全来源。** 会话 cookie 是 `__Host-space_sess; Secure; HttpOnly; SameSite=Lax`，这一点自托管与托管区完全相同、没有放宽。浏览器只在两种地址上留得住它：

- `https://…`（正式使用，见下一节）；
- `http://localhost:<端口>` —— Chromium 系浏览器（Chrome / Edge）把 localhost 当安全来源，已实测能登录。Firefox、Safari 没测过，登录后又回到登录页就换 Chrome。

换成别的明文地址（`http://192.168.x.x:8092`…）时，登录请求本身会成功，但浏览器把 cookie 丢掉，表现是「登录后又回到登录页」。

**推荐：企业账号登录（OIDC 单点登录）。** 接一个讲标准 OIDC 的身份源 —— Keycloak、Microsoft Entra ID、Okta、Authing 等 —— 成员用企业账号登录，不用在活页里另管一套密码：

1. 在身份源里注册一个应用（Web 应用 / 机密客户端，授权码模式），回调地址登记为 `<SITE_URL>/app/login/oidc/callback`。
2. 把身份源给的三样东西写进 `.env`（**不是** `space.env`）：

   ```bash
   OIDC_ISSUER=https://sso.example.com/realms/company
   OIDC_CLIENT_ID=livepage
   OIDC_CLIENT_SECRET=<身份源生成的密钥>
   ```

3. `docker compose up -d`。登录页出现「企业账号登录」按钮即生效。

要知道的几点（完整说明、限制谁能登录、各身份源的备注、排错都在 [`docs/oidc-login.md`](../docs/oidc-login.md)）：

- 每个人第一次登录时确认注册，得到自己的账号，并进入这个实例唯一的工作区。谁是管理员、其他人进来是什么角色，见下面「一个实例一个工作区」。
- 不限制的话，身份源里**任何能登录这个应用的人**都能进来。要收窄：`OIDC_ALLOWED_EMAIL_DOMAINS` / `OIDC_ALLOWED_GROUPS`，或在身份源一侧只把应用分配给该用的人。
- `OIDC_ISSUER` 必须是 `https://`（只有 localhost 允许 `http://`）；活页的容器要能访问到身份源。
- 登录后在控制台里新建 API 令牌给 Agent 用（第 2 步）。

**其它登录方式在自托管下的情况：**

| 方式 | 能不能用 | 说明 |
|---|---|---|
| 企业账号（OIDC） | **能，推荐** | 见上 |
| Google 登录 | 不能用来建账号 | 任何 Google 账号都能通过 Google 的认证，所以它不算「你的身份源」：没有账号的人用它登录一律被拒。要用 Google Workspace 的账号，把它当 OIDC 身份源接（`docs/oidc-login.md`） |
| 邮箱验证码（`EMAIL_LOGIN=on`） | 不能用来建账号 | 同上（任何邮箱都收得到验证码）；发信还要 AWS SES |
| 微信扫码 | 不能 | 依赖活页自己的服务号 |
| 账号密码（`/app/login/review`） | 能，**只作临时办法** | 见下 |

**临时办法：点名的账号密码。** 还没有身份源、又想先在浏览器里看一眼时可以用。它原本是给应用市场审核员准备的测试入口，不是为日常使用设计的：不能自助注册、不能在页面上改密码（换密码 = 换哈希再 `up -d`）、界面上的昵称固定叫「平台审核」（可以让 Agent 用 MCP 的 `set_nickname` 改掉）。这样登录的账号和企业账号一样进实例的工作区，角色是 `SELF_DEFAULT_ROLE`；它**当不了管理员**（管理员名单只认企业账号），所以要先有工作区（引导口令建，第 1 步）它才登得进来。接好 OIDC 之后把它关掉。

```bash
cp space.env.example space.env
printf '%s' '你的密码（至少 12 位）' | docker compose exec -T space node scripts/review-login-hash.mjs
# 输出形如 scrypt$xxxx$yyyy —— 填进 space.env（带 $ 的值必须用单引号包起来）：
#   REVIEW_LOGIN_USER=admin
#   REVIEW_LOGIN_PASSWORD_HASH='scrypt$xxxx$yyyy'
docker compose up -d
```

然后打开 `<入口地址>/app/login/review`。连续输错有限频（每个来源地址 15 分钟 10 次）。更多账号：`REVIEW_LOGIN_EXTRA_ACCOUNTS=用户名=哈希,用户名=哈希`。

### 一个实例一个工作区：谁是管理员、其他人怎么进来

自托管的实例只有**一个工作区**，所有人的页面都在里面。经你的身份源登录的人不会各得一个个人工作区，也不会各得一套示例页。

| 谁 | 登录后 |
|---|---|
| 管理员名单里的人（`SELF_ADMIN_SUBJECTS` / `SELF_ADMIN_LOGIN_IDS` / `SELF_ADMIN_EMAILS`） | 工作区的**负责人**，也就是这个实例的管理员（管页面、管文件夹、管成员、导出导入归档）。工作区还没建时，由第一位登录的管理员建出来 |
| 其他经企业账号登录的人 | 自动进这个工作区，角色是 `SELF_DEFAULT_ROLE`：`editor`（协作者，缺省）或 `viewer`（只读） |
| 工作区还没建、来的人又不在名单里 | 不建账号，看到「这个实例还没有准备好」 |
| 没有账号的人用 Google / 邮箱验证码登录 | 不建账号，看到「这种登录方式不能加入这个实例」 |

写在 `space.env` 里，改完 `docker compose up -d`：

```bash
# 管理员，三种点名方式，可以混着写。优先用前两种：它们认的是身份源里的那个账号本身。
# ① 身份源里的 sub（逗号分隔；sub 里有逗号时写成 JSON 数组并整个用单引号包起来）
# SELF_ADMIN_SUBJECTS=3f2a…,9c1b…
# ② 登录标识：拿不到 sub 时用。被拒的人在自己的页面上看得到这一串（64 位十六进制），日志里也有
# SELF_ADMIN_LOGIN_IDS=5d41…（64 位）,a3f0…（64 位）
# ③ 身份源声明「已验证」的邮箱（逗号分隔，不分大小写，只收纯 ASCII 的地址）
# SELF_ADMIN_EMAILS=ada@example.com,bob@example.com
# 其他人进来的角色：editor（缺省）| viewer
# SELF_DEFAULT_ROLE=viewer
```

要知道的几点：

- **名单没写 = 谁也不会被自动设成负责人**，登录也建不出工作区。这时第一位负责人只能来自引导口令（第 1 步）；之后由已有的负责人在控制台「成员」页（`/app/members`）把别人设成负责人。
- **三种点名方式各读各的，不会串。** `SELF_ADMIN_SUBJECTS` 里的每一项只当身份源里原样的 sub；`SELF_ADMIN_LOGIN_IDS` 里的每一项只当登录标识（必须是 64 位十六进制，别的丢掉）。把登录标识写进 `SELF_ADMIN_SUBJECTS` 不起作用（启动日志里有一条 `[instance] ⚠️` 说明），写错地方只会少一个管理员，不会多一个。极少数身份源的 sub 本身就是 64 位十六进制：这种请用登录标识点名。
- **优先用 sub / 登录标识，少用邮箱。** 邮箱地址会被回收（人走了，地址给了后来的人），也可能在身份源里被改；sub 不会。邮箱只认身份源声明已验证的（`email_verified: true`）：身份源不签发这个声明（Microsoft Entra ID 通常如此）时，按邮箱点名不起作用。邮箱只按纯 ASCII 比，含非 ASCII 字符的地址写进名单会被丢掉（日志里有说明），请改用 sub / 登录标识。
- **不知道自己的 sub**（Entra 的 sub 是按应用生成的，管理后台里查不到）：让那个人先登录一次。工作区还没建时他会看到「这个实例还没有准备好」，页面上有**他自己的登录标识**（64 位十六进制），请他发给你；你把它写进 `SELF_ADMIN_LOGIN_IDS`，`up -d`，他再登录一次就建出工作区、成为负责人。日志里也有同一串：`docker compose logs space | grep '\[instance\]'`，被拒的那一行和「新成员加入」的那一行都带 `登录标识=<64 位十六进制>`，身份源给了已验证的邮箱时后面还有 `已验证邮箱=…`，可以用来核对发来这一串的是不是本人。登录标识不是秘密（它是身份源地址和 sub 的摘要，只在你这个实例、这个身份源下有意义），但**写进名单就等于给了管理员**：核对清楚是谁再写。
- **名单非空时它说了算**，每次企业账号登录对一次：在名单里 ⇒ 负责人；不在名单里的负责人 ⇒ 降回 `SELF_DEFAULT_ROLE`。所以写了名单之后，要加减管理员就改名单，别在成员页里改（下次登录会被改回去）。从名单里拿掉一个人，在他**下一次登录**时才降级：要立刻收回，同时在成员页把他降级或移出。名单为空时不升也不降。
- **拿不准就不动。** 名单里写了邮箱时，判断「他在不在名单里」要身份源这一次给出已验证的邮箱。这一次没拿到（身份源的 userinfo 一时不通，或它本来就不给）⇒ 这一次登录不升也不降，角色保持原样，不会因为身份源抖了一下就把管理员降掉。反过来说：名单里混着邮箱、身份源又从不给已验证邮箱时，按 sub / 登录标识拿掉的人不会在登录时自动降级 —— 这种身份源请只用 sub / 登录标识点名（名单里没有邮箱时，每次登录都照名单升降），或在成员页手工降。
  - **怎么看有没有这种情况**：每跳过一次，日志里有一行 `[instance] ⚠️ 没有对齐负责人：user=<账号 id> …`（`docker compose logs space | grep '没有对齐负责人'`）。同一个 id 每次登录都出现，说明他会一直是负责人。
  - **怎么手工降**：任一位负责人在成员页（`/app/members`）把他改成协作者 / 只读，或移出工作区。当场生效，他之后登录也不会自己升回去（除非名单里有他）。
  - **降级不是收回访问**：真正的收回是在身份源里停用这个人（之后登录不了），**并**在成员页把他移出（他已有的登录会话和 API 令牌这时才失效）。
- **只在第一次登录时自动加入。** 负责人把某个人移出工作区之后，他再登录不会自己回来（看到「你不在这个实例的工作区里」）。要让他回来：负责人在成员页**新发一条邀请链接**给他，他点开链接、按页面上的「登录」用企业账号登录，就按邀请上的角色回到工作区。只认移出**之后**发的邀请：移出之前就发出去的旧链接（比如发在群里的那条）带不回他；过期、撤销了的也不行。**一条邀请最多带回一个被移出的人，而且必须还没有人用过。** 邀请是「谁拿到谁能用」的链接，上面没有写发给谁：给每个人单独发一条、私下发给本人，别贴在群里；如果别的被移出的人抢先拿到并用掉了它，本人会被拒，成员页上会出现那个人 —— 把他移出，再给本人新发一条。要完全认人、不经过链接：负责人让自己的 Agent（接上 MCP）用 `add_member` 按账号 id 直接加他，他再登录就在工作区里了；账号 id 在日志里找（`[instance] 新成员加入…user=<账号 id>`，或他带着用不了的邀请来时那一行 `没有放行：user=<账号 id>`）。升级上来的实例里、早先还有自己工作区的人，登录后点邀请链接上的「加入」，也按同一套规则判。用临时账号密码登录的人不走这条路（在成员页把他移出后，要回来只能换企业账号登录）。
- **移出不等于封禁。** 要让一个人彻底进不来，在身份源那边停掉他（或用 `OIDC_ALLOWED_GROUPS` 收窄）。另外，一个人在控制台里自己注销了账号之后再用企业账号登录，算一位全新的成员（按 `SELF_DEFAULT_ROLE` 进来，原来的页面不会回来）。
- **谁能进来由身份源决定**：身份源里能登录这个应用的人都会成为成员。要收窄用 `OIDC_ALLOWED_EMAIL_DOMAINS` / `OIDC_ALLOWED_GROUPS`，或在身份源一侧只把应用分配给该用的人。活页不按人数限制成员。
- **示例页整个实例最多放一次**：第一位能编辑的人进到一个空的工作区时放 5 张。不想要：`space.env` 里写 `SAMPLE_SEED=0`。
- **工作区的创建者**：用引导口令建的 ⇒ 那个引导账号；由管理员登录建的 ⇒ 一个没有任何登录方式的系统账号（昵称「实例账号」）。创建者不能被降级或移出，所以谁离职都带不走工作区。
- **实例管理员 = 实例工作区里的负责人**（名单里的人、引导口令建的账号、以及名单为空时负责人在成员页设的负责人）。在托管的活页上，有几件事只有工作区「归属的那个人」（创建者）能做；在自托管的实例工作区里，负责人都算这一档 —— **不是一个人，是每一位**：管理员名单里的、引导口令建的、还有在成员页被别人升成负责人的，权限一样，没有「主负责人」。把谁设成负责人，就等于让他能看、能导出这个实例里的全部内容：
  - 经 HTTP 导出 / 导入归档（`/api/export`、`/api/import`、`space-cli.mjs export / import --base …`），用**自己的** API 令牌或登录着的控制台，导出的是整个工作区，包括所有人的「仅自己」页；
  - 看得到**所有成员**设成「仅自己」的页（也包括别的负责人的）。界面上写的「只有你和空间负责人能看到」在这里指每一位负责人。请把这一点告诉你的成员：在自托管的实例里，「仅自己」的页对实例管理员不是秘密。
  被降级（从名单里拿掉后下一次登录，或在成员页被改了角色）的人当场失去这一档。只对实例的工作区成立：升级上来的实例里各人早先的工作区照旧只有创建者能导出、能看「仅自己」的页。
  还有两件事仍然只有创建者能做（管理员登录建的工作区里目前没有人能做）：修改 API 令牌的授权模式、改工作区的默认海报样式。
- **不登录就能发布的入口缺省不存在。** 托管版有一条免登录的快速发布通道（网页 `/quick`、接口 `/api/quick`、MCP `/mcp/quick`），任何打得开你这个地址的人都能用它往实例里放页面，不经过你的身份源。自托管缺省不挂这三条（404）。确实要开（比如实例只在内网）：`space.env` 里写 `SELF_GUEST_PUBLISH=on`。这样发出来的页面不在实例的工作区里，各自独立、到期自动清理。
- **不能另建工作区、不能绕开身份源建账号。** 小程序注册、邀请卡、合作方开号、控制台「新建空间」这些在托管版里会新建账号或工作区的入口，在自托管下一律拒绝。
- 工作区的名字：引导口令建的用你给的名字；管理员登录建的叫「团队空间」（`SELF_WORKSPACE_NAME` 可以改），负责人之后可以在控制台改名。

**从更早的版本升级上来的实例**（那时每个人登录都各得一个个人工作区）：已有的工作区和里面的页面原样留着，各自的所有者照旧登录到自己的那一个，谁也不会被自动挪动，也没有人因此多看到别人的页面。新来的人需要一个「实例的工作区」：

- 想让大家都进某一个已有的工作区：`space.env` 里写 `SELF_WORKSPACE_ID=<那个工作区的 id>`（id 在那位所有者的 `GET /api/me` 的 `workspace.id`）。之后新登录的人进它；已经有自己工作区的老用户不会自动进来，由负责人在成员页邀请。
- 不写：第一次用引导口令、或管理员名单里的人第一次登录时，会新建一个空的工作区作为实例的工作区。

## 正式使用：自己的域名 + HTTPS

给别人用（不只是本机）就必须上 HTTPS —— 登录 cookie、读者的查看凭据（口令页、私密页）都只在安全来源下工作。活页自己不管证书，**TLS 在你自己的反向代理上做**。

### 要准备的

1. **两个名字**
   - 入口域，例如 `livepage.example.com` —— 控制台、MCP、上传。
   - 内容域的泛域名，例如 `*.pages.example.com` —— 每个工作区的页面在 `<工作区短名>.pages.example.com` 上。内容域必须是**与入口域不同的站点**，这样页面里的脚本碰不到控制台的登录态。
2. **DNS**：`livepage.example.com` 与 `*.pages.example.com` 都解析到这台机器（或你的反向代理）。
3. **证书**：一张覆盖 `livepage.example.com`，一张**泛域名证书**覆盖 `*.pages.example.com`（泛域名证书一般要用 DNS 验证签发）。
4. **反向代理**，转到 `127.0.0.1:8092`（见下）。

`.env`（`init.sh --site-url https://livepage.example.com` 可以在生成时就写好入口地址）：

```bash
SITE_URL=https://livepage.example.com
CONTENT_BASE=pages.example.com
CONTENT_LINKS=1
TRUSTED_PROXY_CIDRS=<反向代理连过来的地址，见下>
```

入口地址不是 localhost 时，活页会核对口令：`SESSION_SECRET`、`BOOTSTRAP_TOKEN`、`OPS_INTERNAL_TOKEN`、数据库口令是示例值（`dev-only-…`），或前三个太短（`SESSION_SECRET` 不足 32 个字符、另两个不足 24 个），**拒绝启动**并在日志里说是哪一个。`init.sh` 生成的口令都满足。

### 反向代理

现成的示例：[`proxy/Caddyfile`](proxy/Caddyfile)、[`proxy/nginx.conf`](proxy/nginx.conf)。不管用哪一种，代理必须做到：

- **原样透传 `Host`** —— 活页按 Host 区分入口域和各工作区的内容域。
- **把真实的客户端地址写进 `X-Forwarded-For` 的最右一段**（覆写成它，或追加在后面：nginx 的 `$remote_addr` / `$proxy_add_x_forwarded_for`，Caddy 缺省就写）。代理不发 `X-Forwarded-For` 时，才必须把 `X-Real-IP` 覆写成真实的客户端地址、不透传客户端自己带的（Caddy 缺省不写这个头；nginx 不写 `proxy_set_header X-Real-IP $remote_addr` 就原样透传）。两份示例两个头都写了。
- **拒绝外面对 `/internal/` 的访问**（两份示例都回 404）。
- **入口域与内容域通常是两张证书**：nginx 里一个 `server` 块只能挂一张，所以示例是两个 `server` 块（一张同时写了两个名字的 SAN 证书才可以合成一个）。
- **上传**：文件是直传到 `<入口地址>/_fs/o` 的。代理的请求体上限要放开到你允许的单文件大小（活页自己的上限是 `STORAGE_FS_MAX_PUT_BYTES`，缺省 2 GiB），最好边收边转（nginx：`proxy_request_buffering off`）。活页这一侧一次上传最长 6 小时（`STORAGE_FS_REQUEST_TIMEOUT_S`），中途连续 120 秒没有数据就断开（`STORAGE_FS_PUT_IDLE_S`）；放宽的只有上传，别的请求整个发完的时限还是 5 分钟。

**`TRUSTED_PROXY_CIDRS`：告诉活页哪台是你的代理。** 活页缺省不相信任何请求带来的 `X-Real-IP` / `X-Forwarded-For`（这些头谁都能写），访客地址按 TCP 连接的对端记。前面有代理时，所有请求的对端都是代理 —— 不配这一项功能照常，但登录锁定、口令页这些按来源地址的限频会把所有访客算成同一个人（一个人输错密码，大家一起被锁）。配了之后，只有从这些地址连过来的请求带的头才算数，取法是：有 `X-Forwarded-For` 就从右往左，取第一段不属于 `TRUSTED_PROXY_CIDRS` 的地址（每台代理把自己看到的来源追加在最右，更左边的是客户端自己能写的）；没有 `X-Forwarded-For` 才用 `X-Real-IP`。先看 `X-Forwarded-For` 是因为客户端自带的 `X-Real-IP` 在不少代理的缺省配置下会被原样转进来。前面有两层代理（CDN 或负载均衡 → 本机代理）时，把两层的地址都写进来。

只支持 IPv4 的地址和网段。写了 IPv6 的（或打错的）条目不会生效，启动日志里有一行 `[proxy] ⚠️ TRUSTED_PROXY_CIDRS 里这几项认不出…` 点名是哪几项；代理要经 IPv4 连到活页（同机就是 `127.0.0.1` 或 Docker 网桥的网关地址）。

填什么：代理起来、有请求经过之后看日志 ——

```bash
docker compose logs space | grep '\[proxy\]'
# [proxy] 来自 172.18.0.1 的请求带了 x-real-ip / x-forwarded-for，但 172.18.0.1 不在 TRUSTED_PROXY_CIDRS 里 —— 这些头已忽略…
```

把那个地址写进 `.env`（`TRUSTED_PROXY_CIDRS=172.18.0.1`，多个用逗号分隔，可以写网段），再 `docker compose up -d`。代理与活页在同一台机器上时，它一般是 Docker 网桥的网关地址。

不要把活页的端口直接绑到 `0.0.0.0`（`LIVEPAGE_BIND` 保持 `127.0.0.1`）：那样局域网里的机器绕过了代理，内部口就只剩口令一道门。

这个形态（HTTPS + 内容域）我们用 Caddy 的本地证书在 `https://lp.localtest.me:8443` + `*.c.localtest.me:8443` 上实测过：公开页面在内容域上正常打开、控制台能登录、CLI 上传正常。

**没有证书时为什么不能开内容域**：内容域只有 HTTPS 一种形态（服务端发出的内容域链接一律是 `https://`）。在明文 HTTP 上开 `CONTENT_BASE`，页面链接和页面里的 iframe 都会指向打不开的 `https://` 地址。所以试用时的缺省是不开内容域：页面由入口域自己出，放在沙箱 iframe 里。沙箱里的页面功能比内容域上少（例如页面自己的 `localStorage` 不可用、页面里直接 `fetch('./_data/…')` 不通，要走平台注入的 SDK），够看效果，正式使用请开内容域。

## 处理举报：下架与恢复

读者可以从页面上的「举报」入口（`<入口地址>/report?p=<页面 id>`）提交举报，举报进数据库。自托管没有活页托管版的运营后台，由你自己用运营口处理 —— 一组只在本机上能调的接口（`/internal/ops/*`，规则同上面的 `/internal/bootstrap`：本机直连、`Host` 是 `127.0.0.1`、不经代理）。

它由 `OPS_INTERNAL_TOKEN` 打开（`init.sh` 已经生成；清空 ⇒ 这一组路由不存在）。每个请求带两个头：`x-internal-token`（口令）和 `x-ops-actor`（处理人的名字，字母数字和 `_.@-`，写进审计记录）。

```bash
OPS="$(grep '^OPS_INTERNAL_TOKEN=' .env | cut -d= -f2)"
ops() { curl -sS -H "x-internal-token: $OPS" -H 'x-ops-actor: it-admin' -H 'content-type: application/json' "$@"; echo; }

# 看待处理的举报（status=open | resolved | all）：每条有 id、页面标题、所属工作区、举报理由、举报人留的联系方式
ops 'http://127.0.0.1:8092/internal/ops/reports?status=open'

# 下架：页面停止访问、当前版本作废。resolution 是给自己留的处理说明（可省）
ops -X POST http://127.0.0.1:8092/internal/ops/reports/<举报 id>/takedown -d '{"resolution":"含他人隐私，已下架"}'

# 驳回举报并恢复访问（举报提交后页面可能已被自动暂停）
ops -X POST http://127.0.0.1:8092/internal/ops/reports/<举报 id>/restore -d '{"resolution":"核实无问题"}'

# 下架并封禁发布者的账号
ops -X POST http://127.0.0.1:8092/internal/ops/reports/<举报 id>/ban -d '{}'
```

成功时返回 `{"code":0,"msg":"ok","data":{…}}`；一条举报只能处理一次（再处理回 409）。口令不对回 401，没带 `x-ops-actor` 回 403，不是从本机直连回 404。

## 从托管的活页搬过来（导入归档 `.lpz`）

在托管的活页上由空间负责人导出整个工作区（`space-cli.mjs export --workspace --out <文件>.lpz`），再导进这里的一个工作区。页面、每一版的文件、数据表与读者写回、留言、读者上传的图、文件夹、好看地址都带；页面 / 版本的 id 不变，所以页面里写死的引用照样有效。规则与报告的每一项在 [`docs/lpz-format.md`](../docs/lpz-format.md) §12。

工作区大（超过 500 页，或版本、文件、大小超过一份归档的上限）时，同一条导出命令会自动分成几份：`<文件>.part01.lpz`、`<文件>.part02.lpz` …（§13）。每一份都是一份完整的归档，**全部导进同一个工作区**才是整个工作区；下面的步骤对一份和几份都适用。

分份导完看命令行最后几行：

- 「有 N 页自己就超过了一份归档的上限」：这些页（版本很多、文件很大的单页）哪一份里都没有，命令行把 id 列出来了。按它给的命令一页一页单独导出（`export --proposal <id> --versions current --out <文件>.lpz`，只带当前版），再各自导入。
- 「少了 N 页」：导出期间有页从回收站恢复、或带着旧 id 导入进来，它们排在已经导过的位置之前，这一套里没有。等工作区不再变动时换一个 `--out` 重新导一套，或把缺的页按页导出。
- 一份下到一半断了：命令行自己会从同一处再要（最多 3 次）；还是不行就重跑提示里的那条命令（`--after <id>`）。原因是其中一页写出来比预估的大时，服务端已经记下那一页，再要时会绕过它，真装不下的在最后列出来。

**1. 打开开关**（`space.env`，改完 `docker compose up -d`）：

```bash
SPACE_ARCHIVE_IMPORT=on
# 导完想从这里再导出一份核对（下面第 4 步）或做备份：写上目标工作区的 id（逗号分隔；* = 全部）
SPACE_ARCHIVE_EXPORT_WORKSPACES=<工作区 id>
```

导入的内容不再过内容审核，所以这个开关只给自己部署的实例用。

**2. 先定好导进哪个工作区。** 页面 id 原样落下，一个 id 在一个实例上只能属于一个工作区：导进 A 之后，同一份归档再导进 B 会整份被拒（`id_in_other_workspace`）。导入的人 = 那个工作区的负责人，归档里成员写的东西都记在他名下。

自托管的实例只有一个工作区，所以就是导进它。导入、导出要由实例管理员（工作区的创建者，或实例工作区里的负责人）来做，用他自己的 API 令牌：

- 推荐：**先用引导口令建工作区**（上面「建第一个账号和实例的工作区」）。返回的那把令牌就是创建者的令牌，工作区 id、账号 id、昵称都在返回里（或 `curl -sS -H "authorization: Bearer <令牌>" http://localhost:8092/api/me` 的 `workspace.id` / `user.id` / `user.nickname`）。导完之后大家用企业账号登录，进的就是这个工作区。
- 工作区是管理员登录建出来的：创建者是系统账号「实例账号」，没有令牌。两条路：管理员在控制台「令牌」页（`/app/tokens`）建一把自己的 API 令牌，经 HTTP 导（归档里成员写的东西记在这位管理员名下）；或用下面第 3 步的运维入口导（记在「实例账号」名下）。工作区 id 看日志 `docker compose logs space | grep '\[instance\] 实例工作区已建'`，或管理员的 `GET /api/me`。
- **先导入、再让人登录**最省事：第一位能编辑的人进到空的工作区时平台会放 5 张示例页（整个实例只放一次），先导入就不会放。已经放了就导入前删掉，否则第 4 步的核对会多出这几页；或者在 `space.env` 里写 `SAMPLE_SEED=0`。

**3. 导入。** 归档在服务器上时用运维入口（不经 HTTP，大文件、代理有上传时限时也用它）：

```bash
# 把归档送进容器（容器重建后 /tmp 是空的：每次导入前送一次）。经标准输入写，容器里的文件归服务进程自己 ——
# 不用 `docker compose cp`：它连宿主机上的属主与权限一起带进去，宿主机上是 0600 的文件进了容器服务进程读不了（EACCES）。
docker compose exec -T space sh -c 'cat > /tmp/import.lpz' < <文件>.lpz
docker compose exec -T space node dist/archive/cli-main.js archive-import --workspace <工作区 id> --file /tmp/import.lpz --dry-run
# 报告先写在容器里、再取出来（几百页的归档报告有几百 KiB）
docker compose exec -T space sh -c 'node dist/archive/cli-main.js archive-import --workspace <工作区 id> --file /tmp/import.lpz --json > /tmp/import-report.json'
docker compose exec -T space cat /tmp/import-report.json > import-report.json
```

报告为什么不直接 `… --json > import-report.json`：2026-12-19 之前构建的镜像里，这条命令的输出接在管道上时会断在 64 KiB 左右（半截 JSON、退出码仍是 0）；之后的镜像两种写法都完整。上面的写法新旧镜像都对。拿到报告后 `node -e 'JSON.parse(require("fs").readFileSync("import-report.json","utf8"))'` 不报错就是完整的。

也可以经 HTTP 用实例管理员的令牌（引导口令返回的那一把，或管理员在控制台里建的自己的 API 令牌）导（`POST /api/import`，先在本地核对一遍再上传）：`node cli/space-cli.mjs import <文件>.lpz --base http://localhost:8092 --token <令牌> [--dry-run]`。同一份归档再导一遍什么都不写（报告「没有要改的」）；导到一半断了，同一条命令再跑一遍接着导完。

分成几份的：运维入口一份跑一次（`--file` 换成下一份，先后不限）；`space-cli.mjs import` 可以直接给放着各份的目录或把几份都列上（`import ./parts/ …`），它按顺序一份一份传，碰到限频自己等。第一份的报告里会有 `folder_cover_dropped` / `folder_layout_refs_dropped`：文件夹的封面、排版里指向「还没导进来的那几份里的页」的条目先空着，后面的份导进来时自动补上。

导完：口令页有了新口令（控制台「谁能看」里看，报告和日志里没有）；公开页的读者直接拿到内容（缺省的不审核模式下导入的版本就是放行的，也不过本实例的本地规则扫描 —— `B2B_SCAN_MODE`，出厂是只记录的 `shadow`，只有你把它改成了 `enforce` 才有差别：导入的内容不会被这条规则拦下；接了真的审核后端的实例上，导入的版本先只放给成员，第一位读者会先看到一下「内容安全检查中」，本实例的审核过了自动显示）；分享链接是这里新生成的，旧的托管链接不会指过来。

**4. 核对（可选）。** 从这里再导出一份，与源站的归档逐条比（同一个比较器，允许不同的地方只有 `src/archive/compare.ts` 的 `ROUNDTRIP_ALLOWED`）：

```bash
node cli/space-cli.mjs export --workspace --out roundtrip.lpz --base http://localhost:8092 --token <令牌>
cd core/space && npm ci && node --import tsx scripts/lpz-acceptance-compare.ts <源站的>.lpz roundtrip.lpz \
  --importer-id <负责人的账号 id> --importer-name <负责人的昵称> --pages 10
```

分成几份的：两边都可以给一个目录（里面是各份 `.lpz`）或用逗号分开的几份，脚本先把每一边合成一份再比 —— `scripts/lpz-acceptance-compare.ts ./source-parts/ ./roundtrip-parts/ …`；从这里再导出时 `--out roundtrip.lpz` 同样会写成 `roundtrip.part01.lpz …`。哪一边不是完整的一套（缺了某一份）不出结论。超限而单独导出的那几页不在源站的这一套里：先比完这一套再把它们导进来；先导进来了的话，它们会被列成「第二份多出来的」，这几页拿各自的单页归档另比（脚本两边各给一份）。

打印整份的结论（`equivalent=true` 才算对上）和前 10 页的逐页对照：版本与每个文件的 sha256、每张表的行数、留言与读者上传的图。手边没有真实归档时，`node --import tsx scripts/lpz-synthetic-source.ts synthetic.lpz` 造一份 10 页的合成归档先把这四步走一遍。

## 数据在哪、怎么备份

全部在三个 Docker 具名卷里（`docker volume ls | grep livepage`）：

| 卷 | 内容 | 丢了会怎样 |
|---|---|---|
| `livepage_mysql-data` | 账号、工作区、页面与版本的记录、数据表、阅读统计 | 全没了 |
| `livepage_objects` | 发布的文件本身（HTML、图片、PDF…） | 记录还在，但页面打不开 |
| `livepage_redis-data` | 限频计数、登录进行中的临时状态（如 OIDC 的跳转）、缓存、每日清理的「今天跑过」标记 | 都可重建。登录会话不在这里（在签了名的 cookie 里），**不用重新登录**；正在登录的人要重点一次 |

备份 = 导出 MySQL + 拷走对象卷（两样要在同一时刻的，先停写入或挑没人用的时候）+ `.env`（里面的 `SESSION_SECRET` 恢复时要沿用）：

```bash
# 1) 库
docker compose exec -T mysql sh -c 'mysqldump -ulivepage -p"$MYSQL_PASSWORD" --single-transaction --no-tablespaces livepage' | gzip > livepage-db-$(date +%F).sql.gz
# 2) 文件
docker run --rm -v livepage_objects:/objects:ro -v "$PWD":/backup alpine tar czf /backup/livepage-objects-$(date +%F).tgz -C /objects .
```

恢复：新机器上放好原来的 `.env` → `up -d` 让库和卷建出来 → `docker compose stop space` → 把 SQL 导回 `livepage` 库、把 tar 解回 `livepage_objects` 卷（属主保持 1001:1001）→ `docker compose start space`。`SESSION_SECRET` 换了的话，已有的登录会话和已发出的签名地址都会失效（API 令牌不受影响）。

升级：`git pull` 后 `docker compose up -d --build`。新版本带的数据库迁移在启动时自动执行。**升级前先备份**；迁移只有往前，没有自动回退。`lp upgrade --yes` 把「备份 → 校验备份 → 换版本 → 自检」做成一条命令，并留下旧镜像以便 `lp upgrade --rollback <备份目录> --yes` 回退（库、文件卷、`.env` 一起回到备份那一刻；之后写进去的数据会丢）。

`docker compose down` 只停服务、数据还在；`docker compose down -v` 会把三个卷一起删掉。

### 换数据库口令

`.env` 里的 `MYSQL_PASSWORD` / `MYSQL_ROOT_PASSWORD` **只在第一次建库时写进库里**。库建好之后只改 `.env` 不会改库里的口令，结果是活页连不上数据库。要换，先在库里改，再改 `.env`：

```bash
# 1) 在库里把应用账号的口令改掉（NEW 换成新口令；只用字母和数字，它会出现在连接地址里）
NEW=<新口令>
docker compose exec -T mysql sh -c "mysql -uroot -p\"\$MYSQL_ROOT_PASSWORD\" -e \"ALTER USER 'livepage'@'%' IDENTIFIED BY '$NEW'\""
# 2) 把 .env 里的 MYSQL_PASSWORD 改成同一个值
# 3) 让容器带着新值重建
docker compose up -d
```

root 的口令同理：`ALTER USER 'root'@'localhost' IDENTIFIED BY '…'; ALTER USER 'root'@'%' IDENTIFIED BY '…';`，再改 `.env` 里的 `MYSQL_ROOT_PASSWORD`。

## 每日清理

托管区靠定时任务每天清一次过期的东西；自托管由 `space` 自己做：每天北京时间 01:20 之后跑一次（那个钟点机器关着，开机后补上；重启不会重跑）。它做的事：

- 汇总前一天的阅读数据，删掉超过保留期的阅读明细（`EVENTS_RETENTION_DAYS`）、过期的读者凭据；
- **删文件**：放进回收站满 30 天的页面（库里的记录和盘上的文件一起）、注销满 30 天的账号、建了却没传完超过 24 小时的上传、过期的回放分片。这些删除不可逆。

「今天跑过」是跑完才记的（记在 Redis）。几个 `space` 实例共用一个 Redis 时，同一刻只有一个实例在跑（Redis 里有一把锁），它跑完之后别的实例看到的是「今天跑过了」；正在跑的那个实例中途被停掉 ⇒ 最多 1 小时后由别的实例（或它自己重启后）接着跑。每一步都可以重复执行（重算同一天的汇总、删早就该删的东西），结果一样。

日志里找 `analytics-rollup:` 和 `[self-maintenance]`。手工跑一次：`docker compose exec space node dist/analytics/rollup-main.js`。自己另有调度时可以关掉内置的：`space.env` 里写 `SELF_MAINTENANCE=off`（下面的每小时清扫也一起关）。

## 每小时：扣着的版本

`space` 每小时第 5 分钟之后看一次（几个实例共用一个 Redis 时只有一个会跑）：

- **待你确认的版本**：发布时选了先不公开（`hold`）、满 72 小时还没确认的，自动从「待你确认」收进版本记录。读者看到的版本不变，之后照样可以发布它。不想自动收：`space.env` 里写 `SPACE_HOLD_EXPIRE=off`。
- **复核中的版本**：只在接了云厂商审核（`MODERATION_BACKEND=aliyun` / `rekognition`）时才有这一步 —— 等过 4 小时（`REVIEW_SLA_HOURS`，`0` = 关）没人处理、命中都不是高风险的自动放行；高风险的一直等人处理。缺省的「不审核」不跑它：那时能让一版停在复核里的只有活页自己的两条规则（空壳页里藏着跳去别处的混淆脚本、与被你下架过的文件完全相同），它们都要人看过才放：用「处理举报」那一节的运营口，`GET /internal/ops/review` 看在等的，`POST /internal/ops/versions/<版本 id>/approve`（或 `/reject`）处理。

日志里找 `[self-sweeps]`、`hold-expire:`、`review-sla:`。不发任何消息。

## 配置一览

`compose.yml` 读同目录的 `.env`（`init.sh` 生成，各项说明见 `.env.example`）；只给 `space` 容器的其它开关写在 `space.env`（见 `space.env.example`）。下表里标了「.env」的变量只能写在 `.env`。

| 变量 | 缺省 | 说明 |
|---|---|---|
| `SITE_URL`（.env） | `http://localhost:8092` | 入口地址。不是 localhost 就必须是 `https://` |
| `CONTENT_BASE` / `CONTENT_LINKS`（.env） | 空 | 内容域后缀 / 发出的链接是否指向内容域。只在 HTTPS 下打开 |
| `SESSION_SECRET`（.env） | 无，`init.sh` 生成 | 会话与文件签名地址的密钥，≥ 32 字符 |
| `BOOTSTRAP_TOKEN`（.env） | `init.sh` 生成 | 引导口令，≥ 24 字符；留空 = 关掉引导接口 |
| `OPS_INTERNAL_TOKEN`（.env） | `init.sh` 生成 | 运营口的口令，≥ 24 字符；留空 = 关掉运营口 |
| `MYSQL_PASSWORD` / `MYSQL_ROOT_PASSWORD`（.env） | 无，`init.sh` 生成 | 只在第一次建库时生效（见「换数据库口令」） |
| `TRUSTED_PROXY_CIDRS`（.env） | 空 | 反向代理连过来的地址（IPv4 地址或网段）；只有它带来的 `X-Forwarded-For` / `X-Real-IP` 才算数 |
| `OIDC_ISSUER` / `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` 等（.env） | 空 | 企业账号登录，见 `docs/oidc-login.md` |
| `SELF_ADMIN_SUBJECTS` | 空 | 实例管理员（= 工作区的负责人），按身份源里原样的 sub 点名。空 = 谁也不会因它成为负责人。见「一个实例一个工作区」 |
| `SELF_ADMIN_LOGIN_IDS` | 空 | 实例管理员，按登录标识点名（64 位十六进制；被拒的人在自己的页面上看得到，日志里也有）。别的形状的条目丢掉 |
| `SELF_ADMIN_EMAILS` | 空 | 实例管理员，按身份源声明已验证的邮箱点名（纯 ASCII）。三项都空 = 谁也不会被自动设成负责人 |
| `SELF_GUEST_PUBLISH` | 关 | `on` = 挂上免登录的快速发布（`/quick`、`/api/quick`、`/mcp/quick`）。缺省这三条不存在 |
| `SELF_DEFAULT_ROLE` | `editor` | 其他经企业账号登录的人进工作区的角色：`editor` / `viewer`（写错了按 `viewer`） |
| `SELF_WORKSPACE_ID` | 空 | 点名一个已有的工作区当实例的工作区（升级上来的实例用）。点名的不存在 ⇒ 谁也登不进来，日志和页面上会说 |
| `SELF_WORKSPACE_NAME` | `团队空间` | 管理员登录建出来的工作区叫什么 |
| `SELF_TERMS_URL` / `SELF_PRIVACY_URL` / `SELF_AUP_URL` / `SELF_COMPLAINT_URL` | 空 | 你自己的用户协议 / 隐私政策 / 使用规范 / 举报与投诉规则放在哪（`http` / `https` 的完整地址）。写了 ⇒ `/terms`、`/privacy`、`/aup`、`/complaint` 跳过去；没写 ⇒ 那一页是「运营方还没提供」的说明。写得不对的会被忽略，启动日志里有一句 |
| `SAMPLE_SEED` | 开 | `0` = 不放示例页 |
| `LIVEPAGE_BIND` / `LIVEPAGE_PORT`（.env） | `127.0.0.1` / `8092` | 容器端口绑在宿主机哪里。端口要与 `SITE_URL` 里的一致（前面有反向代理时不用） |
| `STORAGE_BACKEND` | `fs`（写了 `S3_BUCKET` 则 `s3`） | `fs` 本机盘 / `s3` 你自己的 S3 兼容桶 / `oss` 你自己的阿里云 OSS 桶（见下面「用阿里云 OSS 存文件」） |
| `OSS_BUCKET` / `OSS_REGION` / `OSS_ENDPOINT` / `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` | 无（都要写） | 只在 `STORAGE_BACKEND=oss` 时用：桶名、地域（`oss-cn-hangzhou` 这种带 `oss-` 的写法）、服务端读写用的 endpoint（同地域内网或公网）、只对这个桶有权限的 AccessKey |
| `OSS_SIGNATURE_VERSION` | `v4` | 请求 OSS 用哪一版签名。新建的桶用 `v4`；`v1` 只留给还认 V1 的老桶 |
| `STORAGE_FS_PUBLIC_URL` | = `SITE_URL` | 文件直传 / 直读的签名地址长在哪个 origin 上 |
| `STORAGE_FS_MAX_PUT_BYTES` | `2147483648` | 单个文件上限 |
| `STORAGE_FS_REQUEST_TIMEOUT_S` / `STORAGE_FS_PUT_IDLE_S` | `21600` / `120` | 一次上传最长多久 / 中途多久没有数据就断开（秒） |
| `MODERATION_BACKEND` | `none` | 不审核。想接云厂商的审核（`aliyun` / `rekognition` 加对应凭据）：厂商要从公网拉图片和视频，**入口地址必须是公网上打得开的 https 域名**，只在内网或 localhost 上的实例接不了 |
| `SELF_MAINTENANCE` | 开 | `off` = 不跑内置的每日清理和每小时清扫 |
| `SPACE_HOLD_EXPIRE` | `on` | `off` = 待你确认的版本满 72 小时也不自动收进版本记录 |
| `SELF_MAINTENANCE_HEAP_MB` | 空 | 每日清理那个子进程自己的内存堆上限（MB，≥ 64）；空 = 与 `space` 进程相同 |
| `SPACE_ARCHIVE_EXPORT_MAX_PER_PROCESS` / `SPACE_ARCHIVE_EXPORT_MAX_CONCURRENT` | `1` / `2` | 同时导出几份归档（不管是哪个工作区）：每个 `space` 进程几份 / 共用同一个 Redis 的所有进程合计几份。超过的那一次回 429（`archive_at_capacity`），命令行会自己排队等（缺省最多等 60 分钟，`--capacity-wait <秒>` 可改）。导出一份约多占 200 MiB 内存，机器内存宽裕再调大；只有一个进程时实际生效的是两者里小的那个 |
| `SPACE_ARCHIVE_EXPORT_DAILY_BYTES` | `0` | 每个工作区每天（UTC 自然日）最多导出多少字节的归档，按每一份开导时的预估大小累计。`0` = 不限（自托管的缺省：出流量是你自己付的）；想限就写一个不带单位的字节数（`21474836480` = 20 GiB）。当天的第一份不管多大都放行；超过的那一次回 429（`archive_daily_limit`），命令行不重试，说清什么时候重置后停下。需要 Redis，没有 Redis 时这一项不生效 |
| `SPACE_WECHAT` / `SPACE_PAY_ENABLED` / `SMS_BASE` / `SPACE_EDGE_PURGE` / `AI_GATEWAY_BASE`+`AI_GATEWAY_KEY` | 关 | 微信、支付、短信、CDN 刷新、AI 功能，自托管缺省都不挂载 |

### 用阿里云 OSS 存文件

把文件放到你自己阿里云账号下的一个私有桶里（多台机器共用、或者不想把文件放在本机盘上时）。`space.env` 里写：

```
STORAGE_BACKEND=oss
OSS_BUCKET=<桶名>
OSS_REGION=oss-cn-hangzhou
OSS_ENDPOINT=https://oss-cn-hangzhou-internal.aliyuncs.com
OSS_ACCESS_KEY_ID=<AccessKey ID>
OSS_ACCESS_KEY_SECRET=<AccessKey Secret>
OSS_SIGNATURE_VERSION=v4
```

- **签名版本**：自托管缺省就是 `v4`，写出来只是为了一眼看得见。阿里云在 [2024-11-29 的公告](https://www.alibabacloud.com/en/notice/notice_on_the_discontinuation_of_the_oss_v1_signature_algorithm_40f)里说，V1 签名从 2025-03-01 起分阶段不再对新账号（新 UID）开放，从 2025-09-01 起停止维护、并分阶段不再对新建的桶开放 —— 现在新建的桶用 V1，上传和读取可能直接被拒。V4 新桶老桶都能用。启动日志里 `[region]` 那一行写着 `storage=oss(v4)` 就是生效了。
- **`OSS_REGION` 必须是桶真正所在的地域**，并且和 `OSS_ENDPOINT` 是同一个：V4 把地域算进签名，写错了每一次上传 / 读取都会被 OSS 拒掉。两者对不上、或者没写 `OSS_BUCKET` 时，服务会拒绝启动并说明是哪一项。
- `OSS_ENDPOINT` 是服务端读写用的：机器和桶在同一个地域的阿里云内网里就用内网域名（`…-internal.aliyuncs.com`，不计流量费），否则用公网域名（`https://oss-cn-hangzhou.aliyuncs.com`）。
- 上传文件的人（Agent / CLI）和看音视频的读者是**直接连桶的公网域名** `<桶名>.oss-<地域>.aliyuncs.com` 的（签名地址，最长 1 小时有效），他们的网络要能访问它。
- AccessKey 用一个只对这个桶有读写权限的 RAM 用户的，不要用主账号的。

基础镜像的版本钉在 `compose.yml` 里：`mysql`、`redis`，以及构建 `space` 用的 Node 镜像（构建参数 `NODE_IMAGE`），都是确切的版本号，不跟着会动的标签走。升级它们 = 改那里的版本号（改了 `NODE_IMAGE` 要 `up -d --build`）。

## 验证这一套是好的

对着正在跑的这一套（不另起一套）：`node selfhost/lp.mjs doctor --base <入口地址> --token-file selfhost/.lp/owner-token`。从另一台机器对着公网地址跑，还会查 `/internal/*` 和数据库端口在外面打不开。

```bash
selfhost/smoke.sh
```

它用**自己的一套**（单独的 compose 项目 `livepage-smoke`、临时生成的口令、自己的卷）起服务、建账号、用 CLI 传一页、读回来逐字节比对、交一行数据、重启容器确认都还在，最后把这一套连卷一起拆掉。不碰你正在用的那一套的数据；但缺省也用 8092 端口，正式的那一套在跑时换一个：`LIVEPAGE_PORT=18092 selfhost/smoke.sh`。

## 已知限制

- **登录**：没有自助注册 / 找回密码（账号来自你的身份源）；Google 登录、邮箱验证码登录不能用来建账号。没配 OIDC 时登录页只写明「这个实例还没有配置企业账号登录」（配了临时的账号密码会多一个「用账号密码登录」按钮）。
- **一个实例一个工作区**（上面同名一节）：管理员只能按 sub / 登录标识 / 邮箱点名，还不能按身份源里的组；从名单里拿掉的人在下一次登录时才降级；修改 API 令牌的授权模式、改默认海报样式仍然只有工作区的创建者能做；被移出的人凭新邀请回来只支持企业账号登录；没有「在身份源里停用 ⇒ 活页里自动移出」（SCIM）：停用的人不能再登录，但他已有的登录会话和 API 令牌在你把他从成员页移出之前仍然有效。
- **界面**：自托管不出活页托管版才有的东西 —— 页脚的出品方与备案号、客服 / 用户群 / 顾问二维码、定价与企业版入口、「推到微信」「关注更新」这类要活页服务号的入口；页脚写「自托管实例」。入口域的 `/` 直接去控制台，`/pricing`、`/partners`、`/skills`、`/daily` 跳回控制台。`/terms`、`/privacy`、`/aup`、`/complaint` 四个地址不出活页托管版的条款正文：你写了 `SELF_TERMS_URL` / `SELF_PRIVACY_URL` / `SELF_AUP_URL` / `SELF_COMPLAINT_URL` 就跳到你自己的页面，没写就是一段说明（「这是自托管实例，运营方还没提供这份文件，请联系管理员」）；页脚和登录页仍然不放这四条链接，举报页、停止访问提示、注销账号页等处的链接会落到上面两种之一。还没处理的：举报流程里的几句话（「24 小时内完成初审」之类的处理时限、12377）仍是托管版的写法；`/start`、`/examples`、`/help/*`、`/for-agents.md` 这些接入说明页的内容仍是按托管版写的，里面有指向 getlivepage.com 的链接。
- **不往活页托管版发请求**：缺省配置下实例不调用活页托管版的任何地址（复核推送、顾问二维码代取都关着），也不把活页自家别的产品的域名当成可以嵌入本实例预览的「第一方来源」（要允许自己的站点嵌入：`SPACE_FIRST_PARTY_EMBED_ORIGINS=https://你的站点`）。
- **用量上限**：托管版按套餐定的存储总量上限（2 GiB / 20 GiB）在自托管上缺省只记录、不拦，磁盘由你自己盯；每页 / 每天的链接数上限（防批量建链接）和一次发布的大小上限（合计 200 MB、单个文件 50 MB）照拦。`QUOTA_MODE=enforce` 让存储总量也照托管版的数字拦，`QUOTA_MODE=shadow` 让链接数上限也只记录（`docs/sizing.md`）。套餐的页数限制缺省是关的（`SPACE_PLAN_LIMITS`）。
- **不审核**：`MODERATION_BACKEND=none` 下任何内容发布即生效，没有任何自动拦截。读者的举报进库，由你用运营口处理（上面「处理举报」）；没有界面，也不会主动通知你有新举报。
- **要转换 worker 的格式都不可用**（转换 worker 是另一个镜像，这一套没带）：PPTX、Word（DOCX）不能作页面入口，压缩包（zip 等）不能放进页面 —— 上传时会被拒绝并说明原因。PDF 走浏览器端渲染，可以用；PPTX / DOCX 可以先导出成 PDF。
- **微信相关的一切**（扫码登录、推送到微信、小程序、微信里的分享卡片）不可用。
- **搬过来的工作区**（上面「从托管的活页搬过来」）：成员不建账号、读者是假名、口令重新生成、分享链接与阅读统计不带；一个页面 id 在一个实例上只能落在一个工作区。
- **单副本**：本机盘存储不支持多台机器共用（要多副本请换成 S3 兼容桶或阿里云 OSS 桶）。
- **镜像要在本机构建**，还没有发布到镜像仓库的成品镜像；构建时装系统字体走的是境内 apk 镜像，境外机器这一步会慢一些。基础镜像钉的是版本号，不是摘要（digest）：要防「同一个版本号被重新推送」，在 `compose.yml` 里把它们换成 `名字@sha256:…`。

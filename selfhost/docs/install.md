# 安装

`lp` 是一个不装依赖的 Node.js 20+ 脚本。它先列计划，再执行，最后自检。每条命令都能加 `--json` 给脚本或 Agent 读。

## 先准备好应用镜像

部署要用到应用镜像。两种来源：

- **镜像仓库里的成品镜像**：给 `lp` 加 `--image <镜像地址>`，建议带摘要（`…@sha256:…`）。
- **从源码构建**：只有拿到服务端源码（`Dockerfile` 和 `src/`）才行。这时不加 `--image`，`lp` 会自己构建，约需 4 GB 可用内存、5 到 15 分钟。

**目前还没有公开发布的成品镜像。** 如果你的仓库里没有 `Dockerfile`，请先取得镜像地址再继续。M 只能用镜像仓库里的镜像。

## S：在一台机器上装

### 1. 本机试用

```bash
node selfhost/lp.mjs deploy plan  --image <镜像地址>
node selfhost/lp.mjs deploy apply --image <镜像地址> --yes
```

`plan` 只检查不改动：Docker 和 compose 的版本、端口、磁盘（自己构建时还有内存），并列出要建的容器和卷。`apply` 会：

1. 生成 `selfhost/.env`（随机口令，权限 0600）。已有的 `.env` 不覆盖。
2. 没有 `space.env` 就建一份，打开归档的导入和导出（不想打开加 `--no-archive`）。
3. 拉镜像、启动、等健康检查通过。首次启动要跑全部数据库迁移。
4. 建第一个账号和工作区，把 API 令牌写进 `selfhost/.lp/owner-token`（0600，不打印）。
5. 清空 `BOOTSTRAP_TOKEN`，关掉建账号的接口。
6. 跑一遍 `lp doctor`。

完成后入口是 `http://localhost:8092`。重复运行 `apply` 是安全的，已有的口令和数据都保留。

常用参数：`--port <端口>`、`--owner-name <昵称>`、`--workspace <工作区名>`、`--project <compose 项目名>`。

### 2. 正式域名

1. 准备两个名字：入口域（如 `livepage.example.com`）和内容域的泛域名（如 `*.pages.example.com`），都解析到这台机器或你的代理。
2. 准备证书：入口域一张，内容域一张泛域名证书。`lp` 不申请证书。
3. 部署时带上地址：

   ```bash
   node selfhost/lp.mjs deploy apply --image <镜像地址> \
     --site-url https://livepage.example.com --content-base pages.example.com --yes
   ```

   入口不是 localhost 就必须是 `https://`，否则 `lp` 拒绝执行。
   已经试用过、有 `.env` 了：`lp` 不改它，请自己改 `.env` 里的 `SITE_URL`、`CONTENT_BASE`、`CONTENT_LINKS=1`，再在 `selfhost/` 里 `docker compose up -d`。
4. 配反向代理，从 [`proxy/Caddyfile`](../proxy/Caddyfile) 或 [`proxy/nginx.conf`](../proxy/nginx.conf) 改。必须做到：原样透传 `Host`；把真实客户端地址写进 `X-Forwarded-For`；拒绝外面访问 `/internal/`；请求体上限放到 2 GiB 并边收边转。
5. 告诉应用哪台是代理。有请求经过之后运行 `docker compose logs space | grep '\[proxy\]'`，把日志里说的那个地址写进 `.env` 的 `TRUSTED_PROXY_CIDRS`，再 `docker compose up -d`。不做这一步，所有访客会被当成同一个地址，限频会连坐。
6. 从**另一台机器**自检，这样才会检查内部接口和数据库端口在外面打不开：

   ```bash
   node selfhost/lp.mjs doctor --base https://livepage.example.com --token-file <令牌文件> --strict
   ```

### 3. 接企业账号

见 [identity.md](identity.md)。没接之前，控制台只能用临时的账号密码登录，Agent 用 API 令牌。

### 手工安装

不想用 `lp`，照[自托管 README](../README.md) 一步步做。README 里带 `--build` 的命令需要服务端源码；用成品镜像时改成：

```bash
selfhost/init.sh
docker pull <镜像地址>
docker tag <镜像地址> livepage-space:selfhost
docker compose -f selfhost/compose.yml up -d --no-build
```

## M：阿里云

> 这个模块**没有在真实的阿里云账号上执行过**。先在测试账号或测试地域跑，逐项过[模块 README](../terraform/aliyun/README.md) 末尾的清单，再放真实数据。

1. 写变量文件，放在仓库外面：

   ```bash
   cp selfhost/terraform/aliyun/m/terraform.tfvars.example ~/livepage.tfvars
   ```

   必填：`region`、`zone_ids`（两个可用区）、`image`。正式使用再填 `entry_domain`、`content_base`、`certificate_ids`。OIDC 等应用配置写进 `extra_env`。
2. 凭据用环境变量 `ALIBABA_CLOUD_ACCESS_KEY_ID`、`ALIBABA_CLOUD_ACCESS_KEY_SECRET` 给，用 RAM 用户的，不要用主账号的。
3. 出计划，看资源数和费用估算：

   ```bash
   node selfhost/lp.mjs deploy plan --target aliyun --var-file ~/livepage.tfvars
   ```
4. 执行刚才存下的那份计划：

   ```bash
   node selfhost/lp.mjs deploy apply --target aliyun --yes
   ```

   计划里有会删数据的改动时 `lp` 会停下；确认过才加 `--allow-data-loss`。
5. 按 `terraform output dns_records` 加两条 CNAME。
6. **`apply` 成功不等于应用起来了。** 用 ECS 控制台的会话管理登上实例，看 `/var/lib/livepage/provision.status`，应为 `ok`。
7. 在实例上建第一个账号，返回里的令牌只显示一次：

   ```bash
   sudo livepage-bootstrap "<昵称>" "<工作区名>"
   ```

   存好令牌后，把变量 `bootstrap_enabled` 改成 `false` 再 plan、apply 一次。这会重建实例，有几分钟不可用。
8. 从你的电脑跑 `lp doctor --base <入口地址> --token-file <令牌文件> --strict`。

Terraform state 里有明文口令。示例用的是本地 state，正式使用请换成加密、带锁、限制了读取权限的远端 backend。

## 装完之后

- [ ] `lp doctor --strict` 退出码是 0。
- [ ] 接好 OIDC，管理员用企业账号登录过，见 [identity.md](identity.md)。
- [ ] 第一次备份做好，并拷到别的机器上，见 [backup-upgrade.md](backup-upgrade.md)。
- [ ] 过一遍 [security.md](security.md)。

## 卸载

S：在 `selfhost/` 里 `docker compose down` 只停服务，数据还在。`docker compose down -v` 会**永久删除**数据库和全部文件。

M：销毁保护缺省打开，要先设 `deletion_protection = false` 并 apply，再销毁。步骤见模块 README 的「销毁」。

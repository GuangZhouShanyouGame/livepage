# 安全核对清单

上线前逐项确认。标了「doctor」的，从另一台机器运行 `lp doctor --base <入口地址> --token-file <令牌文件> --strict` 会替你检查。

## 网络

- [ ] 入口是 HTTPS，证书有效，HTTP 跳转到 HTTPS。（doctor）
- [ ] 配了内容域，并且它与入口域不是同一个站点。
- [ ] 从外面访问 `/internal/` 是 404。应用自己会拒绝，代理上也要拦：两份示例和 M 的 ALB 都已经写好。（doctor）
- [ ] 3306 和 6379 从外面连不上。`compose.yml` 不发布这两个端口，不要自己加。（doctor）
- [ ] `LIVEPAGE_BIND` 保持 `127.0.0.1`。改成 `0.0.0.0` 会让局域网里的机器绕过代理和 TLS。
- [ ] `TRUSTED_PROXY_CIDRS` 只写你的代理。写宽了，访客就能伪造来源地址。
- [ ] 想限制服务端能访问的外部地址，在出口防火墙上做。

## 口令与文件

- [ ] `.env`、`space.env`、`.lp/owner-token`、`.lp/backups/` 只有部署的那个用户能读。`lp` 和 `init.sh` 建的都是 0600；自己复制的要手工 `chmod 600`。
- [ ] 这些文件没有提交到任何代码仓库。
- [ ] 第一个账号建好后，`BOOTSTRAP_TOKEN` 已经清空。`lp` 会自动做；手工部署和 M 要自己做（M 是 `bootstrap_enabled = false`）。
- [ ] 不处理举报就把 `OPS_INTERNAL_TOKEN` 也清空。
- [ ] `owner-token` 是管理员权限的 API 令牌。存进密码管理器，不再需要就在 `/app/tokens` 作废。
- [ ] M：Terraform state 换成了加密、限制读取的远端 backend。state 和 ECS 自定义数据里都有明文口令，`ecs:DescribeUserData` 权限也要收紧。

## 身份

- [ ] 用 `SELF_ADMIN_SUBJECTS` 或 `SELF_ADMIN_EMAILS` 点名了管理员，人数尽量少。
- [ ] 限制了哪些人能登录。身份源里有外部账号时尤其要做。
- [ ] 删掉了临时账号密码（`REVIEW_LOGIN_*`）。
- [ ] `SELF_GUEST_PUBLISH` 没有打开。
- [ ] 离职流程里写了两步：身份源停用，**并且**在成员页移出。见 [identity.md](identity.md)。
- [ ] 已经告诉成员：管理员能看到「仅自己」的页面，也能导出全部内容。

## 内容

- [ ] **自托管缺省不审核任何内容**，发布就生效。内容是否合法合规由你负责，页面公开时尤其要注意。
- [ ] 要自动审核，就接一家云厂商（`MODERATION_BACKEND`）。这会把内容发给厂商，并且要求入口在公网上能打开。
- [ ] 有人定期看举报。应用不会主动通知，见 [maintenance.md](maintenance.md)。
- [ ] 准备了自己的用户条款和隐私说明，并把地址写进 `SELF_TERMS_URL`、`SELF_PRIVACY_URL`、`SELF_AUP_URL`、`SELF_COMPLAINT_URL`（见 [configuration.md](configuration.md)）。写了之后 `/terms`、`/privacy`、`/aup`、`/complaint` 会跳到你的页面；没写时这四页只有一段说明，告诉读者这是自托管实例、请联系管理员。活页托管版的条款不会出现在你的实例上。

## 主机与数据

- [ ] 磁盘加密。MySQL 数据、文件卷和备份在磁盘上都是明文。M 的 ECS 系统盘和 OSS 缺省加密，**RDS 缺省不加密**，要在创建时给 `db_encryption_key_id` 和 `db_encryption_role_arn`。
- [ ] 能用 `docker` 命令的人等于能读到全部数据和口令，只给需要的人。
- [ ] 备份有一份在别的机器上，并且加密。
- [ ] 镜像用摘要引用，不用会变的标签。

## 已知的弱点

- 应用到 MySQL、Redis 的连接不加密。S 里只在本机的 Docker 网络内；M 里在 VPC 内。目前没有开关。
- 没有 SCIM，停用账号不会自动同步。
- 口令没有接密钥管理服务。
- 审计记录写在数据库里，没有导出功能。

发现安全问题，请按仓库 `SECURITY.md` 里的方式私下报告，不要发公开 issue。

# 身份与权限

## 接 OIDC

支持标准 OIDC 授权码流程（Keycloak、Microsoft Entra ID、Okta、Authing 等）。一个实例接一个身份源。

1. 在身份源里注册一个机密客户端（Web 应用），回调地址逐字填 `<SITE_URL>/app/login/oidc/callback`。
2. 写配置。S 写在 **`.env`**（不是 `space.env`），M 写在 `extra_env`：

   ```bash
   OIDC_ISSUER=https://sso.example.com/realms/company
   OIDC_CLIENT_ID=livepage
   OIDC_CLIENT_SECRET=<客户端密钥>
   ```

   `OIDC_ISSUER` 要与发现文档里的 `issuer` 逐字相同，包括结尾有没有斜杠。
3. 在 `space.env`（M 是 `extra_env`）里点名管理员，见下一节。
4. S 运行 `docker compose up -d`；M 重新 plan、apply。登录页出现「企业账号登录」就是生效了。

应用的服务端要能访问身份源。限制哪些人能登录，用 `OIDC_ALLOWED_GROUPS` 或 `OIDC_ALLOWED_EMAIL_DOMAINS`，也可以只在身份源里把应用分配给指定的人。各家身份源的注意事项和报错对照见 [`docs/oidc-login.md`](../../docs/oidc-login.md)。

**不要随意更换 issuer 或应用注册。** 账号按 issuer 和 `sub` 对应，换了之后所有人都会变成新用户。只换客户端密钥没有影响。

企业微信、钉钉、飞书的原生登录接口不是标准 OIDC，要在中间放一个 OIDC 身份代理。

## 谁是管理员

管理员就是这个工作区的负责人。三种点名方式，可以混用：

| 变量 | 填什么 | 什么时候用 |
|---|---|---|
| `SELF_ADMIN_SUBJECTS` | 身份源里的 `sub`，逗号分隔 | 首选，不会被回收或改名 |
| `SELF_ADMIN_LOGIN_IDS` | 64 位十六进制的登录标识 | 拿不到 `sub` 时（如 Entra ID）。让本人先登录一次，被拒的页面和日志里 `登录标识=` 后面就是 |
| `SELF_ADMIN_EMAILS` | 邮箱，逗号分隔 | 最方便。只认身份源声明 `email_verified` 的邮箱，只收 ASCII 地址 |

- **三项都空**：不会有人被自动设成负责人。第一位负责人是用引导口令（`lp` 或 `livepage-bootstrap`）建的那个账号，之后由他在「成员」页管理。
- **只要有一项非空，名单就说了算**：每次企业账号登录都对一次，名单里的升为负责人，不在名单里的负责人降为普通成员。从名单里拿掉一个人，要等他**下一次登录**才降级。
- 其他人进来的角色由 `SELF_DEFAULT_ROLE` 决定：`editor`（缺省）或 `viewer`。

## 管理员能看到什么

**请在开放使用之前告诉成员：**

- 所有负责人都能看到**每位成员设为「仅自己」的页面**。
- 所有负责人都能导出整个工作区，包括这些页面、读者提交的数据和留言。

所以「仅自己」只对普通成员有效，对管理员无效。能登录服务器、读数据库的人同样看得到一切。

## 有人离职：两步都要做

他如果在 `SELF_ADMIN_*` 名单里，**先把他从名单里拿掉并让配置生效**。名单里的人就算被移出，下次登录也会重新成为负责人。

1. **在身份源里停用他，或取消他对这个应用的授权。** 这样他不能再登录。
2. **负责人在 `<SITE_URL>/app/members` 把他移出。** 这一步立刻让他已有的登录会话和 API 令牌失效，他的「仅自己」页面交给工作区的所有者。工作区的创建者本人不能被移出。

**只做第 1 步不够。** 应用不会从身份源收到停用通知（没有 SCIM）。登录会话有 7 天有效期，并且使用中会自动续期；API 令牌不经过身份源。停用之后，这两样在他被移出之前都还能用。

**只做第 2 步**，他被移出后再登录也进不来，要有新的邀请才行。但身份源仍是你控制他能不能登录的地方，所以两步都要做。

怀疑令牌泄露或需要让所有人下线：换掉 `SESSION_SECRET` 会让所有登录会话和已发出的文件签名地址失效，但 **API 令牌不受影响**，要在 `<SITE_URL>/app/tokens` 逐个作废。

## 免登录发布

`SELF_GUEST_PUBLISH` 缺省关闭。写成 `on` 会打开 `/quick`、`/api/quick`、`/mcp/quick`，**任何打得开这个地址的人都能发布页面，不经过身份源**。只在完全受控的内网里考虑。

## 没有身份源时的临时登录

`space.env` 里可以配账号密码（`REVIEW_LOGIN_USER`、`REVIEW_LOGIN_PASSWORD_HASH`），入口是 `<SITE_URL>/app/login/review`。这样登录的人按 `SELF_DEFAULT_ROLE` 进工作区，当不了管理员。生成哈希的命令在 `space.env.example` 里。接好 OIDC 后请删掉这几行。

Google 登录和邮箱验证码登录在自托管里不能用来建账号。

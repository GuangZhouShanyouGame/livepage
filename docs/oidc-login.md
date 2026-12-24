# 用企业账号登录（OIDC 单点登录）

面向：在自己的云或机房里部署活页 LivePage 的 IT / 运维。

活页可以接一个讲标准 OpenID Connect（OIDC）的身份源，让成员用企业账号登录控制台：Keycloak、Microsoft Entra ID、Okta、Authing，以及任何提供标准 OIDC 发现文档的身份源都可以。这个功能出厂关闭，配齐三项必填配置后才出现；不配时登录页和别的登录方式与原来完全一样。

## 一、三步接好

1. **在身份源里注册一个应用**。类型选「Web 应用 / 机密客户端」（有 client secret 的那种），授权方式选「授权码（Authorization Code）」，把下面的回调地址登记进去。
2. **把身份源给的三样东西写进活页的环境变量**：issuer、client id、client secret。
3. **重启活页**。登录页出现「企业账号登录」按钮即生效。

最小配置的样子（值换成你自己的）：

```
OIDC_ISSUER=https://sso.example.com/realms/company
OIDC_CLIENT_ID=livepage
OIDC_CLIENT_SECRET=<身份源生成的密钥>
```

### 要登记的回调地址（Redirect URI）

```
<SITE_URL>/app/login/oidc/callback
```

`SITE_URL` 是你给活页配置的站点地址，例如 `https://pages.example.com`，那么回调地址就是 `https://pages.example.com/app/login/oidc/callback`。

- 活页只用配置里的 `SITE_URL` 拼这个地址，不读请求头里的 Host。反向代理后面的部署请确认 `SITE_URL` 就是用户浏览器里看到的地址。
- 必须逐字登记，包括协议和路径；多数身份源不接受通配。

## 二、环境变量

| 变量 | 必填 | 缺省 | 说明 |
|---|---|---|---|
| `OIDC_ISSUER` | 是 | — | 身份源的 issuer。**照抄发现文档里 `issuer` 字段的原值**，有没有结尾斜杠都要一致。必须是 `https://`；只有主机是 `localhost` / `127.0.0.1` 时允许 `http://`（本机试用）。 |
| `OIDC_CLIENT_ID` | 是 | — | 在身份源注册应用后得到的 client id。 |
| `OIDC_CLIENT_SECRET` | 是 | — | 对应的 client secret。按密钥管理，不要写进镜像或代码仓库。 |
| `OIDC_SCOPES` | 否 | `openid profile email` | 向身份源申请的 scope，空格分隔。没写 `openid` 会自动补上。 |
| `OIDC_LABEL` | 否 | 「企业账号登录」/ “Sign in with SSO” | 登录按钮上的文字。不填时随界面语言显示内置文案（简体、繁体、英文）；填了就原样显示这一句，不再翻译。最长 40 个字符。 |
| `OIDC_ALLOWED_EMAIL_DOMAINS` | 否 | 不限 | 邮箱域名，用逗号或空格（换行也可以）分隔，例如 `example.com,example.cn`。配了以后，只有邮箱域名在表里、**且身份源声明 `email_verified` 为 true** 的人能登录。 |
| `OIDC_ALLOWED_GROUPS` | 否 | 不限 | 组名。配了以后，组 claim 里至少命中一个才能登录。比较时区分大小写。两种写法：逗号分隔（`staff,admins`）；或 JSON 字符串数组（`["staff","admins"]`）。**组名本身带逗号时必须用 JSON 数组**，见第四节。 |
| `OIDC_GROUPS_CLAIM` | 否 | `groups` | 组信息所在的 claim 名。支持用点号取嵌套字段，例如 `realm_access.roles`。 |

三项必填缺任何一项，或 `OIDC_ISSUER` 形状不合法，或 `OIDC_ALLOWED_GROUPS` 以 `[` 开头却不是合法的 JSON 数组：功能不启用，登录页没有按钮，`/app/login/oidc` 返回 404。后两种情况启动日志里有一行说明。

如何确认 issuer 填对了：在能访问身份源的机器上打开 `<issuer>/.well-known/openid-configuration`（issuer 结尾有斜杠时先去掉斜杠再接这段路径），应当返回一份 JSON，其中 `issuer` 字段与你填的值逐字相同。

## 三、登录后是谁：账号怎么对应

- **一个企业账号对应一个活页账号，按 `issuer` + `sub` 认人。** `sub` 是身份源给每个人的稳定标识。邮箱、姓名以后改了，仍然是同一个活页账号。
- **不按邮箱合并账号。** 即使身份源声明邮箱已验证，活页也不会把企业账号并到一个邮箱相同的已有账号上（比如之前用别的方式注册的账号）。同一个人换一种方式登录，得到的是另一个账号。
- **第一次登录**会先看到一屏「确认注册」，本人点确认后才创建账号。
- **自托管（`SPACE_REGION=self`）：一个实例一个工作区。** 新账号直接进这个实例唯一的工作区，不另建个人工作区。管理员名单（`SELF_ADMIN_SUBJECTS` 原样的 sub / `SELF_ADMIN_LOGIN_IDS` 登录标识 / `SELF_ADMIN_EMAILS` 已验证的邮箱，三项各读各的）里的人是负责人，其他人是 `SELF_DEFAULT_ROLE`（缺省协作者）。名单不写时谁也不会被自动设成负责人，第一位负责人来自引导口令。没有「先到先得」：工作区还没建、来的人又不在名单里时不建账号。被负责人移出工作区的人再登录不会自己回来；负责人在移出之后新发一条邀请链接，他带着它登录（`next=/i/<邀请码>`）才按邀请的角色回来。目前不能按身份源里的组决定角色。完整说明在 [`selfhost/README.md`](../selfhost/README.md)「一个实例一个工作区」。
- 托管区（没写 `SPACE_REGION`，或 `cn` / `us`）接了 OIDC 时：每个新账号得到一个自己的个人工作区，他是所有者；要多人协作由所有者在控制台邀请成员。
- 显示名取 `name`，没有就取 `preferred_username`；都没有时给一个随机名，可以登录后自己改。
- 邮箱只在身份源声明 `email_verified` 为 true 时记录。自托管的管理员名单按邮箱点名时比的也是这一个，而且按**每次登录时**身份源给的值比，不用库里存的。
- 换了 issuer（例如身份源搬了地址）等于换了一套身份：同一个人会被当成新用户。搬迁前请先规划。
- 有些身份源的 `sub` 是**按应用**给的：同一个人在两个不同的应用（client id）下拿到两个不同的 `sub`。在这样的身份源上，删掉应用重新注册一个（client id 变了）与换 issuer 的后果相同，所有人都会被当成新用户。Microsoft Entra ID 就是这样，见第八节。

## 四、限制谁能登录

不配准入名单时，凡是能在你的身份源里通过这个应用登录的人都能进活页。通常应当先在身份源一侧限制「谁能用这个应用」，再按需要加下面两道：

- **邮箱域名**（`OIDC_ALLOWED_EMAIL_DOMAINS`）：只认身份源明确声明已验证的邮箱。如果你的身份源不签发 `email_verified: true`，配了这一项以后所有人都会被拒绝，这是有意的：没验证过的邮箱不能当准入判据。这种情况请改用组，或只在身份源一侧限制。
- **组**（`OIDC_ALLOWED_GROUPS`）：身份源需要把组信息放进 ID token 或 userinfo。活页先看 ID token，没有再问 userinfo 端点。

组名单的两种写法：

```
# 逗号分隔：每一项去掉首尾空格
OIDC_ALLOWED_GROUPS=staff,admins

# JSON 字符串数组：值以 [ 开头时按 JSON 解析，每一项逐字保留
OIDC_ALLOWED_GROUPS=["CN=LivePage Users,OU=Groups,DC=example,DC=com","admins"]
```

- 身份源把组签发成 LDAP 的 DN（`CN=…,OU=…,DC=…`）时，组名本身带逗号，**只能用 JSON 数组写法**。用逗号写法会把一个 DN 拆成几段，结果是谁也命中不了、所有人被拒绝；活页在启动日志里会提示这种情况（名单里出现 `CN=` / `OU=` / `DC=` 这样的片段）。
- JSON 数组必须是非空的、每一项都是非空字符串。写坏了（少了括号、引号，或数组是空的）时，活页不会把它当成「不限」，而是整个企业账号登录不启用，并在启动日志里说明。
- 在 `.env` 文件、容器编排的配置里写 JSON 时注意各自的引号规则，确认进程实际拿到的值仍然是以 `[` 开头、双引号完整的那一串。

名单在**每次登录**时判定。需要知道的限制：

- 把某人从名单或身份源里移除，**不会结束他在活页里已经登录的会话**（会话在使用期间会自动续期），也不会收回他已经授权给 Agent 的连接和已创建的 API 令牌。需要立即停用时，要在活页一侧处理这个账号。
- 身份源一侧的账号停用、离职同步（SCIM、Back-Channel Logout）目前不支持。

## 五、登录页长什么样

- 接了微信登录的实例：扫码照旧，下面多一颗「企业账号登录」按钮。
- 没接微信登录的实例：登录页以「企业账号登录」为主按钮，不再显示微信二维码区域。另外配了 Google 登录或邮箱验证码登录的，会列在它下面。
- 从 Agent 授权流程（OAuth）跳到登录页时同样可用，登录完成后回到授权确认页。

## 六、退出登录

在活页里退出只结束活页自己的会话，**不会**同时退出身份源。身份源那边的登录状态还在时，再点一次「企业账号登录」会直接进来。需要彻底退出请到身份源的门户里退出。由活页发起的身份源退出（RP-Initiated Logout）目前不支持。

## 七、活页做了哪些校验

- 授权码流程 + PKCE（S256）；`state` 和 `nonce` 每次登录随机生成，`state` 同时绑定在发起登录的那个浏览器上，10 分钟内有效、只能用一次。
- ID token：签名用身份源 JWKS 里的公钥验证，只接受 **RS256** 和 **ES256**；`none`、HS256 等一律拒绝。校验 `iss`（与配置逐字相等）、`aud`（包含本应用的 client id；有多个受众时必须带 `azp` 且等于 client id）、`exp` / `iat`（允许 60 秒时钟偏差）、`nonce`、`sub`（非空、不含控制字符、不超过 255 个字符）。
- 签名钥的要求：RSA 至少 2048 位、公开指数不小于 65537；EC 只收 P-256。不符合的钥会被忽略，用它签的令牌验不过。
- 身份源轮换签名钥时自动重新拉取 JWKS，不需要重启。
- 发现文档缓存 1 小时。到期后发现文档一时取不到，活页继续用上一份，60 秒后再重试（这段时间里的登录不用等它）。改了身份源的端点而活页还在用旧的，重启活页即可立刻生效。
- 服务端只访问两类地址：`<issuer>/.well-known/openid-configuration`，以及这份文档里登记的 token、JWKS、userinfo 端点。全部要求 https（issuer 是本机回环地址时除外），不跟随跳转，10 秒超时，响应体上限 256 KB。
- 换取 token 时的客户端认证：身份源支持 `client_secret_basic` 就用它，否则用 `client_secret_post`。其它方式（如 `private_key_jwt`）目前不支持。
- 登录后的回跳地址只接受活页站内的已知页面，不能被改成站外地址。

**网络要求**：活页的服务端要能主动访问身份源的上述端点。浏览器能打开身份源、服务端却访问不到（防火墙、内网 DNS、容器里的 `localhost` 指向容器自己）是最常见的接入问题。

## 八、各身份源的备注

下面只写标准 OIDC 行为层面的要点，具体界面以你所用版本的官方文档为准。

### Keycloak

- issuer 形如 `https://<主机>/realms/<realm 名>`（较老的版本路径里多一段 `/auth`）。以发现文档里的 `issuer` 为准。
- 客户端类型选 OpenID Connect，打开 Client authentication（机密客户端），启用 Standard flow，在 Valid redirect URIs 里登记回调地址。
- 要用组做准入：给这个客户端加一个 Group Membership 映射器，把组写进名为 `groups` 的 claim。打开「完整路径」时组名带前导斜杠（如 `/staff`），`OIDC_ALLOWED_GROUPS` 要写成同样的形式。
- 用角色做准入也可以：`OIDC_GROUPS_CLAIM=realm_access.roles`。前提是角色映射器配置成把角色写进 ID token 或 userinfo（默认配置不一定写入，请在客户端的映射器里确认）。
- 用邮箱域名做准入时，注意 Keycloak 里用户的「邮箱已验证」标记；从外部目录同步来的用户这个标记可能是关的。

### Microsoft Entra ID

- 用**单租户**的 v2.0 端点：`OIDC_ISSUER=https://login.microsoftonline.com/<租户 ID>/v2.0`。多租户端点（`common`、`organizations`）的 issuer 是按租户变化的模板，与活页「issuer 逐字相等」的校验不兼容，不支持。
- 在「应用注册」里新建应用，平台选 Web，登记回调地址，再创建一个客户端密码。
- **不要随意更换应用注册。** Entra 的 `sub` 是按应用注册成对生成的（pairwise）：同一个人在不同 client id 下的 `sub` 不同。删掉应用注册再建一个、或者换用另一个应用注册（client id 变了），所有人下次登录都会被当成新用户，原来的活页账号和工作区对不上，后果与更换 issuer 相同。只轮换客户端密码不影响 `sub`，可以放心做。
- 限制谁能登录，优先在 Entra 一侧做：企业应用里打开「需要分配」，只把应用分配给指定的人或组。
- 要在活页一侧按组限制：在令牌配置里添加组声明。组默认以对象 ID（GUID）出现，`OIDC_ALLOWED_GROUPS` 要填对象 ID。一个人所属的组很多时，Entra 可能不在令牌里直接列出组，这时活页读不到组、会拒绝登录；建议改成只发「分配给该应用的组」，或者改用应用角色并设 `OIDC_GROUPS_CLAIM=roles`。
- 不建议在 Entra 上使用 `OIDC_ALLOWED_EMAIL_DOMAINS`：它要求令牌里有 `email_verified: true`，没有这个声明时会拒绝所有人。单租户应用本身已经只允许本组织的账号。

### 企业微信、钉钉、飞书

这三家原生的登录接口是各自的 OAuth 2.0 变体，**不是标准 OIDC**：没有活页需要的发现文档和按标准签发的 ID token，所以不能把它们的原生接口地址直接填进 `OIDC_ISSUER`。

可行的做法是在中间放一个讲标准 OIDC 的身份代理（例如 Keycloak、Authing 这类产品），由它对接企业微信 / 钉钉 / 飞书，活页只对接这个代理。这时 `sub` 和组信息都由代理决定，准入名单也按代理签发的 claim 来配。

如果你使用的产品版本提供了符合标准的 OIDC 端点（有 `/.well-known/openid-configuration`，其中 `issuer` 与地址一致），也可以直接接；请以第二节末尾的方法自行确认，本文不对各家的具体能力作保证。

## 九、排错

登录失败时用户会回到登录页并看到一句说明；具体原因在活页的服务日志里，形如 `oidc login rejected: <原因> (<细节>)`。

| 用户看到 | 日志里的原因 | 常见情况 |
|---|---|---|
| 暂时连不上身份提供方 | `provider_unavailable` | 服务端访问不到发现文档；`issuer` 与发现文档里的不逐字相等（多了或少了结尾斜杠最常见）；发现文档里的端点不是 https；身份源只支持活页不支持的客户端认证方式 |
| 登录会话已过期或不匹配 | `bad_state` | 在登录页停留超过 10 分钟；浏览器禁用了 cookie；回调地址的域名和 `SITE_URL` 不是同一个（cookie 带不回来） |
| 身份提供方没有返回有效的授权 | `token_exchange` | client secret 不对；回调地址和身份源里登记的不一致；细节里是身份源返回的错误码 |
| 身份令牌校验不通过 | `bad_id_token` | 细节是 `alg`（身份源用了 RS256 / ES256 以外的签名算法）、`aud`、`iss`、`exp` / `iat`（两边服务器时间相差超过 1 分钟）、`kid` / `signature`（签名钥不在 JWKS 里，或不符合第七节对钥的要求）等 |
| 这个账号不在允许登录的范围内 | `not_allowed` | 细节是 `email_domain`、`email_unverified`、`no_email` 或 `groups`，对照第四节。所有人都是 `groups`：检查组名是不是带逗号却用了逗号写法 |
| 登录页没有「企业账号登录」按钮 | （启动日志） | 三项必填没配齐；`OIDC_ISSUER` 形状不合法；`OIDC_ALLOWED_GROUPS` 的 JSON 写坏了 |
| 身份提供方返回了错误 | `provider_error` | 细节是身份源在回调里给的错误码，例如申请了它不认识的 scope |

日志里不会出现 client secret、授权码、令牌或用户邮箱。细节部分可能来自身份源或回调地址，写进日志前会截短，其中可打印 ASCII 以外的字符一律显示为 `?`。

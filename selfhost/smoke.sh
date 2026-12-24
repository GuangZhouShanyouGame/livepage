#!/usr/bin/env bash
# 自托管冒烟：把 compose.yml 这套东西真的起起来，走一遍「建账号 → 上传 → 发布 → 读页面 → 页面交一行数据 → 重启后还在」，
# 顺带验内部口的三道门、运营口、每日清理入口。
#
#   selfhost/smoke.sh                # 起（含构建）→ 测 → 拆。缺省形态：http://localhost:8092、不开内容域
#   LIVEPAGE_PORT=18092 selfhost/smoke.sh        # 8092 被占着（比如正式的那一套在跑）时换个端口
#   SITE_URL=http://lp.localtest.me:8092 CONTENT_BASE=c.localtest.me:8092 CONTENT_LINKS=1 selfhost/smoke.sh
#                                               # 内容域形态（托管区的形态）：页面在 <工作区短名>.<CONTENT_BASE> 上，按 Host 分流
#   SMOKE_DOWN=0 selfhost/smoke.sh   # 测完不拆（留着手工看；结尾会打印怎么拆）
#
# 它用**自己的一套**：单独的 compose 项目（livepage-smoke，自己的容器和卷）、init.sh 临时生成的一份口令（不读也不写本目录的 .env）。
# 跑完执行 `down -v` 删的是 livepage-smoke 的卷，碰不到正式那一套（项目名 livepage）的数据。
# 要的东西：docker（带 compose v2.24+）、curl、node ≥ 20（上传助手 cli/space-cli.mjs 是零依赖的 Node 脚本）。
# *.localtest.me 解析到 127.0.0.1（要能查公网 DNS）。
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI="$HERE/../cli/space-cli.mjs"
PORT="${LIVEPAGE_PORT:-8092}"
BASE="${SITE_URL:-http://localhost:${PORT}}"
# 内部口（/internal/*）只认「本机直连 + Host 是回环地址」—— 一律打这个地址，不打入口域名。
INT="http://127.0.0.1:${PORT}"
CONTENT="${CONTENT_BASE-}"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/lp-smoke.XXXXXX")"
ENVF="$WORK/smoke.env"
PASS=0
# 口令只用下面临时生成的那一份：调用方环境里同名的变量不带进来（compose 里环境变量优先于 --env-file）。
unset SESSION_SECRET BOOTSTRAP_TOKEN OPS_INTERNAL_TOKEN MYSQL_PASSWORD MYSQL_ROOT_PASSWORD
export SITE_URL="$BASE" LIVEPAGE_PORT="$PORT"
COMPOSE=(docker compose -p livepage-smoke --env-file "$ENVF" -f "$HERE/compose.yml")

step() { printf '\n── %s\n' "$*"; }
ok()   { PASS=$((PASS + 1)); printf '  ✓ %s\n' "$*"; }
die()  { printf '  ✗ %s\n' "$*" >&2; "${COMPOSE[@]}" logs --tail 15 space >&2 || true; exit 1; }
# json <文件> <表达式>：用 node 从 JSON 文件里取一个值（表达式里 j 是解析后的对象）。
json() { node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=eval(process.argv[2]);console.log(typeof v==="string"?v:JSON.stringify(v))' "$1" "$2"; }
# code <期望状态码，可写 200|201> <说明> <curl 参数…>：发一个请求，响应体落到 $WORK/body、响应头落到 $WORK/hdr。
code() {
  local want="$1" what="$2"; shift 2
  local got; got="$(curl -sS -o "$WORK/body" -D "$WORK/hdr" -w '%{http_code}' "$@")" || die "${what}：请求没发出去"
  case "|$want|" in *"|$got|"*) ;; *) head -c 600 "$WORK/body" >&2; echo >&2; die "${what}：HTTP ${got}（要 ${want}）" ;; esac
}
cleanup() {
  if [ "${SMOKE_DOWN:-1}" = 1 ]; then
    [ -f "$ENVF" ] && "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
    rm -rf "$WORK"
  else
    printf '\n没有拆（SMOKE_DOWN=0）。入口 %s；这一套的口令在 %s。拆掉：\n  docker compose -p livepage-smoke --env-file %s -f %s down -v && rm -rf %s\n' "$BASE" "$ENVF" "$ENVF" "$HERE/compose.yml" "$WORK"
  fi
}
trap cleanup EXIT

step "口令：没有 .env 时 compose 当场报错；init.sh 生成一份随机的"
if docker compose -p livepage-smoke --env-file /dev/null -f "$HERE/compose.yml" config >"$WORK/noenv.out" 2>&1; then die "没有任何口令，compose 居然通过了（compose.yml 里不该有缺省口令）"; fi
grep -q 'init.sh' "$WORK/noenv.out" || { head -5 "$WORK/noenv.out" >&2; die "compose 的报错里没有指路到 init.sh"; }
ok "没有口令 ⇒ compose 拒绝：$(grep -o '没有 [A-Z_]*。先运行[^"]*' "$WORK/noenv.out" | head -1)"
"$HERE/init.sh" --out "$ENVF" --site-url "$BASE" >/dev/null || die "init.sh 失败"
[ "$(stat -c '%a' "$ENVF" 2>/dev/null || stat -f '%Lp' "$ENVF")" = 600 ] || die "init.sh 生成的文件权限不是 600"
[ "$(grep -cE '^(SESSION_SECRET|BOOTSTRAP_TOKEN|OPS_INTERNAL_TOKEN|MYSQL_PASSWORD|MYSQL_ROOT_PASSWORD)=[0-9a-f]{64}$' "$ENVF")" = 5 ] || die "init.sh 没有生成齐五个 64 位十六进制的口令"
if "$HERE/init.sh" --out "$ENVF" >/dev/null 2>&1; then die "init.sh 覆盖了已有的文件"; fi
BOOT="$(grep '^BOOTSTRAP_TOKEN=' "$ENVF" | cut -d= -f2)"
OPS="$(grep '^OPS_INTERNAL_TOKEN=' "$ENVF" | cut -d= -f2)"
ok "init.sh：五个随机口令（各 64 个十六进制字符），文件权限 600，已有文件不覆盖"

step "起服务（docker compose -p livepage-smoke up -d --build）"
"${COMPOSE[@]}" up -d --build --quiet-pull >"$WORK/up.log" 2>&1 || { tail -40 "$WORK/up.log" >&2; die "compose up 失败"; }
ok "compose up"

step "口令：入口不是 localhost + 仓库里公开的示例口令 ⇒ 拒绝启动（不看 NODE_ENV）"
# 直接起刚构建的镜像（不连库、不联网）：配置检查在连库之前，拒绝的话几秒内就退出。
EXAMPLE="dev-only-set-a-real-value-0123456789abcdef"
docker rm -f livepage-smoke-refuse >/dev/null 2>&1 || true
docker run -d --name livepage-smoke-refuse --network none -e NODE_ENV=development -e SPACE_REGION=self \
  -e SITE_URL=https://livepage.example.com -e SESSION_SECRET="$EXAMPLE" -e BOOTSTRAP_TOKEN=short \
  -e DATABASE_URL=mysql://livepage:x@127.0.0.1:3306/livepage -e REDIS_URL=redis://127.0.0.1:6379/0 \
  -e STORAGE_FS_DIR=/tmp/objects livepage-space:selfhost >/dev/null || die "起不了镜像"
for i in $(seq 1 30); do
  [ "$(docker inspect -f '{{.State.Running}}' livepage-smoke-refuse 2>/dev/null)" = false ] && break
  sleep 1
done
REFUSE_RUNNING="$(docker inspect -f '{{.State.Running}}' livepage-smoke-refuse)"; REFUSE_CODE="$(docker inspect -f '{{.State.ExitCode}}' livepage-smoke-refuse)"
docker logs livepage-smoke-refuse >"$WORK/refuse.log" 2>&1 || true
docker rm -f livepage-smoke-refuse >/dev/null 2>&1 || true
[ "$REFUSE_RUNNING" = false ] && [ "$REFUSE_CODE" != 0 ] || { tail -5 "$WORK/refuse.log" >&2; die "带着公开的示例口令、入口不是 localhost，居然起来了（running=${REFUSE_RUNNING} exit=${REFUSE_CODE}）"; }
grep -q 'SESSION_SECRET（是公开的示例值' "$WORK/refuse.log" && grep -q 'BOOTSTRAP_TOKEN（至少 24 个字符' "$WORK/refuse.log" && grep -q 'init.sh' "$WORK/refuse.log" \
  || { tail -5 "$WORK/refuse.log" >&2; die "拒绝启动的日志里没有说清是哪个口令 / 没有指路到 init.sh"; }
ok "SITE_URL=https://livepage.example.com + 示例 SESSION_SECRET + 5 个字符的 BOOTSTRAP_TOKEN ⇒ 退出码 ${REFUSE_CODE}，日志点名这两项并指路 init.sh"

step "等 space 健康（首次启动要跑完全部数据库迁移）"
for i in $(seq 1 100); do
  [ "$("${COMPOSE[@]}" ps --format '{{.Health}}' space 2>/dev/null)" = healthy ] && break
  [ "$i" = 100 ] && die "space 5 分钟内没有变成 healthy"
  sleep 3
done
ok "space healthy；数据库迁移 $("${COMPOSE[@]}" logs space 2>&1 | grep -c '\[migrate\] applied' || true) 条（启动时自动执行）"
"${COMPOSE[@]}" logs space 2>&1 | grep -E '\[region\]|listening on' | tail -2 | sed 's/^[^|]*| /  /' | cut -c1-250

step "健康检查与公开页"
code 200 "GET /healthz" "$BASE/healthz";  ok "GET /healthz → 200 $(cat "$WORK/body")"
code 200 "GET /status" "$BASE/status";    ok "GET /status → 200"
code 200 "GET /trust" "$BASE/trust";      ok "GET /trust → 200"

step "建第一个账号（POST /internal/bootstrap，本机直连）"
code 403 "口令不对" -X POST "$INT/internal/bootstrap" -H 'x-bootstrap-token: wrong';  ok "口令不对 → 403"
# 内部口的门：口令是对的，但这几种来法都当「路由不存在」
code 404 "带 X-Real-IP" -X POST "$INT/internal/bootstrap" -H "x-bootstrap-token: $BOOT" -H 'X-Real-IP: 8.8.8.8';  ok "口令对、带 X-Real-IP（公网地址）→ 404"
code 404 "带内网 X-Real-IP" -X POST "$INT/internal/bootstrap" -H "x-bootstrap-token: $BOOT" -H 'X-Real-IP: 10.0.0.8';  ok "口令对、带 X-Real-IP（自称内网地址）→ 404：转发头有就不认，不看它写的是什么"
code 404 "带 X-Forwarded-For" -X POST "$INT/internal/bootstrap" -H "x-bootstrap-token: $BOOT" -H 'X-Forwarded-For: 127.0.0.1';  ok "口令对、带 X-Forwarded-For（= 经过了不写 X-Real-IP 的代理）→ 404"
code 404 "Host 是对外域名" -X POST "$INT/internal/bootstrap" -H "x-bootstrap-token: $BOOT" -H 'Host: livepage.example.com';  ok "口令对、Host 是对外的域名（= 经过了什么头都不写的代理）→ 404"
code 201 "bootstrap" -X POST "$INT/internal/bootstrap" -H "x-bootstrap-token: $BOOT" -H 'content-type: application/json' -d '{"nickname":"管理员","workspace":"冒烟测试"}'
cp "$WORK/body" "$WORK/boot.json"
TOKEN="$(json "$WORK/boot.json" 'j.token.plain')"
AUTH=(-H "authorization: Bearer $TOKEN")
ok "用户 $(json "$WORK/boot.json" 'j.user.id') · 工作区 $(json "$WORK/boot.json" 'j.workspace.id') · 令牌 sk-space-$(json "$WORK/boot.json" 'j.token.prefix')-…"
code 200 "GET /api/me" "$BASE/api/me" "${AUTH[@]}";  ok "GET /api/me → $(json "$WORK/body" '({via:j.via,trustLevel:j.user.trustLevel,missing:j.trust.missing})')"
# 一个实例一个工作区：引导口令再调一次，得到的是另一个账号 + 另一把令牌，落在**同一个**工作区（不建第二个）。
code 201 "bootstrap 第二次" -X POST "$INT/internal/bootstrap" -H "x-bootstrap-token: $BOOT" -H 'content-type: application/json' -d '{"nickname":"第二位","workspace":"不该建出来的工作区"}'
[ "$(json "$WORK/body" 'j.workspace.id')" = "$(json "$WORK/boot.json" 'j.workspace.id')" ] || die "引导口令调第二次建出了第二个工作区：$(json "$WORK/body" 'j.workspace.id')（第一次是 $(json "$WORK/boot.json" 'j.workspace.id')）"
[ "$(json "$WORK/body" 'j.user.id')" != "$(json "$WORK/boot.json" 'j.user.id')" ] || die "引导口令调第二次没有建出新账号"
TOKEN2="$(json "$WORK/body" 'j.token.plain')"
code 200 "第二个账号 GET /api/me" "$BASE/api/me" -H "authorization: Bearer $TOKEN2"
[ "$(json "$WORK/body" 'j.workspace.id')" = "$(json "$WORK/boot.json" 'j.workspace.id')" ] || die "第二个账号的令牌不在实例工作区里"
ok "引导口令再调一次 → 新账号进同一个工作区 $(json "$WORK/boot.json" 'j.workspace.id')（一个实例一个工作区）"
"${COMPOSE[@]}" logs space 2>&1 | grep -F '[instance]' | tail -3 | sed 's/^[^|]*| /  /' | cut -c1-250

step "运营口（/internal/ops/*，本机直连 + OPS_INTERNAL_TOKEN）"
code 200 "看举报" "$INT/internal/ops/reports?status=open" -H "x-internal-token: $OPS" -H 'x-ops-actor: smoke'
[ "$(json "$WORK/body" 'j.code+":"+Array.isArray(j.data.items)')" = "0:true" ] || die "举报列表的形状不对：$(head -c 300 "$WORK/body")"
ok "GET /internal/ops/reports?status=open → 200 {code:0, items:[$(json "$WORK/body" 'j.data.items.length') 条]}"
code 401 "运营口令不对" "$INT/internal/ops/reports" -H 'x-internal-token: wrong' -H 'x-ops-actor: smoke';  ok "口令不对 → 401"
code 404 "运营口经代理" "$INT/internal/ops/reports" -H "x-internal-token: $OPS" -H 'x-ops-actor: smoke' -H 'X-Forwarded-For: 203.0.113.9';  ok "口令对、带 X-Forwarded-For → 404"

step "MCP（Bearer 令牌，无状态）"
code 200 "MCP tools/list" -X POST "$BASE/mcp" "${AUTH[@]}" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
ok "tools/list → $(json "$WORK/body" 'j.result.tools.length') 个工具"

step "上传并发布一页（cli/space-cli.mjs push：预签名直传 → finalize）"
mkdir -p "$WORK/page/img"
printf '<!doctype html>\n<html lang="zh"><head><meta charset="utf-8"><title>自托管冒烟页</title></head>\n<body><h1 id="hello">hello self-hosted</h1><img src="img/dot.png" alt="dot"></body></html>\n' >"$WORK/page/index.html"
node -e 'require("fs").writeFileSync(process.argv[1],Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=","base64"))' "$WORK/page/img/dot.png"
code 201 "建页面" -X POST "$BASE/api/proposals" "${AUTH[@]}" -H 'content-type: application/json' -d '{"title":"自托管冒烟页"}'
PID="$(json "$WORK/body" 'j.proposal.id')"
ok "POST /api/proposals → $PID"
node "$CLI" push "$WORK/page" --token "$TOKEN" --proposal "$PID" --base "$BASE" >"$WORK/push.log" 2>&1 || { cat "$WORK/push.log" >&2; die "CLI push 失败"; }
sed 's/^/  | /' "$WORK/push.log" | cut -c1-200
VID="$(sed -n 's/.*version_id: \([0-9A-Za-z]*\).*/\1/p' "$WORK/push.log" | tail -1)"
[ -n "$VID" ] || die "push 的输出里没有 version_id"
grep -q '已生效' "$WORK/push.log" || die "这一版没有当场生效（自托管不审核，应当发布即生效）"
if grep -Eq '审核中|复核|moderating' "$WORK/push.log"; then die "输出里出现了「审核中 / 复核」"; fi
code 200 "读版本状态" "$BASE/api/versions/$VID" "${AUTH[@]}"
[ "$(json "$WORK/body" '(j.version||j).status')" = published ] || die "版本状态不是 published：$(head -c 300 "$WORK/body")"
ok "版本 $VID 当场 published（没有等任何审核）"
code 200 "设为公开" -X POST "$BASE/api/proposals/$PID/visibility" "${AUTH[@]}" -H 'content-type: application/json' -d '{"visibility":"public"}'
LINK="$(json "$WORK/body" 'j.url')"
LINK_HOST="$(node -e 'console.log(new URL(process.argv[1]).host)' "$LINK")"
LINK_PATH="$(node -e 'const u=new URL(process.argv[1]);console.log(u.pathname+u.search)' "$LINK")"
ok "公开链接 $LINK"

# 页面从哪个 origin 出：
#   · 没开内容域（缺省）：入口域自己出，C = SITE_URL。
#   · 开了内容域：<工作区短名>.<CONTENT_BASE>。服务端发出的内容域链接一律是 https://，而这套试用环境没有证书 ——
#     这里按 Host 直接走明文 HTTP 取（验的是分流与字节）；浏览器里要打开，前面得先有 TLS（README「正式使用」）。
if [ -n "$CONTENT" ]; then
  case "$LINK_HOST" in *".$CONTENT") ;; *) die "开了内容域，公开链接却不在 *.$CONTENT 上：$LINK_HOST" ;; esac
  C="http://$LINK_HOST"
else
  [ "$LINK" = "$BASE$LINK_PATH" ] || die "没开内容域，公开链接应当在入口域上：$LINK"
  C="$BASE"
fi

verify_page() {
  code 200 "取正文" "$C/v/$VID/index.html"
  cp "$WORK/body" "$WORK/served.html"
  grep -q '<script data-space-sdk src="/_space/sdk.js' "$WORK/served.html" || die "正文里没有注入的 SDK 那一行"
  # 去掉注入的那一行（前面带一个换行），剩下的必须与上传的文件逐字节相同
  node -e 'const fs=require("fs");const s=fs.readFileSync(process.argv[1],"utf8").replace(/\n<script data-space-sdk[^>]*><\/script>/,"");process.exit(Buffer.from(s).equals(fs.readFileSync(process.argv[2]))?0:1)' "$WORK/served.html" "$WORK/page/index.html" \
    || die "去掉 SDK 那一行后，正文与上传的 index.html 不一致"
  code 200 "取图片" "$C/v/$VID/img/dot.png"
  cmp -s "$WORK/body" "$WORK/page/img/dot.png" || die "图片与上传的不一致"
}
step "读回页面（${C}）"
code 200 "公开链接的壳页" "$C$LINK_PATH"
# 壳页给匿名读者发的查看凭据（__Host-…；Secure）。没开内容域时，页面交数据靠它认「这位读者打开过这一页」。
VIEW_COOKIE="$(grep -i '^set-cookie: __Host-space_view' "$WORK/hdr" | head -1 | sed -E 's/^[^:]*: ([^;]*);.*/\1/' | tr -d '\r' || true)"
ok "公开链接（壳页）匿名 → 200"
verify_page
ok "GET /v/$VID/index.html → 200：上传的原字节 + 一行 $(grep -o '<script data-space-sdk[^>]*>' "$WORK/served.html" | cut -c1-64)…"
ok "GET /v/$VID/img/dot.png → 200，逐字节相同"
if [ -n "$CONTENT" ]; then code 404 "内容域上没有管理面" "$C/app";  ok "内容域上没有控制台（/app → 404）"; fi

step "数据表：建表 → 页面交一行 → 读回"
code "200|201" "建表" -X PUT "$BASE/api/proposals/$PID/data/signup" "${AUTH[@]}" -H 'content-type: application/json' -d '{"revision":0,"rows":[{"name":"示例"}],"append_open":true}'
ok "PUT /api/proposals/$PID/data/signup → revision $(json "$WORK/body" 'j.revision')"
if [ -n "$CONTENT" ]; then
  # 内容域：页面里最普通的写法 fetch('./_data/signup', {method:'POST'})
  code 201 "页面交一行" -X POST "$C/v/$VID/_data/signup" -H 'content-type: application/json' -d '{"name":"张三"}'
  ok "POST $C/v/$VID/_data/signup → 201 $(json "$WORK/body" '({id:j.id,status:j.status})')"
else
  # 没开内容域：页面在沙箱 iframe 里，SDK 经壳页代交到入口域的这一条，身份 = 壳页发的查看凭据
  [ -n "$VIEW_COOKIE" ] || die "壳页没有发查看凭据（__Host-space_view_…）"
  code 403 "没有查看凭据不收" -X POST "$BASE/api/proposals/$PID/data/signup/rows" -H 'content-type: application/json' -d '{"row":{"name":"路人"}}'
  ok "没打开过页面（没有查看凭据）交数据 → 403"
  code 201 "页面交一行" -X POST "$BASE/api/proposals/$PID/data/signup/rows" -H "cookie: $VIEW_COOKIE" -H "origin: $BASE" -H 'sec-fetch-site: same-origin' -H 'content-type: application/json' -d '{"row":{"name":"张三"}}'
  ok "POST /api/proposals/$PID/data/signup/rows（带查看凭据）→ 201 $(json "$WORK/body" '({id:j.row_id,status:j.status})')"
fi
[ "$(json "$WORK/body" 'j.status')" = approved ] || die "读者交的行没有当场生效：$(cat "$WORK/body")"
verify_rows() {
  code 200 "成员读回" "$BASE/api/proposals/$PID/data/signup/rows" "${AUTH[@]}"
  [ "$(json "$WORK/body" 'j.rows.map(r=>r.row.name+":"+r.status).join(",")')" = "张三:approved" ] || die "读回的行不对：$(head -c 400 "$WORK/body")"
  if [ -n "$CONTENT" ]; then code 200 "页面读回" "$C/v/$VID/_data/signup.json"
  else code 200 "页面读回" "$BASE/api/proposals/$PID/data/signup?view=page" -H "cookie: $VIEW_COOKIE"; fi
  grep -q '张三' "$WORK/body" || die "页面读到的表里没有刚交的那一行"
}
verify_rows
ok "成员读回（GET …/data/signup/rows）与页面读回都有这一行，状态 approved"

step "重启 space 容器，确认都还在"
"${COMPOSE[@]}" restart space >/dev/null 2>&1 || die "restart 失败"
for i in $(seq 1 60); do
  curl -fsS -o /dev/null "$BASE/healthz" 2>/dev/null && break
  [ "$i" = 60 ] && die "重启后 2 分钟内没起来"
  sleep 2
done
ok "space 重启完成"
code 200 "重启后令牌还认" "$BASE/api/me" "${AUTH[@]}";  ok "令牌还认（库在 mysql-data 卷里）"
verify_page;  ok "页面与图片逐字节相同（文件在 objects 卷里）"
verify_rows;  ok "数据行还在"
ok "对象卷里有 $("${COMPOSE[@]}" exec -T space sh -c 'find /var/lib/livepage/objects/objects -type f -name "*.o" | wc -l' | tr -d ' ') 个对象文件，属主 $("${COMPOSE[@]}" exec -T space stat -c '%u:%g' /var/lib/livepage/objects | tr -d '\r')（容器里的运行用户）"

step "访客地址：没配 TRUSTED_PROXY_CIDRS 时，请求自带的 X-Real-IP 不算数"
code 200 "带伪造来源的请求" "$BASE/healthz" -H 'X-Real-IP: 198.51.100.77'
sleep 1
"${COMPOSE[@]}" logs space 2>&1 | grep -q '\[proxy\].*TRUSTED_PROXY_CIDRS' || die "日志里没有「转发头已忽略」那一行"
ok "日志：$("${COMPOSE[@]}" logs space 2>&1 | grep -o '\[proxy\] 来自 [0-9.]* 的请求带了 [a-z -]*' | tail -1)，已忽略"

step "访客地址：配了 TRUSTED_PROXY_CIDRS 之后，取受信代理写在 X-Forwarded-For 最右的那一段"
# 这里没有真的起一台反向代理：从宿主机打进来的请求，TCP 对端就是上一步日志里那个地址 —— 把它登记成受信代理，
# 再用 curl 发出两份示例配置（proxy/nginx.conf、proxy/Caddyfile）会发的那几种头。服务认定的访客地址从 /mcp 的 401 日志里读（[mcp-401] … ip=…）。
PEER="$("${COMPOSE[@]}" logs space 2>&1 | grep -o '\[proxy\] 来自 [0-9.]* 的请求' | tail -1 | grep -o '[0-9][0-9.]*[0-9]' || true)"
[ -n "$PEER" ] || die "从日志里读不出宿主机连过来的地址"
# 顺便放一项 IPv6（不支持）：启动日志要点名说它没生效，不能悄悄丢
sed -i.bak "s|^TRUSTED_PROXY_CIDRS=.*|TRUSTED_PROXY_CIDRS=${PEER},fd00::/8|" "$ENVF" && rm -f "$ENVF.bak"
grep -q "^TRUSTED_PROXY_CIDRS=${PEER}," "$ENVF" || die "没能把 TRUSTED_PROXY_CIDRS 写进 ${ENVF}"
"${COMPOSE[@]}" up -d space >"$WORK/up2.log" 2>&1 || { tail -20 "$WORK/up2.log" >&2; die "改了 TRUSTED_PROXY_CIDRS 之后 up -d 失败"; }
for i in $(seq 1 60); do
  [ "$("${COMPOSE[@]}" ps --format '{{.Health}}' space 2>/dev/null)" = healthy ] && break
  [ "$i" = 60 ] && die "改了 TRUSTED_PROXY_CIDRS 之后 space 3 分钟内没有变成 healthy"
  sleep 3
done
"${COMPOSE[@]}" logs space 2>&1 | grep -q 'TRUSTED_PROXY_CIDRS 里这几项认不出、没有生效：fd00::/8 ' || die "启动日志里没有点名那项认不出的 IPv6 网段"
ok "TRUSTED_PROXY_CIDRS=${PEER},fd00::/8 ⇒ 启动日志点名 fd00::/8 没有生效（只支持 IPv4）"
# seen_as <期望的访客地址> <说明> <curl 的头…>：不带令牌打一次 /mcp（401），在日志里找这一发记的来源地址。
SEEN_N=0
seen_as() {
  local want="$1" what="$2"; shift 2
  SEEN_N=$((SEEN_N + 1))
  local ua="lp-smoke-proxy-${SEEN_N}-$$"
  code 401 "$what" -X POST "$BASE/mcp" -A "$ua" -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "$@"
  local line="" i
  for i in 1 2 3 4 5; do
    line="$("${COMPOSE[@]}" logs space 2>&1 | grep -F "ua=${ua} " | tail -1 || true)"
    [ -n "$line" ] && break
    sleep 1
  done
  [ -n "$line" ] || die "${what}：日志里没有这一发的 [mcp-401]"
  case "$line" in *" ip=${want} "*) ;; *) die "${what}：访客地址记成了 $(printf '%s' "$line" | grep -o ' ip=[^ ]*')（要 ip=${want}）" ;; esac
  ok "${what} ⇒ 访客地址 ${want}"
}
seen_as 203.0.113.21 "proxy/nginx.conf 的形状（X-Real-IP 与 X-Forwarded-For 都覆写成真实对端）" -H 'X-Real-IP: 203.0.113.21' -H 'X-Forwarded-For: 203.0.113.21' -H 'X-Forwarded-Proto: https'
seen_as 203.0.113.22 "proxy/Caddyfile 的形状（header_up X-Real-IP + Caddy 自己写的 X-Forwarded-*）" -H 'X-Real-IP: 203.0.113.22' -H 'X-Forwarded-For: 203.0.113.22' -H 'X-Forwarded-Proto: https' -H 'X-Forwarded-Host: livepage.example.com'
seen_as 203.0.113.23 "代理没覆写 X-Real-IP（客户端自己填的 6.6.6.6 被原样转进来），只在 X-Forwarded-For 后面追加了真实对端" -H 'X-Real-IP: 6.6.6.6' -H 'X-Forwarded-For: 6.6.6.6, 203.0.113.23'
seen_as "$PEER" "受信代理什么转发头都没带"
code 404 "受信代理转进来的内部口" "$INT/internal/ops/reports" -H "x-internal-token: $OPS" -H 'x-ops-actor: smoke' -H 'X-Forwarded-For: 203.0.113.21';  ok "配了受信代理，/internal/* 照旧不经代理：口令对、带 X-Forwarded-For → 404"

step "每日清理（space 自己每天起一次的那个入口，这里手工跑一遍）"
"${COMPOSE[@]}" exec -T space node dist/analytics/rollup-main.js >"$WORK/rollup.log" 2>&1 || { tail -20 "$WORK/rollup.log" >&2; die "rollup-main 退出码非 0"; }
grep -q 'analytics-rollup: purged replay of' "$WORK/rollup.log" || { tail -20 "$WORK/rollup.log" >&2; die "要动对象存储的那一半没有跑（本机盘存储下应当跑）"; }
ok "node dist/analytics/rollup-main.js → 退出码 0；要动文件的那一半跑了：$(grep -o 'analytics-rollup: purged replay of[^|]*' "$WORK/rollup.log" | head -1)"
verify_page;  ok "清理之后页面还在（没到期的东西一个不删）"

printf '\n自托管冒烟通过：%d 项检查\n' "$PASS"

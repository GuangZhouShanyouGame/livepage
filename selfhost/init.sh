#!/usr/bin/env bash
# 活页 LivePage 自托管 —— 第一步：生成这台机器自己的随机口令，写进 compose.yml 读的那份 .env。只做一次。
#
#   selfhost/init.sh                                   # 写到本目录的 .env；已经有了就不动它
#   selfhost/init.sh --site-url https://livepage.example.com   # 顺便把入口地址写进去
#   selfhost/init.sh --out /别处/某个文件                # 写到别处（smoke.sh 用）
#
# 为什么要有这一步：仓库是公开的，任何写在仓库里的缺省口令都等于没有口令 —— 拿到 SESSION_SECRET 的人能伪造登录会话，
# 也能伪造文件的签名地址、读写任何一个已发布的文件。所以 compose.yml 里没有缺省口令，没有 .env 时它直接报错。
#
# 生成的五个值（各 64 个十六进制字符，来自 openssl 或 /dev/urandom）：
#   SESSION_SECRET        登录会话与文件签名地址的密钥
#   BOOTSTRAP_TOKEN       建第一个账号用（README「建第一个账号」）；账号建完就把它清空
#   OPS_INTERNAL_TOKEN    运营口：看举报、下架、恢复（README「处理举报」）；不用就清空
#   MYSQL_PASSWORD / MYSQL_ROOT_PASSWORD   数据库口令，只在第一次建库时生效
# 这个文件里的值不会打印到屏幕上。.env 不要提交进任何仓库（本目录的 .gitignore 已经排除）。
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$HERE/.env"
SITE="http://localhost:8092"
while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT="${2:?--out 后面要跟文件路径}"; shift 2 ;;
    --site-url) SITE="${2:?--site-url 后面要跟入口地址}"; shift 2 ;;
    -h|--help) sed -n '2,16p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "不认识的参数：$1（--help 看用法）" >&2; exit 2 ;;
  esac
done

if [ -e "$OUT" ]; then
  echo "${OUT} 已经存在，没有改动它。" >&2
  echo "要重新生成：先确认里面的口令不再需要（换掉 SESSION_SECRET = 所有人重新登录；MYSQL 的口令只在第一次建库时生效，换了连不上旧库），再自己删掉它重跑。" >&2
  exit 1
fi

# 一个 64 位十六进制的随机值。失败（没有可用的 openssl、也读不了 /dev/urandom）⇒ 返回非零、什么都不输出。
rand() {
  local v=""
  if command -v openssl >/dev/null 2>&1; then v="$(openssl rand -hex 32 2>/dev/null || true)"; fi
  if [ "${#v}" -ne 64 ]; then v="$(head -c 32 /dev/urandom 2>/dev/null | od -An -tx1 | tr -d ' \n' || true)"; fi
  case "$v" in *[!0-9a-f]*) v="" ;; esac
  [ "${#v}" -eq 64 ] || return 1
  printf '%s' "$v"
}

# 先把五个值各自生成到变量里、逐个验过，再动笔写文件。
#   不能写成 printf 'X=%s\n' "$(rand)"：命令替换在参数里失败时 set -e 不会停，会写出一个 `X=`（空口令）的 .env。
die_rand() {
  echo "生成随机口令失败（${1}）：这台机器上既没有可用的 openssl，也读不了 /dev/urandom。没有写出任何文件。" >&2
  exit 1
}
SESSION_VALUE="$(rand)" || die_rand SESSION_SECRET
BOOTSTRAP_VALUE="$(rand)" || die_rand BOOTSTRAP_TOKEN
OPS_VALUE="$(rand)" || die_rand OPS_INTERNAL_TOKEN
DB_VALUE="$(rand)" || die_rand MYSQL_PASSWORD
DB_ROOT_VALUE="$(rand)" || die_rand MYSQL_ROOT_PASSWORD
[ "${#SESSION_VALUE}" -eq 64 ] || die_rand SESSION_SECRET
[ "${#BOOTSTRAP_VALUE}" -eq 64 ] || die_rand BOOTSTRAP_TOKEN
[ "${#OPS_VALUE}" -eq 64 ] || die_rand OPS_INTERNAL_TOKEN
[ "${#DB_VALUE}" -eq 64 ] || die_rand MYSQL_PASSWORD
[ "${#DB_ROOT_VALUE}" -eq 64 ] || die_rand MYSQL_ROOT_PASSWORD

# 写到同目录的临时文件，写完整了再改名到位：中途失败不会留下半份 .env（下一次运行会因为「已经存在」而不肯重写）。
umask 077
TMP="$(mktemp "${OUT}.XXXXXX")"
trap 'rm -f "$TMP"' EXIT
{
  printf '# 活页 LivePage 自托管 —— 由 init.sh 于 %s 生成。各项的说明见同目录的 .env.example。\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf '# 这个文件里是这台机器自己的口令：不要提交、不要外传；备份时与数据放在一起（恢复时 SESSION_SECRET 要沿用）。\n\n'
  printf 'SITE_URL=%s\n' "$SITE"
  printf 'CONTENT_BASE=\nCONTENT_LINKS=\n'
  printf 'LIVEPAGE_BIND=127.0.0.1\nLIVEPAGE_PORT=8092\n'
  printf 'TRUSTED_PROXY_CIDRS=\n\n'
  printf 'SESSION_SECRET=%s\n' "$SESSION_VALUE"
  printf 'BOOTSTRAP_TOKEN=%s\n' "$BOOTSTRAP_VALUE"
  printf 'OPS_INTERNAL_TOKEN=%s\n' "$OPS_VALUE"
  printf 'MYSQL_PASSWORD=%s\n' "$DB_VALUE"
  printf 'MYSQL_ROOT_PASSWORD=%s\n' "$DB_ROOT_VALUE"
} >"$TMP"
chmod 600 "$TMP"
mv "$TMP" "$OUT"
trap - EXIT

echo "已生成 ${OUT}（权限 600）：入口地址 ${SITE}，五个随机口令。"
echo "下一步：docker compose -f \"$HERE/compose.yml\" up -d --build"

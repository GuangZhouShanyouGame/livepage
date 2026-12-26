#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// 活页 · 本地上传助手（零依赖，Node ≥ 20）。二进制不经 LLM 上下文、不经 MCP JSON —— 直传对象存储。
//
//   node space-cli.mjs push <dir|file.pdf|file.pptx|file.md> --token sk-space-… --proposal <id> [--manifest m.json] [--note "…"] [--base URL] [--hold] [--quiet] [--force] [--tag <名> [--tag-title "…"] [--tag-note "…"]]
//   （防覆盖：pull / push 在目录里记下 .livepage-base.json（这一页的哪一版）；下次 push 同一页自动带上它作底稿，
//    这期间别人发了新版（含待发布）⇒ 不发、说清楚最新是第几版、退出码 3 —— 先 pull 最新一版重做；--force = 不比、照发。
//    没有这个文件的目录（定时任务每次从零生成）与以前一样不比。单个文件 push 不记。）
//   （--quiet = 这一版上线不提醒任何人：工作区的人与订阅这一页的读者都不收，同 MCP 的 quiet；小改 / 刷新数据用）
//   （不传 --manifest 时读包根 manifest.json —— 包里写的 images:"keep" / share / reader 照样生效，这个文件本身不上传）
//   （V2：push 过审即自动生效、客户链接自动指向新版；--hold = 本版先不切给客户，确认后 publish 切换。
//    页面只有工作区成员打得开时 --hold 不暂存（没有要挡的读者），过审直接成为当前版本、不提醒任何人 —— 回执会照实说。）
//   node space-cli.mjs downloads --version <id> [--config downloads.json --revision <n>]
//   push --downloads downloads.json：显式配置下载；省略则沿用当前版，首版默认无下载。
//   node space-cli.mjs publish --token … --version <id> [--note "…"] [--force] [--tag <名> [--tag-title "…"]]
//   （放行待发布版时线上已经是一版比它新建的 ⇒ 409 conflict 不切（会盖掉别人后来上线的改动）；--force = 照切。回滚到发布过的旧版不受影响。）
//   node space-cli.mjs pull    --proposal <id> --out <空目录> [--version <id>] [--manifest-out m.json]
//   （原样取回某一版 —— 默认当前生效版 —— 的全部文件 + manifest.json + .livepage-base.json（底稿记录）；本地没有源文件时，改完再 push --manifest）
//   node space-cli.mjs export  --proposal <id> | --folder <id> | --workspace  --out <file.lpz> [--versions current] [--dry-run] [--after <id>] [--capacity-wait <秒>]
//   （导出归档 .lpz：一页 / 一个文件夹 / 整个工作区的全部版本、数据表与读者写回、留言、读者上传的图，打成一个可携带的文件；
//    只有工作区负责人能导；口令、令牌、读者的微信身份不进归档。--versions current = 每页只带当前生效版；--dry-run = 只看会带多少、不下载。
//    下载完会逐个文件核对 sha256，对不上不留文件。格式见 <base>/schema/lpz-manifest.v1.json 与仓库 docs/lpz-format.md；功能按工作区开放，没开放时会直接说。
//    整个工作区一份归档装不下时自动分几份：<名字>.part01.lpz、<名字>.part02.lpz … 每一份都是完整的归档；断了按提示加 --after <id> 接着导。
//    服务端同时在导的归档到了上限（429 archive_at_capacity）⇒ 排队等名额，缺省最多等 60 分钟：--capacity-wait <秒> 或环境变量 SPACE_EXPORT_CAPACITY_WAIT_S 可改，0 = 不等。
//    这个工作区今天导出的归档到了每日额度（429 archive_daily_limit）⇒ 不等也不重试，照服务端说的重置时间停下，退出码 2；已经写好的几份留着。）
//   node space-cli.mjs import  <file.lpz | 目录> [更多 .lpz …] [--dry-run] [--overwrite] [--private] [--json]
//   （给几份或给一个目录 = 一份接一份地导：分份导出的整个工作区就这样一条命令导完。）
//   （导入归档 .lpz 到令牌所在的工作区 —— 只在**自建的活页实例**上开放（导入的内容不再过内容审核），要用工作区负责人自己的令牌。
//    页面 / 版本 / 表 / 留言的 id 原样（这个 id 在本实例上已经归别的工作区 ⇒ 那一页拒收）；导到一半断了，把同一份再导一遍就接着导完。
//    已经导完的页面，不带 --overwrite 再导一遍什么都不写（这里删掉的东西不会被补回来）；--overwrite = 补上缺的、盖掉不同的；
//    版本永远不盖，这里的暂停 / 下架、被按住的留言与写回行这类处置永远不会被导入放开。
//    --dry-run = 只出报告、什么都不写；--private = 全部按私密导入；口令页会得到一个新口令（在控制台「谁能看」里看，这里不打印）；--json = 打印完整报告。）
//   node space-cli.mjs verify  <file.lpz> [--json]                                   ← 核对一份归档（结构、清单、每个文件的 sha256）并说里面有什么；对不上退出码非 0
//   node space-cli.mjs view    <file.lpz> [--port 8788] [--offline] [--as 名字|读者编号|成员 id] [--role owner|editor|viewer] [--origin host|port]
//   （不要账号、不联网，在本机只读地看一份归档：目录、每一页每一版（与 serve 同一个本地运行时、同一份 CSP，数据来自归档）、留言、数据表。
//    每一版的正文在自己的源 `http://p<页>-v<版>-<每次启动换的随机串>.localhost:<端口>` 上，不用改 hosts；写一律按线上「这张表不收」的形状拒绝，归档文件不动。）
//   node space-cli.mjs unpack  <file.lpz> <目录> [--page <id>] [--version <id>] [--force] [--json]   ← 把一页（不写 --page = 每一页各一个子目录）解成 serve 能直接跑、能读能写的目录
//   （点开头的路径、CLAUDE.md / AGENTS.md 这类会被工具自动读进去的文件不写出来，会说明跳过了几个）
//   （verify / view / unpack 不要 token。说明见 docs/lpz-view.md）
//   node space-cli.mjs share   --token … --proposal <id> --name 李总 [--title 采购总监] [--days 30] [--passcode 1234] [--no-download] [--no-comment]
//   node space-cli.mjs data pull   --proposal <id> --out <目录> [--table <name>] [--json]        ← 数据表：每张表一个 <name>.csv（--json 则 .json）
//   node space-cli.mjs data push-mcp <result.json> --proposal <id> --table <name> --revision <n>   ← v17：完整 get_data / get_page(action=data) JSON 回执，同表同修订改值
//   node space-cli.mjs data push   <file.csv|file.tsv|file.xlsx|file.json> --proposal <id> --table <name> [--revision <n>] [--sheet <工作表>]   ← v15：csv / xlsx 原样直传，GBK 也认
//   JSON 对象可带 append_open、members_only、append_role（member | editor | owner：members_only 的表里谁能写）、append_review（auto | author 先审后显）、reader_rows（all | own 读者只看自己交的行）、identity、identity_visibility、per_reader、vote_key；配置文件可不带 rows（只改设置）。
//   例：{"identity":"wechat","per_reader":"one","append_open":true}，已有表仍需 --revision。
//   per_reader: off（默认）/ one（重复 409）/ latest（页面每人最新，历史留给作者）/ vote（配 vote_key=列名：每人每个值一票，再投 409，撤回后可重投）。
//   需要 identity=wechat 或 wechat_optional；匿名行不受限制，成员按 user id，撤回仍占 one 名额。
//   identity_visibility 默认 all；隐私场景保持 identity=off。serve 本地预览按本地身份（--as / .space/viewer.json）判授权与去重，不走真的微信授权（见 docs/local-runtime.md）。
//   node space-cli.mjs data delete --proposal <id> --table <name> --revision <n>
//   node space-cli.mjs app help     ← 应用声明、上传封存、发布任务、状态/取消及归档恢复（JSON 输出；需独立试点授权）
//   （数据表挂在**方案**上、不随版本：push 一版页面不动表、改一张表不用重发页面，`push --hold` 与表无关。
//    每张表有修订号：新建 --revision 0（缺省），改已有的表必须带 data pull 看到的那个修订号，撞版会被拒、不覆盖别人的改动。）
//
//   node space-cli.mjs quick <file|dir> [--title "…"] [--no-share] [--base URL]     ← 不登录发一份：HTML / Markdown / PDF / PPTX / 图片，
//   node space-cli.mjs quick <管理链接> [--share]                                      最多 50 个文件共 20 MB；过审即分享（--no-share 只传不分享），
//   （不要 token。打印预览 / 分享 / 认领三条链接；7 天后失效、读者 50 台上限；要保留 → 打开认领链接登录。第二种形态查状态 / 补分享。）
//
//   node space-cli.mjs serve <目录> [--port 8787] [--closed 表1,表2] [--manifest m.json]     ← 本地先看线上效果：与内容域同一份 CSP，
//                            [--as 名字] [--role owner|editor|viewer] [--offline] [--cache 目录] [--allow-host 主机名[:端口]]… [--allow-service-worker]
//   node space-cli.mjs serve --prefetch [--cache 目录]                                        ← 联网时把 deck / PDF 引擎取到本机（记 sha256），之后可断网
//   （本地运行时：`window.space` 的每个方法都有本地对应 —— 数据读写 / 撤回 / 改行 / 上传 / 查询是真的，按线上同一套规则落在目录里
//    （底表 `_data/<表>.json` 不动，写回的行在 `.space/data/`）；身份用 --as / --role 或 `.space/viewer.json`，缺省匿名读者；
//    订阅 / 推送 / 转发 / 定位 / 页面 AI 这些离不开线上的，照线上「不可用」的形状回并在浏览器控制台说明。--closed 模拟没开写回的表；
//    --manifest 与 push 同一份（不传 = 包根 manifest.json，也与 push 相同），`/` 出 manifest 的 entry，`kind:"deck"` 时与线上一样加载平台 deck 引擎；引擎文件缓存在 ~/.space/assets，有缓存就不联网，
//    --offline 绝不联网。说明见 docs/local-runtime.md。不要 token）
//
//   node space-cli.mjs watch <proposal_id> [--kinds row,thread] [--since <游标>] [--once]   ← 挂着等页面新反馈：
//   （一条反馈打一行 JSON 到 stdout：{"type":"ready"…} / {"type":"event",id,kind,…} / {"type":"reconnect"…}；断线自动重连
//    并从上次的位置接着读 —— 游标存在 ~/.space/watch/<proposal_id>.cursor；--once = 拿到第一批就退出 0（给只想等一次的 Agent）。
//    凭据同 push：SPACE_TOKEN / --token）
//
// 环境变量 SPACE_TOKEN / SPACE_BASE 可代替 --token / --base。默认 base = https://space.24haowan.com
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, statSync, readdirSync, existsSync, mkdirSync, writeFileSync, realpathSync, openSync, closeSync, fstatSync, readSync, constants, createWriteStream, renameSync, rmSync, openAsBlob, unlinkSync, lstatSync, linkSync, chmodSync, rmdirSync, mkdtempSync } from "node:fs";
import { join, relative, basename, extname, resolve, dirname, sep, isAbsolute } from "node:path";
import { homedir, tmpdir } from "node:os";
import { gzipSync, createInflateRaw, inflateRawSync } from "node:zlib";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

// ── 包根 manifest.json：没传 `--manifest` 时，包根那份就是这一版的 manifest ─────────────
// 以前这里只认 `--manifest`：包根的 manifest.json 被当成普通文件**一起上传**，manifest 里写的 `images:"keep"`
// 一个字都没生效 —— 设计稿 v2–v6 的图因此被平台缩到长边 1600、在电脑上糊掉，而回执里没有任何一句话说「你的 manifest 没被读」。
// `pull` 默认就把 manifest.json 写进包根，所以「pull → 改 → push」不带 --manifest 本来就该读它。
// ★ 同名的 PWA 清单（`start_url` / `icons` / `display`）不是我们的 manifest：认不出就照旧当文件传，并说一句。
export const PACKAGE_MANIFEST = "manifest.json";
const PWA_KEYS = ["start_url", "icons", "display", "short_name", "background_color", "theme_color", "scope"];
const SPACE_KEYS = ["title", "entry", "kind", "images", "share", "reader", "sections", "notes", "scene", "theme", "theme_switch", "render", "downloads", "actions", "chrome", "lang", "mobileEntry", "note", "demos", "cta", "customer"];
/** 认得出是活页 manifest ⇒ 返回对象；否则 null（PWA 清单、不是对象、一个我们的键都没有）。 */
export const asPackageManifest = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (PWA_KEYS.some((k) => k in raw)) return null;
  return SPACE_KEYS.some((k) => k in raw) ? raw : null;
};

// ── 讲稿剥离（deck presenter）：**每次 push 都做，没有开关** ────────────────────────
// 作者把讲稿写在 slide 上（`data-speaker-notes`，沿用已有的写法，不用改一个字），
// push 时从包里**剥出来**放进 manifest.notes[]，由平台只对发布者会话渲染。
//
// ★ 为什么必须剥而不是留在包里：客户拿到的是包的字节，View Source 就全读到了
//   ——「初次接触不给价」这类现场话术、砍页理由、内部提词。前端加个密码框不是闸，是贴纸。
// ★ 为什么不做成一个可选的开关：服务端那道 `html_speaker_notes` 是**拒收**，
//   要加开关才剥的话，正常 push 一份带讲稿的 deck 会被打回，而 agent 没有理由知道要加那个 flag。
// ★ 服务端仍然有闸：剥漏了、或有人绕开本 CLI 手传，都当场红。这条的失效方向是**泄露**，
//   而泄露没有人会来告诉你（客户不会说他查了源码），所以不能只靠本文件老实。
export const NOTES_ATTR = "data-speaker-notes";
const ANCHOR_ATTRS = ["id", "data-label", "data-screen-label"];
const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decodeEntities = (s) => s.replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z]+);/g, (raw, body) => {
  if (body[0] === "#") {
    const n = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : raw;
  }
  const k = body.toLowerCase();
  return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, k) ? NAMED_ENTITIES[k] : raw;
});

/**
 * 解析 html[start]（必须指向 `<`）处的**开始标签**，返回属性表与标签结束位置。
 * 自己写而不是用 `<[^>]*>`：讲稿里出现 `>` 是常事（「小票 > 抽奖券」），
 * 那个朴素正则会在属性值中间截断 —— 表现是剥完剩半个标签、页面结构塌掉。
 */
const parseTagAt = (html, start) => {
  let i = start + 1;
  const nameFrom = i;
  while (i < html.length && /[\w:-]/.test(html[i])) i++;
  if (i === nameFrom) return null;
  const attrs = [];
  while (i < html.length) {
    while (i < html.length && /\s/.test(html[i])) i++;
    if (i >= html.length) return null;
    if (html[i] === ">") return { end: i + 1, attrs };
    if (html[i] === "/" && html[i + 1] === ">") return { end: i + 2, attrs };
    const from = i;
    while (i < html.length && !/[\s=>/]/.test(html[i])) i++;
    const name = html.slice(from, i).toLowerCase();
    if (!name) { i++; continue; }            // 防死循环（畸形输入）
    let value = null, end = i, j = i;
    while (j < html.length && /\s/.test(html[j])) j++;
    if (html[j] === "=") {
      j++;
      while (j < html.length && /\s/.test(html[j])) j++;
      const q = html[j];
      if (q === '"' || q === "'") {
        const close = html.indexOf(q, j + 1);
        if (close < 0) return null;          // 引号没闭合：整份不动，交给服务端的闸去红
        value = html.slice(j + 1, close);
        end = close + 1;
      } else {
        const vs = j;
        while (j < html.length && !/[\s>]/.test(html[j])) j++;
        value = html.slice(vs, j);
        end = j;
      }
      i = end;
    }
    attrs.push({ name, value, from, end });
  }
  return null;
};

/**
 * 从一份 HTML 里剥出讲稿。
 * @returns `{ notes: [{anchor, text}], html }` —— notes 按 DOM 顺序；html 是剥掉那些属性之后的原文。
 * **没有讲稿时 html 逐字节等于输入**（不重排属性、不改引号）——否则每次 push 都会生成一份新 sha256。
 */
export const extractSpeakerNotes = (html) => {
  const notes = [];
  const cuts = [];
  const re = /<[a-zA-Z]/g;
  let m;
  while ((m = re.exec(html))) {
    const tag = parseTagAt(html, m.index);
    if (!tag) continue;
    re.lastIndex = tag.end;                  // 跳过整个标签：属性值里的 `<` 不该被当成新标签
    const a = tag.attrs.find((x) => x.name === NOTES_ATTR);
    if (!a || a.value === null) continue;
    let cutFrom = a.from;
    while (cutFrom > 0 && /\s/.test(html[cutFrom - 1])) cutFrom--;
    cuts.push([cutFrom, a.end]);
    const text = decodeEntities(a.value).trim();
    if (!text) continue;                     // 空讲稿不算一条，否则 presenter 上是一页空白
    const anchorAttr = ANCHOR_ATTRS.map((n) => tag.attrs.find((x) => x.name === n)).find((x) => x && x.value);
    notes.push({ anchor: anchorAttr ? decodeEntities(anchorAttr.value) : null, text });
  }
  if (!cuts.length) return { notes, html };
  let out = "", at = 0;
  for (const [from, to] of cuts) { out += html.slice(at, from); at = to; }
  return { notes, html: out + html.slice(at) };
};

// 版本握手：服务端从它自己发出的本文件里正则抽取这行（app.ts cliLatestVersion），响应头回
// x-space-cli-latest / x-space-cli-min —— 过旧提示重新 curl，低于 min 直接停（防静默用坏协议）。
// v16：push 带 reuse（与已发布版本相同的文件服务端复用，不重传）、直传并发 6 → 12。
// v17：独立子命令 push-mcp，旧版遇到该命令会拒绝，避免忽略新参数后误走普通 push。
// v18：业务写入只发一次，回执丢失先核对，避免重复创建链接或版本。
// v19：push-mcp 同时核对页面数据修订，避免覆盖删后重建的同名表。
// （export / import 子命令 —— 导出、导入归档 .lpz —— 没有抬版本号：它们是纯新增的命令，旧版遇到它会直接说「未知命令」，不会误走别的路；
//   抬了号，每一位用着旧版的人都会收到一条「有新版」的提示，而导出还只对点名的工作区开放、导入只在自建实例上开。）
// （verify / view / unpack —— 不要账号打开归档 —— 同理没有抬版本号：纯新增、不碰服务端的协议。）
// v20：push 自动带上目录上次 pull / push 记下的版本（.livepage-base.json）作 base_version，别人先发了新版 ⇒ 不发、退出码 3；publish 放行比线上旧的待发布版要 --force。
export const CLI_VERSION = 20;

// ── 导出归档等名额（429 archive_at_capacity）时，两次去问之间等多久（毫秒）：服务端 Retry-After 说的秒数（夹在 1–120，读不出按 30），
//    再加 0–25% 的随机量 —— 一起被挡下的几个人不会同一刻回来抢同一个名额。只往上加、从不往下减：问得不会比服务端说的更勤
//    （30 秒 ⇒ 每分钟至多 2 次，远低于每个工作区每分钟 10 次的限频；被挡下的这几次也算进那个限频）。
export const EXPORT_CAPACITY_WAIT_S = 3600;
export const exportCapacityWaitMs = (retryAfter, rand = Math.random()) => {
  const base = Math.min(120, Math.max(1, Number(retryAfter) || 30));
  return Math.round(base * 1000 * (1 + 0.25 * Math.min(1, Math.max(0, rand))));
};

// ── 底稿记录（v20）：目录上次 pull 下来 / push 上去的是这一页的哪一版。下次 push 同一页时作 base_version 发给服务端，
//    线上（含待发布）已经不是这一版 ⇒ 服务端 409 conflict，不发 —— 两个 Agent 改同一页不再静默互相覆盖。
//    点开头 ⇒ walk 不上传它；目录被清空重建（定时任务从零生成）就没有这个文件 ⇒ 与以前一样不带基准。只对目录生效，单个文件不记。
export const BASE_STATE_FILE = ".livepage-base.json";
export const readBaseState = (dir) => {
  try {
    const j = JSON.parse(readFileSync(join(dir, BASE_STATE_FILE), "utf8"));
    return j && typeof j === "object" && typeof j.proposal === "string" && typeof j.version_id === "string" ? j : null;
  } catch { return null; }
};
export const writeBaseState = (dir, state) => {
  try { writeFileSync(join(dir, BASE_STATE_FILE), JSON.stringify({ ...state, at: new Date().toISOString() }, null, 2) + "\n"); }
  catch (e) { console.warn(`  ! 没能写 ${BASE_STATE_FILE}（${e.message}）：下次 push 不会自动比对线上版本`); }
};

// ── export：核对一份下载好的归档 .lpz（格式 livepage-archive/v1，docs/lpz-format.md）──────────────────
// 文件尾的 zip 注释钉住 manifest.json 的 sha256，manifest.json 再列其余每个文件的大小与 sha256：下载断在半路、中途被改都认得出。
// 一次只读一个文件、流式解压，不把整份归档读进内存。回 manifest；任何一处对不上就抛错（message 说哪一处）。
// 读的一侧（条目名 / 重名 / 条目数 / 解压上限这些闸）在下面的 openLpzFile：`verify` / `view` / `unpack` 与这里用的是同一个读者。
export const verifyLpzFile = async (file) => {
  const ar = openLpzFile(file);
  try { await ar.verify(); return ar.manifest; } finally { ar.close(); }
};
let versionWarned = false;

// ── serve：本地起一个与内容域同规则的小服务器────────────────────────────
// 让 Agent 发之前在自己电脑上先看线上效果：静态文件原样；HTML 带与线上**逐字相同**的 CSP，并加线上那一行 `/_space/sdk.js`（本地版）。
// 本地运行时（docs/local-runtime.md）：页面够得着的数据接口（`./_data/…` 与 SDK 的 `space.data.*` / `viewer` / `me`）按线上
// data/service.ts 的同一套规则在本地真做 —— 底表读 `_data/<表>.json`，写回的行、修订号、上传的图记在目录里的 `.space/`；
// 离不开线上的（订阅、推送、转发、定位、页面 AI、阅读统计）照线上「不可用」的形状回，埋点打到控制台。
// 零依赖（node:http）、不要 token；deck / PDF 引擎文件联网取一次后缓存在本机，`--offline` 绝不联网。
//
// ★ 下面三个常量是 `src/viewer/serve.ts` 的 `contentHtmlCsp`、`src/viewer/sandbox.ts` 的 `CONTENT_PACKAGE_SANDBOX`、
//   `src/data/tables.ts` 的 `TABLE_NAME` 的**抄本** —— 本文件是单文件分发（curl 下来就能跑），import 不了服务端 TS。
//   `src/viewer/local-serve.test.ts` 逐字断言两边相等：线上改了 CSP 而这里没跟，当场红（这正是「本地什么样线上就什么样」的底）。
export const SERVE_SANDBOX = "allow-scripts allow-popups allow-forms allow-popups-to-escape-sandbox allow-downloads allow-same-origin allow-modals allow-top-navigation-by-user-activation allow-pointer-lock allow-orientation-lock allow-presentation";
export const serveHtmlCsp = (entryOrigin) =>
  `sandbox ${SERVE_SANDBOX}; default-src 'self' https: data: blob:; script-src 'self' https: blob: 'unsafe-inline' 'unsafe-eval'; worker-src 'self' https: blob:; style-src 'self' https: 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self' https: data:; media-src 'self' https: data: blob:; connect-src 'self' https: wss: data: blob:; frame-src 'self' https:; frame-ancestors 'self' ${entryOrigin}; form-action 'self' https:; base-uri 'self'`;
export const SERVE_TABLE_NAME = /^[a-z][a-z0-9_]{0,63}$/;

// 服务端的纯函数（查询 / 可见列 / 写回规整 / 表单校验 / 角色闸）：本文件是单文件分发、没有打包这一步，import 不了 `src/` ——
// 下面这一段由 `scripts/gen-local-runtime.mjs` 从 `src/data/*.ts` 按名字摘出来、去掉类型后原样放进来（i18n 换成中文原文）。
// 不是手抄：`src/viewer/local-serve.test.ts` 每次单测重新生成一遍并逐字比对，源头改了而这里没跟，当场红。
// >>> generated:local-runtime-pure（scripts/gen-local-runtime.mjs 生成，别手改：改 src/ 里的源头后重跑 --write）>>>
const LOCAL_PURE = (() => {
const message = (s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(v, k) ? String(v[k] ?? "") : m));
const tr = (s) => s;
// archive/format.ts
const m_archive_format = (() => {
const LPZ_FORMAT = "livepage-archive/v1";
const LPZ_EXT = ".lpz";
const LPZ_MIME = "application/vnd.livepage.archive+zip";
const LPZ_COMMENT_PREFIX = `${LPZ_FORMAT} manifest-sha256=`;
const manifestShaOfComment = (comment) => {
    const m = /^livepage-archive\/v1 manifest-sha256=([a-f0-9]{64})$/.exec(comment.trim());
    return m ? m[1] : null;
};
const LPZ_LIMITS = {
    maxPages: 500,
    maxVersions: 5000,
    maxEntries: 20_000,
    maxBytes: 2 * 1024 * 1024 * 1024,
    maxDirectoryBytes: 32 * 1024 * 1024,
    maxTotalBytes: 2 * 1024 * 1024 * 1024 + 64 * 1024 * 1024,
    maxJsonBytes: 64 * 1024 * 1024,
    maxLineBytes: 4 * 1024 * 1024,
    maxJsonDepth: 64,
};
const LPZ_MAX_PATH_BYTES = 1024;
const LPZ_PATHS = {
    manifest: "manifest.json",
    workspace: "workspace.json",
    folder: "folder.json",
    pageDir: (pageId) => `pages/${pageId}/`,
    page: (pageId) => `pages/${pageId}/page.json`,
    versionDir: (pageId, versionId) => `pages/${pageId}/versions/${versionId}/`,
    version: (pageId, versionId) => `pages/${pageId}/versions/${versionId}/version.json`,
    versionFile: (pageId, versionId, path) => `pages/${pageId}/versions/${versionId}/files/${path}`,
    table: (pageId, table) => `pages/${pageId}/data/${table}.ndjson`,
    tableRows: (pageId, table) => `pages/${pageId}/data/${table}.rows.ndjson`,
    feedback: (pageId) => `pages/${pageId}/feedback.ndjson`,
    readerFiles: (pageId) => `pages/${pageId}/files.ndjson`,
    readerFile: (pageId, fileId, thumb = false) => `pages/${pageId}/files/${fileId}${thumb ? ".thumb" : ""}.jpg`,
};
const utf8 = new TextEncoder();
const safeEntryPath = (p) => typeof p === "string" && p.length > 0 && p.length <= LPZ_MAX_PATH_BYTES && utf8.encode(p).length <= LPZ_MAX_PATH_BYTES && !p.startsWith("/") && !p.endsWith("/") &&
    !/[\\\x00-\x1f\x7f]/.test(p) && p.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
const jsonDeeperThan = (v, max) => {
    if (!v || typeof v !== "object")
        return false;
    const stack = [{ v, depth: 1 }];
    while (stack.length) {
        const top = stack.pop();
        if (top.depth > max)
            return true;
        for (const x of Array.isArray(top.v) ? top.v : Object.values(top.v))
            if (x && typeof x === "object")
                stack.push({ v: x, depth: top.depth + 1 });
    }
    return false;
};
return { LPZ_COMMENT_PREFIX, LPZ_EXT, LPZ_FORMAT, LPZ_LIMITS, LPZ_MAX_PATH_BYTES, LPZ_MIME, LPZ_PATHS, jsonDeeperThan, manifestShaOfComment, safeEntryPath, utf8 };
})();
// errors.ts
const m_errors = (() => {
class ServiceError extends Error {
    code;
    status;
    fix;
    issues;
    detail;
    constructor(code, message, status = 400, fix, issues, detail) {
        super(message);
        this.code = code;
        this.status = status;
        this.fix = fix;
        this.issues = issues;
        this.detail = detail;
    }
}
return { ServiceError };
})();
// members/roles.ts
const m_members_roles = (() => {
const RANK = { viewer: 0, editor: 1, owner: 2 };
const ROLE_NAME = { owner: "负责人", editor: "协作者", viewer: "只读" };
return { RANK, ROLE_NAME };
})();
// data/append-role.ts
const m_data_append_role = (() => {
const { ServiceError } = m_errors;
const { RANK, ROLE_NAME } = m_members_roles;
const NEED = { member: "viewer", editor: "editor", owner: "owner" };
const effectiveAppendRole = (t) => t.membersOnly ? t.appendRole ?? "member" : "member";
const appendRoleAllows = (t, role) => {
    const need = effectiveAppendRole(t);
    if (need === "member")
        return true;
    return !!role && RANK[role] >= RANK[NEED[need]];
};
const roleRequired = (name, need, role) => {
    const label = tr(ROLE_NAME[NEED[need]]);
    return new ServiceError("role_required", need === "owner" ? message("这张表只有{role}能提交", { role: label }) : message("这张表只有{role}及以上能提交", { role: label }), 403, message("表「{name}」的 append_role={need}：要{role}才能写，当前是{current}。请工作区负责人在成员页调整角色，或用 set_data 传 append_role 放宽", { name, need, role: label, current: role ? tr(ROLE_NAME[role]) : tr("非成员") }), [{ code: "role_required", message: need }]);
};
const assertRowEditRole = (t, role) => {
    if (!appendRoleAllows(t, role))
        throw roleRequired(t.name, effectiveAppendRole(t), role);
};
return { NEED, appendRoleAllows, assertRowEditRole, effectiveAppendRole, roleRequired };
})();
// data/files.ts
const m_data_files = (() => {
const FILE_LIMITS = {
    rawBytes: 7 * 1024 * 1024,
    inputPixels: 64_000_000,
    side: 1600,
    thumbSide: 400,
    perDevicePerHour: 60,
    perTablePerHour: 1200,
};
return { FILE_LIMITS };
})();
// data/notify-email.ts
const m_data_notify_email = (() => {
const EMAIL = /^[^\s@<>()[\]",;:\\]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,63}$/;
const isEmail = (s) => s.length <= 254 && EMAIL.test(s);
return { EMAIL, isEmail };
})();
// data/tables.ts
const m_data_tables = (() => {
const MAX_COLUMNS = 64;
const MAX_ROWS = 10000;
const MAX_COLUMN_NAME = 64;
const MAX_CELL_CHARS = 4000;
const APPEND_LIMITS = {
    rowsPerTable: 5000,
    memberRowsPerTable: 20000,
    rowChars: 2000,
    cellChars: 500,
    memberCellChars: MAX_CELL_CHARS,
    memberRowChars: 16000,
    tableChars: 5000 * 2000,
    perTablePerHour: 600,
    perDevicePerHour: 30,
    memberPerHour: 500,
    memberPerTablePerHour: 3000,
};
const APPEND_WINDOW_S = 3600;
const appendWindowOf = (at) => {
    const bucket = Math.floor(at.getTime() / 1000 / APPEND_WINDOW_S);
    return { bucket, resetsAt: new Date((bucket + 1) * APPEND_WINDOW_S * 1000) };
};
const appendHourlyLimitOf = (who) => who === "member" ? { perHour: APPEND_LIMITS.memberPerHour, perTablePerHour: APPEND_LIMITS.memberPerTablePerHour } : { perHour: APPEND_LIMITS.perDevicePerHour, perTablePerHour: APPEND_LIMITS.perTablePerHour };
const VIA_KEY = "_via", AGENT_KEY = "_agent", EDITED_VIA_KEY = "_edited_via", EDITED_AGENT_KEY = "_edited_agent";
const WRITER_KEY = "_writer", EDITED_WRITER_KEY = "_edited_writer";
const SERVER_ROW_KEYS = new Set([VIA_KEY, AGENT_KEY, WRITER_KEY, EDITED_VIA_KEY, EDITED_AGENT_KEY, EDITED_WRITER_KEY]);
const VISITOR_CHAR_LIMITS = { cellChars: APPEND_LIMITS.cellChars, rowChars: APPEND_LIMITS.rowChars };
const MEMBER_CHAR_LIMITS = { cellChars: APPEND_LIMITS.memberCellChars, rowChars: APPEND_LIMITS.memberRowChars };
const normalizeAppendRow = (columns, input, notText, lim = VISITOR_CHAR_LIMITS) => {
    if (!input || typeof input !== "object" || Array.isArray(input))
        return { issues: [{ code: "row_not_object", message: tr("提交的内容不是一行数据"), fix: tr("row 传一个对象：键是列名，值是那一格") }] };
    const src = input;
    const issues = [];
    const row = {};
    let chars = 0, filled = 0;
    const texts = [];
    for (const c of columns) {
        if (SERVER_ROW_KEYS.has(c))
            continue;
        const v = src[c];
        if (v === null || v === undefined || v === "") {
            row[c] = v === "" ? "" : null;
            continue;
        }
        if (typeof v === "number") {
            if (!Number.isFinite(v)) {
                issues.push({ code: "cell_invalid", message: message("「{col}」不是有限数字", { col: c }) });
                continue;
            }
            row[c] = v;
            filled++;
            continue;
        }
        if (typeof v === "boolean") {
            row[c] = v;
            filled++;
            continue;
        }
        if (typeof v === "string") {
            if (v.length > lim.cellChars) {
                issues.push({ code: "cell_too_long", message: message("「{col}」超过 {max} 个字", { col: c, max: lim.cellChars }), fix: tr("这一格写短一些") });
                continue;
            }
            row[c] = v;
            chars += v.length;
            if (v.trim()) {
                filled++;
                if (c !== notText)
                    texts.push(v);
            }
            continue;
        }
        issues.push({ code: "cell_not_scalar", message: message("「{col}」是对象或数组", { col: c }), fix: tr("每一格只能是文字、数字、真假或空") });
    }
    if (issues.length)
        return { issues };
    if (!filled)
        return { issues: [{ code: "row_empty", message: tr("提交的内容是空的"), fix: message("至少填一格；这张表的列是 {columns}", { columns: columns.join(", ") }) }] };
    if (chars > lim.rowChars)
        return { issues: [{ code: "row_too_long", message: message("这一行共 {n} 个字，超过 {max} 个字的上限", { n: chars, max: lim.rowChars }), fix: tr("写短一些，或分成几次提交") }] };
    return { ok: { row, chars, text: texts.join("\n") }, issues };
};
const normalizePatch = (columns, input, notText, lim = VISITOR_CHAR_LIMITS) => {
    if (!input || typeof input !== "object" || Array.isArray(input))
        return { issues: [{ code: "row_not_object", message: tr("提交的内容不是一行数据"), fix: tr("row 传一个对象：键是列名，值是那一格") }] };
    const cols = new Set(columns);
    const src = input;
    const issues = [];
    const cells = {};
    const texts = [];
    const ignored = [];
    for (const [c, v] of Object.entries(src)) {
        if (!cols.has(c) || SERVER_ROW_KEYS.has(c)) {
            if (!c.startsWith("_") && ignored.length < 20)
                ignored.push(c);
            continue;
        }
        if (v === null || v === undefined) {
            cells[c] = null;
            continue;
        }
        if (typeof v === "number") {
            if (!Number.isFinite(v)) {
                issues.push({ code: "cell_invalid", message: message("「{col}」不是有限数字", { col: c }) });
                continue;
            }
            cells[c] = v;
            continue;
        }
        if (typeof v === "boolean") {
            cells[c] = v;
            continue;
        }
        if (typeof v === "string") {
            if (v.length > lim.cellChars) {
                issues.push({ code: "cell_too_long", message: message("「{col}」超过 {max} 个字", { col: c, max: lim.cellChars }), fix: tr("这一格写短一些") });
                continue;
            }
            cells[c] = v;
            if (v.trim() && c !== notText)
                texts.push(v);
            continue;
        }
        issues.push({ code: "cell_not_scalar", message: message("「{col}」是对象或数组", { col: c }), fix: tr("每一格只能是文字、数字、真假或空") });
    }
    if (issues.length)
        return { issues };
    return { ok: { cells, text: texts.join("\n"), ignored }, issues };
};
const rowChars = (columns, row) => columns.reduce((n, c) => n + (typeof row[c] === "string" ? row[c].length : 0), 0);
const columnIssue = (col, index) => {
    if (!col.trim())
        return { code: "column_empty", message: message("第 {n} 列没有列名", { n: index + 1 }), fix: tr("每一列都要有列名（CSV 第一行是列名）") };
    if (col.length > MAX_COLUMN_NAME)
        return { code: "column_too_long", message: message("列名「{col}」超过 {max} 个字符", { col: col.slice(0, 20), max: MAX_COLUMN_NAME }) };
    if (/[\u0000-\u001f\u007f]/.test(col))
        return { code: "column_invalid", message: message("列名「{col}」含有控制字符", { col: col.slice(0, 20) }) };
    return null;
};
const cellOf = (v, path, issues) => {
    if (v === null || v === undefined)
        return null;
    if (typeof v === "number") {
        if (!Number.isFinite(v)) {
            issues.push({ code: "cell_invalid", message: message("{path} 不是有限数字", { path }) });
            return null;
        }
        return v;
    }
    if (typeof v === "boolean")
        return v;
    if (typeof v === "string") {
        if (v.length > MAX_CELL_CHARS)
            issues.push({ code: "cell_too_long", message: message("{path} 超过 {max} 个字符", { path, max: MAX_CELL_CHARS }), fix: tr("长文本放进页面，不放进数据表") });
        return v.slice(0, MAX_CELL_CHARS);
    }
    issues.push({ code: "cell_not_scalar", message: message("{path} 是对象或数组", { path }), fix: tr("每一格只能是文字、数字、真假或空；嵌套结构请先摊平") });
    return null;
};
const normalize = (columnsIn, rowsIn, maxRows = MAX_ROWS) => {
    const issues = [];
    const columns = columnsIn.map((c) => String(c).trim());
    if (!columns.length)
        issues.push({ code: "no_columns", message: tr("这张表没有列"), fix: tr("至少要有一列（CSV 第一行是列名）") });
    if (columns.length > MAX_COLUMNS)
        issues.push({ code: "too_many_columns", message: message("列数 {n} 超过 {max}", { n: columns.length, max: MAX_COLUMNS }) });
    const seen = new Set();
    columns.forEach((c, i) => {
        const bad = columnIssue(c, i);
        if (bad)
            issues.push(bad);
        else if (seen.has(c))
            issues.push({ code: "column_duplicate", message: message("列名「{col}」重复", { col: c }), fix: tr("列名不能重复") });
        seen.add(c);
    });
    if (rowsIn.length > maxRows)
        issues.push({ code: "too_many_rows", message: message("行数 {n} 超过 {max}", { n: rowsIn.length, max: maxRows }), fix: tr("拆成几张表，或只保留页面要用的那部分") });
    if (issues.length)
        return { issues };
    const rows = rowsIn.map((r, i) => {
        const out = {};
        for (const c of columns)
            out[c] = cellOf(r[c], message("第 {n} 行「{col}」", { n: i + 1, col: c }), issues);
        return out;
    });
    if (issues.length > 20)
        issues.length = 20;
    if (issues.length)
        return { issues };
    const bytes = Buffer.byteLength(JSON.stringify({ columns, rows }), "utf8");
    return { table: { columns, rows, bytes }, issues };
};
const fromJson = (input, columnsIn, maxRows = MAX_ROWS) => {
    let rows = input;
    let columns = columnsIn;
    if (input && typeof input === "object" && !Array.isArray(input) && Array.isArray(input.rows)) {
        rows = input.rows;
        columns ??= input.columns;
    }
    if (!Array.isArray(rows))
        return { issues: [{ code: "rows_not_array", message: tr("rows 不是数组"), fix: tr("传一个对象数组：每个对象是一行，键是列名") }] };
    const objs = [];
    for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (!r || typeof r !== "object" || Array.isArray(r))
            return { issues: [{ code: "row_not_object", message: message("第 {n} 行不是对象", { n: i + 1 }), fix: tr("每一行写成一个对象：键是列名，值是那一格") }] };
        objs.push(r);
    }
    if (columns !== undefined && (!Array.isArray(columns) || columns.some((c) => typeof c !== "string")))
        return { issues: [{ code: "columns_invalid", message: tr("columns 不是字符串数组") }] };
    const cols = Array.isArray(columns) ? columns : [...new Set(objs.flatMap((o) => Object.keys(o)))];
    return normalize(cols, objs, maxRows);
};
return { AGENT_KEY, APPEND_LIMITS, APPEND_WINDOW_S, EDITED_AGENT_KEY, EDITED_VIA_KEY, EDITED_WRITER_KEY, MAX_CELL_CHARS, MAX_COLUMNS, MAX_COLUMN_NAME, MAX_ROWS, MEMBER_CHAR_LIMITS, SERVER_ROW_KEYS, VIA_KEY, VISITOR_CHAR_LIMITS, WRITER_KEY, appendHourlyLimitOf, appendWindowOf, cellOf, columnIssue, fromJson, normalize, normalizeAppendRow, normalizePatch, rowChars };
})();
// data/form.ts
const m_data_form = (() => {
const { isEmail } = m_data_notify_email;
const { APPEND_LIMITS } = m_data_tables;
const LOCATE_TICKET = /^lt_[A-Za-z0-9_-]{22}$/;
const PRIVATE_BY_DEFAULT = new Set(["phone", "email"]);
const privateFieldsOf = (schema) => (schema?.fields ?? []).filter((f) => PRIVATE_BY_DEFAULT.has(f.type) && f.visibility !== "all");
const IMAGE_SEP = ",";
const FILE_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const FORM_LIMITS = {
    fields: 20,
    label: 40,
    title: 40,
    options: 50,
    option: 40,
    textDefault: 200,
    textareaDefault: APPEND_LIMITS.cellChars,
    numberAbs: 1_000_000_000,
    images: 9,
    qty: 9999,
    unitPriceCents: 100_000_000,
};
const MULTI_SEP = "、";
const PHONE = /^1[3-9]\d{9}$/;
const issue = (code, msg, fix) => (fix ? { code, message: msg, fix } : { code, message: msg });
const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const empty = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
const validateSubmission = (schema, amount, input) => {
    if (!isPlainObject(input))
        return { issues: [issue("row_not_object", tr("提交的内容不是一行数据"), tr("row 传一个对象：键是字段 key，值是填的内容"))] };
    const issues = [];
    const row = {};
    for (const f of schema.fields) {
        const v = input[f.key];
        if (empty(v)) {
            if (f.required)
                issues.push(issue("field_required", message("请填写「{label}」", { label: f.label }), message("字段 {key} 必填", { key: f.key })));
            else
                row[f.key] = null;
            continue;
        }
        switch (f.type) {
            case "text":
            case "textarea": {
                const s = typeof v === "string" ? v.trim() : typeof v === "number" || typeof v === "boolean" ? String(v) : null;
                if (s === null) {
                    issues.push(issue("field_invalid", message("「{label}」填的内容不对", { label: f.label }), message("字段 {key} 要是文字", { key: f.key })));
                    break;
                }
                const max = f.max ?? (f.type === "text" ? FORM_LIMITS.textDefault : FORM_LIMITS.textareaDefault);
                if (s.length > max) {
                    issues.push(issue("field_too_long", message("「{label}」超过 {max} 个字", { label: f.label, max }), tr("这一格写短一些")));
                    break;
                }
                if (!s) {
                    if (f.required)
                        issues.push(issue("field_required", message("请填写「{label}」", { label: f.label })));
                    else
                        row[f.key] = null;
                    break;
                }
                row[f.key] = s;
                break;
            }
            case "select": {
                const s = typeof v === "string" ? v.trim() : null;
                if (s === null || !f.options.includes(s)) {
                    issues.push(issue("field_option", message("「{label}」请从给定的选项里选", { label: f.label }), message("字段 {key} 的值要是 options 之一", { key: f.key })));
                    break;
                }
                row[f.key] = s;
                break;
            }
            case "multiselect": {
                const arr = Array.isArray(v) ? v : typeof v === "string" ? v.split(MULTI_SEP) : null;
                if (!arr) {
                    issues.push(issue("field_option", message("「{label}」请从给定的选项里选", { label: f.label }), message("字段 {key} 传选项数组", { key: f.key })));
                    break;
                }
                const picked = [];
                let bad = false;
                for (const o of arr) {
                    const s = typeof o === "string" ? o.trim() : "";
                    if (!s)
                        continue;
                    if (!f.options.includes(s)) {
                        bad = true;
                        break;
                    }
                    if (!picked.includes(s))
                        picked.push(s);
                }
                if (bad) {
                    issues.push(issue("field_option", message("「{label}」请从给定的选项里选", { label: f.label }), message("字段 {key} 的每一项都要是 options 之一", { key: f.key })));
                    break;
                }
                if (!picked.length) {
                    if (f.required)
                        issues.push(issue("field_required", message("请填写「{label}」", { label: f.label })));
                    else
                        row[f.key] = null;
                    break;
                }
                row[f.key] = picked.join(MULTI_SEP);
                break;
            }
            case "number": {
                const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
                if (!Number.isFinite(n) || Math.abs(n) > FORM_LIMITS.numberAbs) {
                    issues.push(issue("field_number", message("「{label}」要填数字", { label: f.label }), message("字段 {key} 要是有限数字", { key: f.key })));
                    break;
                }
                if (f.min !== undefined && n < f.min) {
                    issues.push(issue("field_number", message("「{label}」不能小于 {min}", { label: f.label, min: f.min })));
                    break;
                }
                if (f.max !== undefined && n > f.max) {
                    issues.push(issue("field_number", message("「{label}」不能大于 {max}", { label: f.label, max: f.max })));
                    break;
                }
                row[f.key] = n;
                break;
            }
            case "phone": {
                const s = typeof v === "string" || typeof v === "number" ? String(v).replace(/[\s-]/g, "") : "";
                if (!PHONE.test(s)) {
                    issues.push(issue("field_phone", message("「{label}」要是 11 位手机号", { label: f.label }), message("字段 {key} 要是 1 开头的 11 位数字", { key: f.key })));
                    break;
                }
                row[f.key] = s;
                break;
            }
            case "audio":
            case "video":
            case "image": {
                const arr = Array.isArray(v) ? v : typeof v === "string" ? v.split(IMAGE_SEP) : null;
                const ids = arr ? [...new Set(arr.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean))] : [];
                const max = f.type === "image" ? f.max ?? 1 : 1;
                if (f.type !== "image" && (!arr || ids.length > 1 || ids.some((x) => !FILE_ID.test(x)))) {
                    issues.push(issue("field_media", message("「{label}」的文件没有传上来，请重新上传", { label: f.label }), message("字段 {key} 传上传口回的 file_id（一格一个）", { key: f.key })));
                    break;
                }
                if (!arr || ids.some((x) => !FILE_ID.test(x))) {
                    issues.push(issue("field_image", message("「{label}」的图片没有传上来，请重新选图", { label: f.label }), message("字段 {key} 传上传口回的图片 id 数组", { key: f.key })));
                    break;
                }
                if (!ids.length) {
                    if (f.required)
                        issues.push(issue("field_required", message("请填写「{label}」", { label: f.label })));
                    else
                        row[f.key] = null;
                    break;
                }
                if (ids.length > max) {
                    issues.push(issue("field_image", message("「{label}」最多 {max} 张图", { label: f.label, max }), tr("少选几张")));
                    break;
                }
                row[f.key] = ids.join(IMAGE_SEP);
                break;
            }
            case "location": {
                const t = typeof v === "string" ? v.trim() : "";
                if (!LOCATE_TICKET.test(t)) {
                    issues.push(issue("field_location", message("「{label}」还没定位，请先点「到了，打卡」", { label: f.label }), message("字段 {key} 传 space.location() 回的 ticket", { key: f.key })));
                    break;
                }
                row[f.key] = t;
                break;
            }
            case "email": {
                const s = typeof v === "string" ? v.trim().toLowerCase() : "";
                if (!isEmail(s)) {
                    issues.push(issue("field_email", message("「{label}」要是邮箱地址", { label: f.label }), message("字段 {key} 要是 name@example.com 这样的邮箱", { key: f.key })));
                    break;
                }
                row[f.key] = s;
                break;
            }
        }
    }
    let qty = 1;
    let amountCents = null;
    if (amount) {
        if (amount.qty_field) {
            const q = row[amount.qty_field];
            if (typeof q !== "number") {
                const f = schema.fields.find((x) => x.key === amount.qty_field);
                const label = f?.label ?? amount.qty_field;
                if (!issues.some((x) => x.code === "field_required" && x.message.includes(label)))
                    issues.push(issue("field_required", message("请填写「{label}」", { label })));
            }
            else if (!Number.isInteger(q) || q < 1 || q > FORM_LIMITS.qty) {
                const f = schema.fields.find((x) => x.key === amount.qty_field);
                issues.push(issue("field_number", message("「{label}」要是 1–{max} 的整数", { label: f?.label ?? amount.qty_field, max: FORM_LIMITS.qty })));
            }
            else
                qty = q;
        }
        if (!issues.length)
            amountCents = amount.unit_price_cents * qty;
    }
    if (issues.length)
        return { issues: issues.slice(0, 20) };
    return { ok: { row, qty, amountCents }, issues };
};
const imageIdsOf = (v) => (typeof v === "string" && v ? v.split(IMAGE_SEP).filter((x) => FILE_ID.test(x)) : []);
const imageFieldsOf = (schema) => schema?.fields.filter((f) => f.type === "image") ?? [];
const locationFieldOf = (schema) => schema?.fields.find((f) => f.type === "location") ?? null;
return { FILE_ID, FORM_LIMITS, IMAGE_SEP, LOCATE_TICKET, MULTI_SEP, PHONE, PRIVATE_BY_DEFAULT, empty, imageFieldsOf, imageIdsOf, isPlainObject, issue, locationFieldOf, privateFieldsOf, validateSubmission };
})();
// data/query.ts
const m_data_query = (() => {
const NUM_RE = /^[-+]?(?:[¥$€£]\s*)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?$/;
const DATE_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const DATETIME_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/;
const TRUE_SET = new Set(["true", "是", "yes", "y", "✓", "√"]);
const FALSE_SET = new Set(["false", "否", "no", "n", "✗", "×"]);
const toNumber = (v) => {
    if (typeof v === "number")
        return Number.isFinite(v) ? v : null;
    if (typeof v !== "string")
        return null;
    const s = v.trim();
    if (!s || !NUM_RE.test(s))
        return null;
    const n = Number(s.replace(/[¥$€£,%\s]/g, ""));
    return Number.isFinite(n) ? n : null;
};
const toDateKey = (v) => {
    if (typeof v !== "string")
        return null;
    const s = v.trim();
    let m = DATE_RE.exec(s);
    if (m)
        return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    m = DATETIME_RE.exec(s);
    if (m)
        return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")} ${m[4].padStart(2, "0")}:${m[5]}:${m[6] ?? "00"}`;
    return null;
};
const toBool = (v) => {
    if (typeof v === "boolean")
        return v;
    if (typeof v !== "string")
        return null;
    const s = v.trim().toLowerCase();
    return TRUE_SET.has(s) ? true : FALSE_SET.has(s) ? false : null;
};
const inferTypes = (columns, rows) => {
    const out = {};
    for (const c of columns) {
        let n = 0, int = true, num = true, date = true, dt = true, bool = true;
        const distinct = new Set();
        for (const r of rows) {
            const v = r[c];
            if (v === null || v === undefined || v === "")
                continue;
            n++;
            const x = toNumber(v);
            if (x === null) {
                num = false;
                int = false;
            }
            else if (!Number.isInteger(x))
                int = false;
            const d = toDateKey(v);
            if (d === null) {
                date = false;
                dt = false;
            }
            else if (d.length === 10)
                dt = false;
            else
                date = false;
            if (toBool(v) === null)
                bool = false;
            if (distinct.size <= 20)
                distinct.add(String(v));
        }
        out[c] = !n ? "text"
            : bool && !num ? "bool"
                : int ? "integer"
                    : num ? "number"
                        : date ? "date"
                            : dt ? "datetime"
                                : distinct.size <= 20 && n >= 5 && distinct.size <= n * 0.7 ? "enum"
                                    : "text";
    }
    return out;
};
const keyOf = (v, t) => {
    if (v === null || v === undefined || v === "")
        return null;
    if (t === "integer" || t === "number")
        return toNumber(v);
    if (t === "date" || t === "datetime")
        return toDateKey(v);
    if (t === "bool") {
        const b = toBool(v);
        return b === null ? null : b ? 1 : 0;
    }
    return String(v);
};
const cmp = (a, b) => {
    if (a === b)
        return 0;
    if (a === null)
        return 1;
    if (b === null)
        return -1;
    return a < b ? -1 : 1;
};
const QUERY_OPS = ["=", "!=", ">", ">=", "<", "<=", "contains", "in"];
const AGG_FNS = ["count", "sum", "avg", "min", "max", "distinct"];
const QUERY_MAX_LIMIT = 500;
const QUERY_DEFAULT_LIMIT = 100;
class QueryError extends Error {
    code;
    fix;
    constructor(code, message, fix) {
        super(message);
        this.code = code;
        this.fix = fix;
    }
}
const parseQuery = (raw, columns) => {
    const bad = (m, fix) => new QueryError("query_invalid", m, fix);
    let q = raw;
    if (typeof raw === "string") {
        try {
            q = raw ? JSON.parse(raw) : {};
        }
        catch {
            throw bad(tr("q 不是合法的 JSON"));
        }
    }
    if (q === undefined || q === null)
        q = {};
    if (typeof q !== "object" || Array.isArray(q))
        throw bad(tr("q 要是一个对象"), tr("例如 {\"where\":[[\"门店\",\"=\",\"南山\"]],\"group\":[\"日期\"],\"agg\":{\"金额\":[\"sum\",\"金额\"]}}"));
    const o = q;
    const cols = new Set(columns);
    const col = (c, where) => {
        if (typeof c !== "string" || !cols.has(c))
            throw bad(message("{where} 里的列「{col}」不在表里", { where, col: String(c).slice(0, 40) }), message("这张表的列是：{list}", { list: columns.join("、") }));
        return c;
    };
    const out = {};
    if (o.where !== undefined) {
        if (!Array.isArray(o.where) || o.where.length > 20)
            throw bad(tr("where 要是最多 20 条 [列, 运算, 值]"));
        out.where = o.where.map((w) => {
            if (!Array.isArray(w) || w.length !== 3)
                throw bad(tr("where 的每一条写成 [列, 运算, 值]"));
            if (!QUERY_OPS.includes(String(w[1])))
                throw bad(message("不认识的运算「{op}」", { op: String(w[1]).slice(0, 12) }), message("可以用：{list}", { list: QUERY_OPS.join(" ") }));
            if (w[1] === "in" && (!Array.isArray(w[2]) || w[2].length > 200))
                throw bad(tr("in 的值要是最多 200 个的数组"));
            return [col(w[0], "where"), w[1], w[2]];
        });
    }
    if (o.limit !== undefined) {
        const n = Number(o.limit);
        if (!Number.isInteger(n) || n < 1 || n > QUERY_MAX_LIMIT)
            throw bad(message("limit 要在 1–{max} 之间", { max: QUERY_MAX_LIMIT }));
        out.limit = n;
    }
    if (o.offset !== undefined) {
        const n = Number(o.offset);
        if (!Number.isInteger(n) || n < 0)
            throw bad(tr("offset 要是不小于 0 的整数"));
        out.offset = n;
    }
    if (o.group !== undefined) {
        if (!Array.isArray(o.group) || o.group.length > 5)
            throw bad(tr("group 最多 5 列"));
        out.group = o.group.map((g) => col(g, "group"));
    }
    if (o.agg !== undefined) {
        if (!o.agg || typeof o.agg !== "object" || Array.isArray(o.agg) || Object.keys(o.agg).length > 20)
            throw bad(tr("agg 要是最多 20 项的 {别名: [函数, 列]}"));
        out.agg = {};
        for (const [alias, spec] of Object.entries(o.agg)) {
            if (!alias || alias.length > 64)
                throw bad(tr("agg 的别名要是 1–64 个字"));
            if (!Array.isArray(spec) || !AGG_FNS.includes(String(spec[0])))
                throw bad(message("agg「{alias}」写成 [函数, 列]，函数是 {list}", { alias: alias.slice(0, 20), list: AGG_FNS.join(" ") }));
            const fn = spec[0];
            if (fn !== "count" && spec[1] === undefined)
                throw bad(message("agg「{alias}」的 {fn} 要指定列", { alias: alias.slice(0, 20), fn }));
            out.agg[alias] = spec[1] === undefined ? [fn] : [fn, col(spec[1], "agg")];
        }
    }
    const sortCol = (c) => (out.agg && typeof c === "string" && c in out.agg ? c : col(c, "sort"));
    if (o.sort !== undefined) {
        const list = typeof o.sort === "string" ? [o.sort] : o.sort;
        if (!Array.isArray(list) || list.length > 5)
            throw bad(tr("sort 最多 5 列"));
        out.sort = list.map((s) => {
            if (typeof s === "string")
                return s.startsWith("-") ? [sortCol(s.slice(1)), "desc"] : [sortCol(s), "asc"];
            if (Array.isArray(s) && (s[1] === "asc" || s[1] === "desc"))
                return [sortCol(s[0]), s[1]];
            throw bad(tr("sort 写成 \"列\" / \"-列\" 或 [列, \"asc\"|\"desc\"]"));
        });
    }
    if (out.group && !out.agg)
        throw bad(tr("有 group 就要有 agg"), tr("例如 {\"group\":[\"门店\"],\"agg\":{\"n\":[\"count\"]}}"));
    if (o.select !== undefined) {
        if (!Array.isArray(o.select) || !o.select.length || o.select.length > 64)
            throw bad(tr("select 要是 1–64 个列名的数组"), tr("例如 {\"select\":[\"工单号\",\"交期\"],\"limit\":200}"));
        if (out.agg)
            throw bad(tr("select 只用于明细查询，不能与 agg 同用"), tr("汇总查询的列由 group 与 agg 决定"));
        out.select = [...new Set(o.select.map((c) => col(c, "select")))];
    }
    return out;
};
const visibleColumns = (columns, expose, member) => member || !expose || expose === "rows" || expose === "aggregate" ? [...columns] : columns.filter((c) => expose.columns.includes(c));
const assertQueryAllowed = (q, columns, expose, groupCols, member) => {
    if (member || !expose || expose === "rows")
        return;
    const used = [...(q.select ?? []), ...(q.where ?? []).map((w) => w[0]), ...(q.sort ?? []).map((s) => s[0]).filter((c) => !q.agg || !(c in q.agg)), ...(q.group ?? []), ...Object.values(q.agg ?? {}).flatMap((a) => (a[1] ? [a[1]] : []))];
    if (expose === "aggregate") {
        if (!q.agg)
            throw new QueryError("aggregate_only", tr("这张表对读者只给汇总，不给明细"), tr("查询要带 agg（count / sum / avg / min / max / distinct）"));
        const allowed = new Set(groupCols ?? []);
        const keyCols = [...(q.where ?? []).map((w) => w[0]), ...(q.group ?? [])];
        const bad = keyCols.find((c) => !allowed.has(c));
        if (bad)
            throw new QueryError("aggregate_only", message("这张表对读者不能按「{col}」分组或筛选", { col: bad }), allowed.size ? message("可以用的列：{list}", { list: [...allowed].join("、") }) : tr("这张表对读者只给总计，不能分组或筛选"));
        return;
    }
    const vis = new Set(visibleColumns(columns, expose, false));
    const hidden = used.find((c) => !vis.has(c));
    if (hidden)
        throw new QueryError("column_hidden", message("这张表对读者不给「{col}」这一列", { col: hidden }), message("可以用的列：{list}", { list: [...vis].join("、") }));
};
const matches = (row, where, types) => {
    for (const [c, op, val] of where) {
        const t = types[c] ?? "text";
        const a = keyOf(row[c] ?? null, t);
        if (op === "contains") {
            if (!String(row[c] ?? "").includes(String(val ?? "")))
                return false;
            continue;
        }
        if (op === "in") {
            const set = val.map((x) => keyOf(x, t));
            if (!set.some((b) => cmp(a, b) === 0))
                return false;
            continue;
        }
        const b = keyOf((val ?? null), t);
        const r = cmp(a, b);
        if (op === "=" && r !== 0)
            return false;
        if (op === "!=" && r === 0)
            return false;
        if (a === null || b === null) {
            if (op !== "=" && op !== "!=")
                return false;
            continue;
        }
        if (op === ">" && !(r > 0))
            return false;
        if (op === ">=" && !(r >= 0))
            return false;
        if (op === "<" && !(r < 0))
            return false;
        if (op === "<=" && !(r <= 0))
            return false;
    }
    return true;
};
const round = (n) => Math.round(n * 1e6) / 1e6;
const runQuery = (allColumns, rows, q, visible, types) => {
    const ty = types ?? inferTypes(allColumns, rows);
    let hit = q.where?.length ? rows.filter((r) => matches(r, q.where, ty)) : q.sort?.length ? [...rows] : rows;
    const limit = q.limit ?? QUERY_DEFAULT_LIMIT, offset = q.offset ?? 0;
    const visTypes = Object.fromEntries(visible.map((c) => [c, ty[c] ?? "text"]));
    if (q.agg) {
        const groups = new Map();
        const gcols = q.group ?? [];
        for (const r of hit) {
            const key = gcols.map((c) => r[c] ?? null);
            const k = JSON.stringify(gcols.map((c, i) => keyOf(key[i], ty[c] ?? "text")));
            const g = groups.get(k);
            if (g)
                g.rows.push(r);
            else
                groups.set(k, { key, rows: [r] });
        }
        if (!gcols.length && !groups.size)
            groups.set("[]", { key: [], rows: [] });
        let out = [...groups.values()].map((g) => {
            const row = {};
            gcols.forEach((c, i) => { row[c] = g.key[i] ?? null; });
            for (const [alias, [fn, c]] of Object.entries(q.agg)) {
                if (fn === "count") {
                    row[alias] = c ? g.rows.filter((r) => r[c] !== null && r[c] !== undefined && r[c] !== "").length : g.rows.length;
                    continue;
                }
                if (fn === "distinct") {
                    row[alias] = new Set(g.rows.map((r) => keyOf(r[c] ?? null, ty[c] ?? "text")).filter((x) => x !== null)).size;
                    continue;
                }
                const t = ty[c] ?? "text";
                if (fn === "min" || fn === "max") {
                    let best = null;
                    for (const r of g.rows) {
                        const k = keyOf(r[c] ?? null, t);
                        if (k === null)
                            continue;
                        if (!best || (fn === "min" ? cmp(k, keyOf(best[c] ?? null, t)) < 0 : cmp(k, keyOf(best[c] ?? null, t)) > 0))
                            best = r;
                    }
                    const v = best ? best[c] ?? null : null;
                    row[alias] = (t === "integer" || t === "number") && v !== null ? toNumber(v) : v;
                    continue;
                }
                const nums = g.rows.map((r) => toNumber(r[c] ?? null)).filter((x) => x !== null);
                const sum = nums.reduce((a, b) => a + b, 0);
                row[alias] = fn === "sum" ? round(sum) : nums.length ? round(sum / nums.length) : null;
            }
            return row;
        });
        const total = out.length;
        if (q.sort?.length) {
            const st = (c) => (q.agg[c] ? "number" : ty[c] ?? "text");
            out.sort((a, b) => { for (const [c, d] of q.sort) {
                const r = cmp(keyOf(a[c] ?? null, st(c)), keyOf(b[c] ?? null, st(c)));
                if (r)
                    return d === "desc" ? -r : r;
            } return 0; });
        }
        out = out.slice(offset, offset + limit);
        return { columns: [...gcols, ...Object.keys(q.agg)], rows: out, total, types: visTypes };
    }
    if (q.sort?.length)
        hit.sort((a, b) => { for (const [c, d] of q.sort) {
            const r = cmp(keyOf(a[c] ?? null, ty[c] ?? "text"), keyOf(b[c] ?? null, ty[c] ?? "text"));
            if (r)
                return d === "desc" ? -r : r;
        } return 0; });
    const total = hit.length;
    hit = hit.slice(offset, offset + limit);
    const cols = q.select ? q.select.filter((c) => visible.includes(c)) : [...visible];
    const colTypes = q.select ? Object.fromEntries(cols.map((c) => [c, visTypes[c] ?? "text"])) : visTypes;
    return { columns: cols, rows: hit.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null]))), total, types: colTypes };
};
const parseExpose = (raw, columns) => {
    if (raw === undefined || raw === null || raw === "rows")
        return raw === "rows" ? "rows" : null;
    if (raw === "aggregate")
        return "aggregate";
    if (raw && typeof raw === "object" && !Array.isArray(raw) && Array.isArray(raw.columns)) {
        const cs = raw.columns;
        const missing = cs.find((c) => typeof c !== "string" || !columns.includes(c));
        if (missing !== undefined)
            return new Error(message("expose.columns 里的「{col}」不在表里", { col: String(missing).slice(0, 40) }));
        if (!cs.length)
            return new Error(tr("expose.columns 至少要有一列"));
        return { columns: [...new Set(cs)] };
    }
    return new Error(tr("expose 只能是 \"rows\"、\"aggregate\" 或 {\"columns\": [...]}"));
};
return { AGG_FNS, DATETIME_RE, DATE_RE, FALSE_SET, NUM_RE, QUERY_DEFAULT_LIMIT, QUERY_MAX_LIMIT, QUERY_OPS, QueryError, TRUE_SET, assertQueryAllowed, cmp, inferTypes, keyOf, matches, parseExpose, parseQuery, round, runQuery, toBool, toDateKey, toNumber, visibleColumns };
})();
// data/reader-access.ts
const m_data_reader_access = (() => {
const { QueryError, assertQueryAllowed, inferTypes, parseQuery, runQuery, visibleColumns } = m_data_query;
const rowsForReader = (t, rows, member) => {
    const e = t.expose ?? null;
    if (member || !e || e === "rows")
        return rows;
    if (e === "aggregate")
        throw new QueryError("aggregate_only", tr("这张表对读者只给汇总，不给明细"), tr("页面改用 ./_data/<表>/query?q= 带 agg 取汇总"));
    const keep = new Set(visibleColumns(t.columns, e, false));
    return rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => keep.has(k) || k.startsWith("_"))));
};
const typeCache = new Map();
const typesOf = (t) => {
    const key = `${t.id}:${t.revision}`;
    let ty = typeCache.get(key);
    if (!ty) {
        ty = inferTypes(t.columns, t.rows);
        if (typeCache.size >= 500)
            typeCache.clear();
        typeCache.set(key, ty);
    }
    return ty;
};
const queryForReader = (t, rows, rawQ, member) => {
    const q = parseQuery(rawQ, t.columns);
    assertQueryAllowed(q, t.columns, t.expose ?? null, t.groupCols ?? null, member);
    return runQuery(t.columns, rows, q, visibleColumns(t.columns, t.expose ?? null, member), typesOf(t));
};
const queryErrorStatus = (e) => (e.code === "query_invalid" ? 422 : 403);
return { queryErrorStatus, queryForReader, rowsForReader, typeCache, typesOf };
})();
// data/service.ts
const m_data_service = (() => {
const WITHDRAW_WINDOW_MS = 24 * 3600 * 1000;
return { WITHDRAW_WINDOW_MS };
})();
// viewer/sdk.ts
const m_viewer_sdk = (() => {
const SDK_INJECT_MAX = 5 * 1024 * 1024;
return { SDK_INJECT_MAX };
})();
// viewer/serve.ts
const m_viewer_serve = (() => {
const parseRange = (header, size) => {
    if (!header)
        return null;
    const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
    if (!m)
        return null;
    const [, a, b] = m;
    if (a === "" && b === "")
        return null;
    if (size <= 0)
        return "unsatisfiable";
    let start, end;
    if (a === "") {
        const n = Number(b);
        if (!Number.isFinite(n) || n <= 0)
            return "unsatisfiable";
        start = Math.max(0, size - n);
        end = size - 1;
    }
    else {
        start = Number(a);
        end = b === "" ? size - 1 : Number(b);
        if (!Number.isFinite(start) || !Number.isFinite(end))
            return null;
        if (start >= size)
            return "unsatisfiable";
        end = Math.min(end, size - 1);
    }
    if (end < start)
        return "unsatisfiable";
    return { start, end };
};
const fallbackArtifact = (arts, rel) => {
    const want = rel.toLowerCase();
    const exact = arts.filter((a) => a.path.toLowerCase() === want);
    if (exact.length === 1)
        return exact[0];
    if (exact.length > 1)
        return null;
    const name = want.slice(want.lastIndexOf("/") + 1);
    if (!name)
        return null;
    const byName = arts.filter((a) => a.path.slice(a.path.lastIndexOf("/") + 1).toLowerCase() === name);
    return byName.length === 1 ? byName[0] : null;
};
return { fallbackArtifact, parseRange };
})();
// viewer/service-worker.ts
const m_viewer_service_worker = (() => {
const isServiceWorkerScriptRequest = (header) => header("service-worker") === "script";
const isScriptMime = (mime) => /^(?:text|application)\/(?:javascript|ecmascript|x-javascript)\b/i.test(mime);
const CONTENT_SW_CSP = "default-src 'self' https: data: blob:; script-src 'self' https: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self' https: wss: data: blob:";
const SW_KILL_SCRIPT = `/* LivePage: this version is no longer available here; removing its service worker. */
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) {
  var scope = self.registration.scope;
  e.waitUntil(caches.keys().then(function (names) {
    return Promise.all(names.map(function (n) {
      return caches.open(n).then(function (c) {
        return c.keys().then(function (reqs) {
          return Promise.all(reqs.filter(function (r) { return r.url.indexOf(scope) === 0; }).map(function (r) { return c.delete(r); }));
        });
      });
    }));
  }).catch(function () {}).then(function () { return self.registration.unregister(); }));
});
`;
return { CONTENT_SW_CSP, SW_KILL_SCRIPT, isScriptMime, isServiceWorkerScriptRequest };
})();
return { QueryError: m_data_query.QueryError, parseExpose: m_data_query.parseExpose, visibleColumns: m_data_query.visibleColumns, rowsForReader: m_data_reader_access.rowsForReader, queryForReader: m_data_reader_access.queryForReader, queryErrorStatus: m_data_reader_access.queryErrorStatus, fromJson: m_data_tables.fromJson, normalizeAppendRow: m_data_tables.normalizeAppendRow, normalizePatch: m_data_tables.normalizePatch, VISITOR_CHAR_LIMITS: m_data_tables.VISITOR_CHAR_LIMITS, MEMBER_CHAR_LIMITS: m_data_tables.MEMBER_CHAR_LIMITS, SERVER_ROW_KEYS: m_data_tables.SERVER_ROW_KEYS, appendWindowOf: m_data_tables.appendWindowOf, appendHourlyLimitOf: m_data_tables.appendHourlyLimitOf, rowChars: m_data_tables.rowChars, APPEND_LIMITS: m_data_tables.APPEND_LIMITS, validateSubmission: m_data_form.validateSubmission, imageFieldsOf: m_data_form.imageFieldsOf, privateFieldsOf: m_data_form.privateFieldsOf, locationFieldOf: m_data_form.locationFieldOf, imageIdsOf: m_data_form.imageIdsOf, IMAGE_SEP: m_data_form.IMAGE_SEP, FILE_ID: m_data_form.FILE_ID, FILE_LIMITS: m_data_files.FILE_LIMITS, WITHDRAW_WINDOW_MS: m_data_service.WITHDRAW_WINDOW_MS, assertRowEditRole: m_data_append_role.assertRowEditRole, appendRoleAllows: m_data_append_role.appendRoleAllows, effectiveAppendRole: m_data_append_role.effectiveAppendRole, LPZ_FORMAT: m_archive_format.LPZ_FORMAT, LPZ_EXT: m_archive_format.LPZ_EXT, LPZ_MIME: m_archive_format.LPZ_MIME, LPZ_COMMENT_PREFIX: m_archive_format.LPZ_COMMENT_PREFIX, manifestShaOfComment: m_archive_format.manifestShaOfComment, LPZ_LIMITS: m_archive_format.LPZ_LIMITS, LPZ_PATHS: m_archive_format.LPZ_PATHS, safeEntryPath: m_archive_format.safeEntryPath, jsonDeeperThan: m_archive_format.jsonDeeperThan, fallbackArtifact: m_viewer_serve.fallbackArtifact, parseRange: m_viewer_serve.parseRange, SDK_INJECT_MAX: m_viewer_sdk.SDK_INJECT_MAX, isServiceWorkerScriptRequest: m_viewer_service_worker.isServiceWorkerScriptRequest, isScriptMime: m_viewer_service_worker.isScriptMime, CONTENT_SW_CSP: m_viewer_service_worker.CONTENT_SW_CSP, SW_KILL_SCRIPT: m_viewer_service_worker.SW_KILL_SCRIPT };
})();
const LOCAL_HOSTED = {
 "errors": {
  "append.invalid_table_name": {
   "code": "invalid_table_name",
   "status": 422,
   "message": "表名不合法",
   "fix": null
  },
  "append.table_not_found": {
   "code": "table_not_found",
   "status": 404,
   "message": "这份内容没有这张表",
   "fix": null
  },
  "append.append_closed": {
   "code": "append_closed",
   "status": 403,
   "message": "这张表不接收提交",
   "fix": "表「{name}」的读者写回没有打开；发布者用 set_data 传 append_open=true 打开"
  },
  "append.members_only": {
   "code": "members_only",
   "status": 403,
   "message": "这张表只接收工作区成员的提交",
   "fix": "表「{name}」开着 members_only：只有登录的工作区成员能交；要让访客也能交，用 set_data 传 members_only=false"
  },
  "append.reader_identity_required": {
   "code": "reader_identity_required",
   "status": 403,
   "message": "这张表要用微信身份参与，请先点「用微信身份参与」",
   "fix": "表「{name}」开着 identity=wechat：只收点过授权的读者；页面先调 space.me.request() 让读者授权，或用 set_data 传 identity=wechat_optional"
  },
  "append.vote_value_required": {
   "code": "vote_value_required",
   "status": 422,
   "message": "请先选择要投的一项",
   "fix": "表「{name}」是投票表（per_reader=vote）：提交的行要带 vote_key「{key}」这一格"
  },
  "append.reader_already_submitted": {
   "code": "reader_already_submitted",
   "status": 409,
   "message": "你已经提交过了，这张表每人只能提交一次",
   "fix": null
  },
  "append.reader_already_voted": {
   "code": "reader_already_voted",
   "status": 409,
   "message": "你已经投过这一项了",
   "fix": "同一读者对同一项只能投一次；要改投先撤回自己那一行（DELETE ./_data/表名/row_id）"
  },
  "append.location_ticket_invalid": {
   "code": "location_ticket_invalid",
   "status": 422,
   "message": "定位已失效，请重新点打卡",
   "fix": "定位凭据只能由领它的读者在 10 分钟内用一次；重新调 space.location() 领一张"
  },
  "append.field_image": {
   "code": "field_image",
   "status": 422,
   "message": "「{label}」的图片已失效，请重新选图",
   "fix": "字段 {key} 的图片 id 要是这位读者刚用上传口传到这张表这个字段、还没随别的提交用过的"
  },
  "withdraw.data_row_not_found": {
   "code": "data_row_not_found",
   "status": 404,
   "message": "找不到这一次提交",
   "fix": "只能撤回自己提交的那一行；换设备或清过浏览器数据后撤回不了，请联系发布者"
  },
  "withdraw.withdraw_expired": {
   "code": "withdraw_expired",
   "status": 409,
   "message": "提交超过 24 小时，已经不能自己撤回",
   "fix": "请联系发布者处理这一行"
  },
  "edit.editor_required": {
   "code": "editor_required",
   "status": 403,
   "message": "只有工作区的协作者及以上能直接改这张表",
   "fix": [
    "你是只读成员：请工作区负责人在成员页把你改成协作者",
    "用工作区协作者的账号登录后再改；读者只能往开着写回的表追加自己的一行"
   ]
  },
  "edit.invalid_table_name": {
   "code": "invalid_table_name",
   "status": 422,
   "message": "表名「{name}」不合法",
   "fix": "表名用小写字母开头，只含字母、数字、下划线，最多 64 个字符，例如 items 或 sales_2026"
  },
  "edit.table_not_found": {
   "code": "table_not_found",
   "status": 404,
   "message": "表「{name}」不存在",
   "fix": "先用 get_data 不带 table 看这个页面有哪些表"
  },
  "edit.revision_conflict": {
   "code": "revision_conflict",
   "status": 409,
   "message": [
    "表「{name}」已不存在（可能刚被删除）",
    "表「{name}」已被改过，现在的修订号是 {revision}"
   ],
   "fix": "底表的行号跟着修订号走：先重新读一次这张表（get_data 或 space.data.get）拿新的 revision 与行号，再改"
  },
  "edit.data_row_not_found": {
   "code": "data_row_not_found",
   "status": 404,
   "message": "这一行不存在",
   "fix": "先读回这张表（页面读回的 _row_id / _base，或 list_data_rows 的 row_id）再改"
  },
  "edit.data_row_withdrawn": {
   "code": "data_row_withdrawn",
   "status": 409,
   "message": "这一行已被提交者撤回，不能再改",
   "fix": "撤回过的行页面上已经不显示；要清掉它用 set_data_row_status action=delete"
  },
  "edit.row_too_long": {
   "code": "row_too_long",
   "status": 422,
   "message": "这一行共 {n} 个字，超过 {max} 个字的上限",
   "fix": "写短一些"
  },
  "upload.invalid_table_name": {
   "code": "invalid_table_name",
   "status": 422,
   "message": "表名不合法",
   "fix": null
  },
  "upload.table_not_found": {
   "code": "table_not_found",
   "status": 404,
   "message": "这份内容没有这张表",
   "fix": null
  },
  "upload.append_closed": {
   "code": "append_closed",
   "status": 403,
   "message": "这张表不接收提交",
   "fix": "表「{name}」的读者写回没有打开；发布者用 set_form 传 append_open=true 打开"
  },
  "upload.members_only": {
   "code": "members_only",
   "status": 403,
   "message": "这张表只接收工作区成员的提交",
   "fix": null
  },
  "upload.field_not_image": {
   "code": "field_not_image",
   "status": 422,
   "message": "这一项不收图片",
   "fix": "表「{name}」没有叫「{field}」的图片字段；用 set_form 把它定义成 type=image"
  },
  "upload.image_empty": {
   "code": "image_invalid",
   "status": 400,
   "message": "没有收到图片",
   "fix": null
  },
  "upload.image_invalid": {
   "code": "image_invalid",
   "status": 400,
   "message": "这张图读不出来，换一张 JPG / PNG 照片试试",
   "fix": "只收 JPG / PNG / WebP / GIF；苹果手机的 HEIC 由页面先转成 JPG 再传"
  },
  "upload.image_storage_full": {
   "code": "image_storage_full",
   "status": 409,
   "message": "这里收的图片已经满了，暂时不能再传；文字照常可以提交",
   "fix": "工作区读者上传的图片已用 {used}，到了 {max} 的上限（{tier}）；删掉不再要的行或表（图会一起删），或联系我们"
  }
 },
 "texts": {
  "receipt.held_form": "已提交，发布者确认后才会显示。",
  "receipt.held": "已收到，发布者确认后才会显示",
  "receipt.ok_form": "已提交，谢谢。",
  "receipt.ok": "已收到",
  "withdraw.again": "这一次提交已经撤回过了",
  "withdraw.done": "已撤回。这一行不会再出现在页面上。",
  "edit.inserted": "已新增这一行。",
  "edit.saved": "已保存这一行的改动。",
  "edit.saved_base": "已保存底表这一行的改动。",
  "edit.deleted": "已删除这一行。",
  "edit.deleted_base": "已删除底表这一行；后面的行号都往前挪了一位。",
  "edit.default_fix": "新增：{op:\"insert\", row:{列:值}}；修改：{op:\"update\", row_id 或 base+revision, patch:{列:值}}；删除：{op:\"delete\", row_id 或 base+revision}",
  "edit.bad_op": "op 只能是 insert、update 或 delete",
  "edit.bad_base": "base 是底表的行号：从 0 数的整数",
  "edit.need_revision": "按行号改底表要带上这张表现在的 revision",
  "edit.need_revision_fix": "revision 取自 get_data / space.data.get 的回执；行号随修订号变化，带上它才不会改错行",
  "edit.no_target": "没有指明要改哪一行",
  "edit.no_target_fix": "读者写回的行传 row_id（页面读回的 _row_id）；底表的行传 base（编辑者读回的 _base）与 revision",
  "edit.insert_needs_base": "新增底表行要带 base 与 revision",
  "edit.no_cells": "没有可改的格：表「{name}」的列是 {columns}",
  "edit.locked": "图片 / 定位字段不能直接改：{keys}",
  "edit.locked_fix": "这几格的值是平台在读者提交时算的；要换掉就删掉这一行，请读者重新提交",
  "warn.unknown_columns": "这些键不是表「{name}」的列，没有保存：{keys}",
  "warn.unknown_columns_fix": "表的列是 {columns}；要收新的一格，先用 set_data（或 set_form）把列加上",
  "route.bad_request": "参数格式不正确",
  "read.invalid_table_name": "表名不合法",
  "read.table_not_found": "这个页面没有这张表",
  "route.rows_fix": "请求体要是 JSON：{\"row\": {...}}",
  "route.edit_fix": "请求体要是 JSON：{\"op\": \"update\", \"row_id\": \"…\", \"patch\": {...}}",
  "route.edit_content_fix": "用 JSON（Content-Type: application/json）发：{\"op\": \"update\", \"row_id\": \"…\", \"patch\": {...}}",
  "route.files_fix": "请求体是图片本身，Content-Type 用 image/jpeg 一类",
  "route.files_too_large": "图片太大了，换一张小一点的",
  "route.cross_origin": "只接受本页发出的提交",
  "route.page_not_found": "页面不存在",
  "route.row_not_found": "找不到这一次提交",
  "route.withdraw_fix": "用 Content-Type: application/json 发，请求体可以是 {}",
  "route.too_large": "提交的内容太大",
  "route.row_fix": "请求体要是 JSON 对象：键是列名，值是那一格",
  "route.content_type_fix": "用 JSON（Content-Type: application/json）或普通表单（application/x-www-form-urlencoded）提交；带文件的表单不收",
  "route.row_not_object": "提交的内容不是一行数据",
  "route.row_not_object_fix": "传一个对象：键是列名，值是那一格",
  "route.import_members": "只有登录的工作区成员能上传文件更新数据表",
  "route.import_members_fix": "用工作区成员的账号登录后再传；读者不能上传文件，只能往开着写回的表提交自己的一行",
  "route.import_not_enabled": "这个工作区没有开通在页面上传文件更新数据表",
  "route.form_fail_title": "没提交成功",
  "route.back": "返回",
  "ai.unavailable": "AI 暂时不可用"
 }
};
const LOCAL_CAN_SEE_FILE = function canSeeFile(file, table, row, viewer) {
    if (viewer.member)
        return true;
    const uploader = file.byUserId ? !!viewer.userId && viewer.userId === file.byUserId
        : !!viewer.visitorId && (viewer.visitorId === file.visitorId || !!viewer.wxVisitorIds?.has(file.visitorId));
    if (!row)
        return uploader;
    if (row.withdrawn)
        return false;
    if (uploader)
        return true;
    if (table.readerRows === "own" || table.readerRows === "assigned" || viewer.ruleReadable === false)
        return false;
    const f = table.formSchema?.fields.find((x) => x.key === file.fieldKey);
    if (file.kind === "audio" || file.kind === "video")
        return f?.type === file.kind && f.visibility === "all" && row.status === "approved" && (file.status === "ok" || (file.status === "blocked" && !!row.decided));
    return f?.type === "image" && f.visibility === "all" && row.status === "approved";
};
const LOCAL_PDFJS_FILES = { cmaps: "78-EUC-H 78-EUC-V 78-H 78-RKSJ-H 78-RKSJ-V 78-V 78ms-RKSJ-H 78ms-RKSJ-V 83pv-RKSJ-H 90ms-RKSJ-H 90ms-RKSJ-V 90msp-RKSJ-H 90msp-RKSJ-V 90pv-RKSJ-H 90pv-RKSJ-V Add-H Add-RKSJ-H Add-RKSJ-V Add-V Adobe-CNS1-0 Adobe-CNS1-1 Adobe-CNS1-2 Adobe-CNS1-3 Adobe-CNS1-4 Adobe-CNS1-5 Adobe-CNS1-6 Adobe-CNS1-UCS2 Adobe-GB1-0 Adobe-GB1-1 Adobe-GB1-2 Adobe-GB1-3 Adobe-GB1-4 Adobe-GB1-5 Adobe-GB1-UCS2 Adobe-Japan1-0 Adobe-Japan1-1 Adobe-Japan1-2 Adobe-Japan1-3 Adobe-Japan1-4 Adobe-Japan1-5 Adobe-Japan1-6 Adobe-Japan1-UCS2 Adobe-Korea1-0 Adobe-Korea1-1 Adobe-Korea1-2 Adobe-Korea1-UCS2 B5-H B5-V B5pc-H B5pc-V CNS-EUC-H CNS-EUC-V CNS1-H CNS1-V CNS2-H CNS2-V ETHK-B5-H ETHK-B5-V ETen-B5-H ETen-B5-V ETenms-B5-H ETenms-B5-V EUC-H EUC-V Ext-H Ext-RKSJ-H Ext-RKSJ-V Ext-V GB-EUC-H GB-EUC-V GB-H GB-V GBK-EUC-H GBK-EUC-V GBK2K-H GBK2K-V GBKp-EUC-H GBKp-EUC-V GBT-EUC-H GBT-EUC-V GBT-H GBT-V GBTpc-EUC-H GBTpc-EUC-V GBpc-EUC-H GBpc-EUC-V H HKdla-B5-H HKdla-B5-V HKdlb-B5-H HKdlb-B5-V HKgccs-B5-H HKgccs-B5-V HKm314-B5-H HKm314-B5-V HKm471-B5-H HKm471-B5-V HKscs-B5-H HKscs-B5-V Hankaku Hiragana KSC-EUC-H KSC-EUC-V KSC-H KSC-Johab-H KSC-Johab-V KSC-V KSCms-UHC-H KSCms-UHC-HW-H KSCms-UHC-HW-V KSCms-UHC-V KSCpc-EUC-H KSCpc-EUC-V Katakana NWP-H NWP-V RKSJ-H RKSJ-V Roman UniCNS-UCS2-H UniCNS-UCS2-V UniCNS-UTF16-H UniCNS-UTF16-V UniCNS-UTF32-H UniCNS-UTF32-V UniCNS-UTF8-H UniCNS-UTF8-V UniGB-UCS2-H UniGB-UCS2-V UniGB-UTF16-H UniGB-UTF16-V UniGB-UTF32-H UniGB-UTF32-V UniGB-UTF8-H UniGB-UTF8-V UniJIS-UCS2-H UniJIS-UCS2-HW-H UniJIS-UCS2-HW-V UniJIS-UCS2-V UniJIS-UTF16-H UniJIS-UTF16-V UniJIS-UTF32-H UniJIS-UTF32-V UniJIS-UTF8-H UniJIS-UTF8-V UniJIS2004-UTF16-H UniJIS2004-UTF16-V UniJIS2004-UTF32-H UniJIS2004-UTF32-V UniJIS2004-UTF8-H UniJIS2004-UTF8-V UniJISPro-UCS2-HW-V UniJISPro-UCS2-V UniJISPro-UTF8-V UniJISX0213-UTF32-H UniJISX0213-UTF32-V UniJISX02132004-UTF32-H UniJISX02132004-UTF32-V UniKS-UCS2-H UniKS-UCS2-V UniKS-UTF16-H UniKS-UTF16-V UniKS-UTF32-H UniKS-UTF32-V UniKS-UTF8-H UniKS-UTF8-V V WP-Symbol".split(" ").map((n) => `${n}.bcmap`), standard_fonts: ["FoxitDingbats.pfb","FoxitFixed.pfb","FoxitFixedBold.pfb","FoxitFixedBoldItalic.pfb","FoxitFixedItalic.pfb","FoxitSerif.pfb","FoxitSerifBold.pfb","FoxitSerifBoldItalic.pfb","FoxitSerifItalic.pfb","FoxitSymbol.pfb","LiberationSans-Bold.ttf","LiberationSans-BoldItalic.ttf","LiberationSans-Italic.ttf","LiberationSans-Regular.ttf"] };
// <<< generated:local-runtime-pure <<<

/**
 * `/_space/sdk.js` 的本地版：`window.space` / `window.__track` 的每个成员与线上 SDK 同名同签名、回同样的形状
 * （local-serve.test.ts 把两份 SDK 各跑一遍枚举出来比：线上加了方法而这里没跟，当场红），但不经壳页 ——
 * 数据直接打本地服务器（下面 createServeHandler 的 `/api/proposals/local/…`），埋点只 `console.info('[space] …')`。
 * 线上的阅读统计、回放、目录胶囊依赖壳页，本地没有，不模拟；订阅 / 推送 / 转发 / 定位这些调用照线上「不可用」的形状回，各在控制台说一次。
 * `data-deck`（manifest `kind:"deck"` 且页里有 `<deck-stage>`）⇒ 与线上引导段同样加载平台 deck 引擎 + 外观（对比检查量出：
 * 本地不加载时一份演示稿三页平铺，线上一次一页）。引擎文件走本机缓存（下面的 createServeAssets）：deck-stage 按地址里钉的内容哈希认，
 * 线上换了引擎而这一版 CLI 还没跟上时，联网直接用线上的新版并提示更新 CLI；deck-chrome 每次启动向线上核对一次。
 */
// 外链开新窗口 / 包内下载的点击委托：线上 `src/viewer/external-links.ts` 的 LINK_DELEGATE_JS 的**抄本**（逐字，local-serve.test.ts 锁步）。
// 对比检查量出：本地没有它时，点站外链接是本页跳走，线上是开新窗口；`<a download>` 线上补 `?space_dl=` 走 attachment。
export const SERVE_LINK_DELEGATE_JS = String.raw`(function(){
function nearA(n){while(n&&n.nodeType===1){if(String(n.tagName).toUpperCase()==='A'&&n.hasAttribute('href'))return n;n=n.parentNode;}return null;}
function dl(a,h){var v=String(h).trim();if(!v||/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(v)||/[?&]space_dl=/.test(v))return false;
var i=h.indexOf('#'),path=i<0?h:h.slice(0,i),hash=i<0?'':h.slice(i),base='download';
try{base=decodeURIComponent(path.split('?')[0].split('/').pop()||'download');}catch(x){}
var name=String(a.getAttribute('download')||'').trim()||base;
a.setAttribute('href',path+(path.indexOf('?')>=0?'&':'?')+'space_dl='+encodeURIComponent(name)+hash);return true;}
function imageNav(a,h){var p=new URL(location.href),u=new URL(h,document.baseURI||p.href),b=p.pathname.match(/^\/v\/[^/]+\/(?:~[^/]+\/)?/);
if(!/^(?!_self$).+/i.test(a.getAttribute('target')||'')&&b&&u.href.indexOf(p.origin+b[0])===0&&/\.(png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(u.pathname)){u.searchParams.set('space_frame',1);a.setAttribute('href',u.href);}}
function hu(h){var v=String(h).trim();if(!/^(?:https?:)?\/\//i.test(v))return 0;try{return new URL(v.indexOf('//')===0?'https:'+v:v);}catch(x){return 0;}}
document.addEventListener('click',function(e){try{var a=nearA(e&&e.target);if(!a)return;var h=a.getAttribute('href')||'';
if(a.hasAttribute('download')){if(dl(a,h))return;}else imageNav(a,h);
if(a.hasAttribute('target'))return;
var top=false;try{top=!!window.__spaceTop&&String(location.origin)!=='null';}catch(x){}
var u=hu(h),o=u&&String(u.host).toLowerCase()===String(location.host).toLowerCase();
if(!u||o){if(o&&top&&!/^\/(?:v\/|_)/.test(u.pathname))a.setAttribute('target','_top');return;}
var rel=String(a.getAttribute('rel')||'').split(/\s+/).filter(function(t){return !!t;}),low=rel.join(' ').toLowerCase().split(' ');
["noopener","noreferrer"].forEach(function(t){if(low.indexOf(t)<0)rel.push(t);});
a.setAttribute('target',top?'_top':'_blank');a.setAttribute('rel',rel.join(' '));
}catch(x){}},true);
})();`;
/** `?space_dl=<名>` ⇒ attachment（线上 serve.ts attachmentHeader 的抄本，锁步同上）。 */
export const serveAttachmentHeader = (requested, rel) => {
  const fallback = rel.split("/").pop() || "download";
  const clean = requested.replace(/[\u0000-\u001f\u007f/\\]/g, "").trim().slice(0, 180) || fallback;
  const ext = /\.[a-z0-9]{1,8}$/i.exec(fallback)?.[0] ?? "";
  const name = ext && !clean.toLowerCase().endsWith(ext.toLowerCase()) ? `${clean}${ext}` : clean;
  return `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)}`;
};
// 与线上 `DECK_STAGE_URL` 锁步（local-serve.test.ts）：v = deck-stage.js 内容 sha256 前 10 位（由版本号整数改为内容哈希）。
// ★ 线上**不看** v=：`/static/*` 永远回当前那一份字节（v 只决定给不给一年的 immutable 缓存头）。所以这个哈希在本地只有一个用处 ——
//   「缓存里那份对得上它 ⇒ 不用联网核对」；线上换了引擎而这一版 CLI 还没跟上时，取回来的对不上是**正常情况**，照用不报错（见 createServeAssets）。
export const SERVE_DECK_STAGE_URL = "/static/deck/deck-stage.js?v=d5928291a8";
export const SERVE_DECK_CHROME_PATH = "/_space/deck-chrome.js";
export const LOCAL_SDK_JS = String.raw`(function(){
if(window.__spaceBoot)return;window.__spaceBoot=1;window.__spaceTop=1;
var W=window,D=document,S=D.currentScript,P='/api/proposals/local';
function load(src){try{var s=D.createElement('script');s.src=src;s.async=false;(D.head||D.documentElement).appendChild(s);}catch(e){}}
if(S&&S.getAttribute('data-deck')!==null){var dk=function(){load('${SERVE_DECK_STAGE_URL}');load('${SERVE_DECK_CHROME_PATH}');};if(D.readyState==='loading')D.addEventListener('DOMContentLoaded',dk);else dk();}
function log(t,m){try{console.info('[space] '+t,m===undefined?'':m);}catch(e){}}
/* 本地没有的东西：每样只说一次，说清楚这里回的是什么 */
var told={};function off(k,m){if(told[k])return;told[k]=1;try{console.info('[space] 本地预览没有'+m);}catch(e){}}
function err(c,m,s){var e=new Error(m||c);e.code=c;if(s)e.status=s;return e;}
var JH={'content-type':'application/json',accept:'application/json'};
function rd(r){return r.json().then(function(j){return j||{};},function(){return {};}).then(function(j){if(r.ok)return j;var er=j.error||{};throw err(String(er.code||('http_'+r.status)),String(er.message||''),r.status);});}
function net(e){throw (e&&e.code)?e:err('network',String((e&&e.message)||''));}
function post(u,b){return W.fetch(u,{method:'POST',headers:JH,body:typeof b==='string'?b:JSON.stringify(b||{})});}
/* 表名、行号不合法：线上是壳页当场回的（不发请求），错误上没有 status —— 这里照那个形状拒。 */
function tn(t){t=String(t==null?'':t);if(!/^[a-z][a-z0-9_]{0,63}$/.test(t))throw err('invalid_table_name','表名不合法');return t;}
function du(t){return P+'/data/'+encodeURIComponent(t);}
function pr(f){return function(){var a=arguments;return new Promise(function(res){res(f.apply(null,a));});};}
/* 数据变了（本页或另一个标签页写了一行、磁盘上的 _data 文件被改了）：轮询本地的数据修订号。之后与线上壳页转来 {space:'dr'} 时同一套：
   先发 space:data 事件、再调 onUpdated 的回调；页面没登记回调、读过数据、且焦点不在输入框里 ⇒ 整页重载。
   **本页自己的写也算**：线上的壳页只看数据修订号变没变，不分是谁写的（读过数据又没登记 onUpdated 的页，自己交完一行也会被重载）。 */
var dU=[],kr=-1,live=0,F0=W.fetch;
function fire(r){try{W.dispatchEvent(new CustomEvent('space:data',{detail:r}));}catch(e){}dU.map(function(f){setTimeout(f,0,r);});var a=D.activeElement;if(!dU.length&&W.__spD&&!(a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)))location.reload();}
function poll(){if(D.hidden)return;F0.call(W,'/_space/rev',{cache:'no-store'}).then(function(r){return r.json();}).then(function(j){var r=j.r|0;if(kr<0){kr=r;return;}if(r>kr){kr=r;fire(r);}},function(){});}
function watch(){if(live)return;live=1;poll();setInterval(poll,1500);}
try{W.fetch=function(u,o){var p=F0.apply(this,arguments);try{var s=typeof u==='string'?u:String((u&&u.url)||u||''),g=String((o&&o.method)||(u&&u.method)||'GET').toUpperCase(),x=new URL(s,D.baseURI||location.href);
  if(x.origin===location.origin&&/^\/(_data\/|api\/proposals\/local\/data\/(?!_viewer$))/.test(x.pathname)){if(g==='GET'&&!/\/files\//.test(x.pathname)){W.__spD=1;watch();}}}catch(e){}return p;};}catch(e){}
var dget=pr(function(t){t=tn(t);return W.fetch(du(t)+'?view=page',{cache:'no-store',headers:{accept:'application/json'}}).then(rd,net).then(function(j){return {table:String(j.table||''),revision:j.revision|0,columns:Array.isArray(j.columns)?j.columns:[],rows:Array.isArray(j.rows)?j.rows:[],dataRevision:j.data_revision|0};});});
var dappend=pr(function(t,row){t=tn(t);return post(du(t)+'/rows',{row:(row&&typeof row==='object'&&!Array.isArray(row))?row:{}}).then(rd,net).then(function(j){log('data_append',{table:t,row:row});return {rowId:String(j.row_id||''),status:String(j.status||''),dataRevision:j.data_revision|0,message:String(j.message||'')};});});
var dwithdraw=pr(function(t,r){t=tn(t);r=String(r==null?'':r);if(!/^\w{10,40}$/.test(r))throw err('data_row_not_found');return post(du(t)+'/rows/'+r+'/withdraw','{}').then(rd,net).then(function(j){return {withdrawnAt:String(j.withdrawn_at||''),dataRevision:j.data_revision|0,message:String(j.message||'')};});});
/* 线上壳页先把图压到 1600px 的 JPEG（HEIC 先转）再传；本地原样传、原样存 */
var dupload=pr(function(t,fd,file){t=tn(t);if(!file||typeof file!=='object'||typeof file.size!=='number')throw err('image_invalid','没有收到图片',400);
  return W.fetch(du(t)+'/files?field='+encodeURIComponent(String(fd==null?'':fd)),{method:'POST',headers:{'content-type':/^image\//.test(file.type||'')?file.type:'application/octet-stream',accept:'application/json'},body:file}).then(rd,net).then(function(j){return {fileId:String(j.file_id||''),url:String(j.url||''),thumbUrl:String(j.thumb_url||'')};});});
function ed(o,t,x,r){t=tn(t);x=x&&typeof x==='object'?x:{row_id:x};return post(du(t)+'/edit',{op:o,row_id:x._row_id||x.row_id,base:x._base!=null?x._base:x.base,revision:x.revision,row:r}).then(rd,net);}
function viewer(){return F0.call(W,du('_viewer'),{cache:'no-store',headers:{accept:'application/json'}}).then(rd).then(0,function(){return {member:false,role:null,editor:false};});}
function me(){return F0.call(W,P+'/me',{cache:'no-store',headers:{accept:'application/json'}}).then(function(r){return r.ok?r.json():null;}).then(function(x){return (x&&x.me)||null;},function(){return null;});}
me.request=function(){off('me','微信授权：space.me.request() 不弹授权，直接按本地身份回（serve --as <名字>，或 .space/viewer.json）');return F0.call(W,P+'/me',{method:'POST',headers:JH,body:'{}'}).then(rd,net).then(function(x){return x.me||null;});};
me.revoke=function(){return F0.call(W,P+'/me',{method:'DELETE',headers:{accept:'application/json'}}).then(function(){return null;},function(){throw err('network');});};
function loc(o){return new Promise(function(res,rej){try{tn((o||{}).table);}catch(e){rej(e);return;}off('location','定位打卡：space.location() 回 location_unavailable（线上拿不到位置时就是这个错误码）');rej(err('location_unavailable','本地预览拿不到位置'));});}
W.__track={slide:function(i,label,total,anchor){log('page',{index:i,label:label,total:total,anchor:anchor});},event:function(name,meta){log('cta',{name:name,data:meta});}};
W.space={submit:function(fields){log('form',fields||{});},cta:function(name){log('cta',{name:name});},chrome:function(){},
  share:function(o){off('share','转发面板：space.share() 不做任何事（线上由外框打开转发面板 / 改转发卡片）');},
  link:(W.__space&&W.__space.link)||{params:{}},page:{id:'local'},
  data:{get:dget,append:dappend,withdraw:dwithdraw,upload:dupload,insert:pr(function(t,r){return ed('insert',t,{},r);}),update:pr(function(t,x,p){return ed('update',t,x,p);}),remove:pr(function(t,x){return ed('delete',t,x);}),onUpdated:function(f){if(typeof f==='function'){dU.push(f);watch();}}},
  viewer:viewer,me:me,location:loc};
try{D.addEventListener('submit',function(e){var f=e.target;if(!f||!f.matches||!f.matches('form[data-space-form]'))return;e.preventDefault();
  var o={};try{new FormData(f).forEach(function(v,k){if(typeof v==='string')o[k]=v.slice(0,500);});}catch(x){}
  W.space.submit(o);var d=D.createElement('div');d.setAttribute('data-space-form-result','ok');d.textContent=f.getAttribute('data-space-form-done')||'收到了。';f.replaceWith(d);},true);}catch(e){}
/* 作者画的按钮 data-space="subscribe|history|push|form|download:<包内路径>"：前四样线上由外框接手，本地没有外框 ⇒ 点了只在控制台说一句；下载是真的下 */
try{D.addEventListener('click',function(e){var el=e&&e.target;while(el&&el.nodeType===1){var v=el.getAttribute?el.getAttribute('data-space'):null;
  if(v!==null&&v!==undefined){v=String(v).trim();
  if(v==='subscribe'){if(e.preventDefault)e.preventDefault();off('subscribe','订阅：data-space="subscribe" 的按钮点了不做事（线上打开订阅面板）');return;}
  if(v==='history'){if(e.preventDefault)e.preventDefault();off('history','往期：data-space="history" 的按钮点了不做事（线上打开往期列表）');return;}
  if(v==='push'){if(e.preventDefault)e.preventDefault();off('push','微信推送：data-space="push" 的按钮点了不做事（线上打开「推到我的微信」）');return;}
  if(v==='form'){if(e.preventDefault)e.preventDefault();off('form','表单面板：data-space="form" 的按钮点了不做事（线上打开 set_form 定义的表单）');return;}
  if(v.indexOf('download:')===0){var dp=v.slice(9).trim();while(dp.indexOf('./')===0)dp=dp.slice(2);if(e.preventDefault)e.preventDefault();
    if(dp){var a=D.createElement('a');a.href='/'+dp.slice(0,512).split('/').map(encodeURIComponent).join('/')+'?space_dl='+encodeURIComponent(dp.split('/').pop()||'download');a.style.display='none';D.body.appendChild(a);a.click();a.remove();}return;}}
  el=el.parentNode;}},false);}catch(e){}
log('本地 SDK（space-cli serve）：数据读写走本地 _data/ 与 .space/，埋点只打到控制台');
})();
${SERVE_LINK_DELEGATE_JS}`;

/** `/_space/ai.js` 的本地版：`spaceAi.chat()` 的签名与线上相同；本地不连模型 ⇒ 与线上「AI 暂时不可用」同一个错误（503 ai_unavailable），页面该走它不调模型的退路。 */
export const LOCAL_AI_JS = String.raw`(function(){
function chat(o,options){return fetch('/_ai/chat',{method:'POST',signal:options&&options.signal,headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify(o||{})})
.then(function(r){return r.json().catch(function(){return {};}).then(function(j){
if(!r.ok){var er=(j&&j.error)||{},e=new Error(String(er.message||('http '+r.status)));e.code=String(er.code||('http_'+r.status));e.status=r.status;e.fix=er.fix;try{console.info('[space] 本地预览没有页面 AI：spaceAi.chat() 回 ai_unavailable');}catch(x){}throw e;}
return j;});});}
var api={chat:chat};window.spaceAi=api;
function attach(){try{if(window.space&&!window.space.ai)window.space.ai=api;}catch(e){}}
attach();var n=0,t=setInterval(function(){attach();if(++n>20)clearInterval(t);},500);
})();`;

/** 入口是 PDF 的目录：本地的最小查看页。pdf.js 的取法与线上外框逐项相同（同一份引擎、同一组 cMap / 标准字体地址），外框的工具条不模拟。 */
export const servePdfPage = (file, title) => {
  const esc = (v) => String(v).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>html,body{margin:0;background:#525659}#pages{display:flex;flex-direction:column;align-items:center;gap:12px;padding:12px 0}canvas{max-width:100%;height:auto;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.4)}#msg{color:#fff;font:14px/1.6 system-ui,sans-serif;padding:24px;text-align:center}</style></head>
<body><div id="pages"></div><p id="msg">正在打开…</p>
<script type="module">
const msg=document.getElementById('msg'),box=document.getElementById('pages');
try{
const pdfjs=await import('${SERVE_PDFJS_BASE}pdf.min.mjs');
pdfjs.GlobalWorkerOptions.workerSrc='${SERVE_PDFJS_BASE}pdf.worker.min.mjs';
const doc=await pdfjs.getDocument({url:${JSON.stringify(file).replace(/</g, "\\u003c")},cMapUrl:'${SERVE_PDFJS_BASE}cmaps/',cMapPacked:true,standardFontDataUrl:'${SERVE_PDFJS_BASE}standard_fonts/',enableXfa:false,isEvalSupported:false}).promise;
const dpr=Math.min(window.devicePixelRatio||1,2);
for(let i=1;i<=doc.numPages;i++){const page=await doc.getPage(i),w=page.getViewport({scale:1}).width,vp=page.getViewport({scale:Math.min(1100,Math.max(280,window.innerWidth-24))/w*dpr}),c=document.createElement('canvas');
c.width=vp.width;c.height=vp.height;c.style.width=Math.round(vp.width/dpr)+'px';c.setAttribute('data-page',i);box.appendChild(c);await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;}
msg.remove();document.documentElement.setAttribute('data-pages',doc.numPages);
}catch(e){msg.textContent='打不开这份 PDF：'+((e&&e.message)||e);}
</script></body></html>`;
};

const SERVE_MIME = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", pdf: "application/pdf", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8", csv: "text/csv; charset=utf-8", xml: "application/xml", wasm: "application/wasm", glb: "model/gltf-binary", gltf: "model/gltf+json" };
export const SDK_LINE = `<script data-space-sdk src="/_space/sdk.js"></script>`;
/**
 * 线上那一行加在哪、怎么加，这里就一样（sdk.ts 的 injectSdk 同口径，逐字）：紧跟 `<head…>` 且前面补一个换行，没有 head 就在
 * `<html…>` 之后，再没有就放最前并在后面补换行；已经有 `/_space/sdk.js` 的不再加。
 * 对比检查量出来过：这里曾不补换行、且按 `data-space-sdk` 判重 —— 页面字节在两边差一个 `\n`，
 * 页面里只要提到 `data-space-sdk` 这几个字本地就不加 SDK。local-serve.test.ts 拿 injectSdk 逐字对。
 */
export const injectLocalSdk = (html, { deck = false } = {}) => {
  if (html.includes("/_space/sdk.js")) return html;
  const line = deck && /<deck-stage[\s>]/i.test(html) && !html.includes("data-space-deck") ? SDK_LINE.replace("></script>", " data-deck></script>") : SDK_LINE;
  const m = /<head\b[^>]*>/i.exec(html) ?? /<html\b[^>]*>/i.exec(html);
  if (!m) return `${line}\n${html}`;
  const cut = m.index + m[0].length;
  return `${html.slice(0, cut)}\n${line}${html.slice(cut)}`;
};

/** `_next` 只认本站相对路径（不以 `/`、`\`、scheme 开头）；越界即忽略，回来源页。 */
const safeNext = (next) => typeof next === "string" && next && !/^[\\/]|^[a-z][a-z0-9+.-]*:/i.test(next) && !next.includes("\\") ? next : null;

// ── 平台引擎文件（deck 引擎、PDF 的 pdf.js）：本机缓存，联网时每次启动核对一次，断网时只认缓存 ─────────────
// CLI 是单文件分发，带不了这些文件本体（pdf.js 连字符映射约 190 个文件）。缓存目录缺省 `~/.space/assets/`（`--cache` / 环境变量
// SPACE_ASSET_CACHE 可改），**按线上地址（--base / SPACE_BASE 的 origin）分子目录** —— 换一个 base 不会拿到上一个 base 的文件：
//   <缓存>/<scheme_host>/index.json   {version, base, fetched_at, files: {<地址路径>: {sha256, bytes, gen}}}
//   <缓存>/<scheme_host>/files/<地址路径>
// 取文件（remoteOne）：不跟跳转（`redirect:"error"` —— 跟过去字节就可能来自别的站）、Content-Type 要对得上文件种类、正文不能是一张网页
// （门户页 / 登录页对什么地址都回 200）。缓存里的每个文件出之前重算 sha256，对不上（被改 / 写了一半）就当没有。
//   · deck-stage.js 的地址里钉着内容哈希（SERVE_DECK_STAGE_URL 的 v=）：缓存里那份对得上 ⇒ 不联网。线上其实不看 v=、永远回当前那份
//     （app.ts 的 /static/*）—— 所以线上换了引擎而这一版 CLI 还没跟上时，取回来的对不上：**照常用它（不进缓存）并提示更新 CLI**，不报错。
//   · 没钉哈希的（deck-chrome.js、pdf.js 那一套）：联网时每次启动向线上核对一次，变了就换掉缓存；取不到就用缓存。
//   · pdf.js 的 API 与 worker 必须同一版（对不上运行时直接抛）：两份总是一起取、一起进缓存（同一个 gen），API 里写的版本号 worker 里也得有。
export const SERVE_PDFJS_BASE = "/static/pdfjs/";
const SERVE_DECK_STAGE_PATH = SERVE_DECK_STAGE_URL.split("?")[0];
const SERVE_DECK_STAGE_PIN = /[?&]v=([0-9a-f]{6,64})$/.exec(SERVE_DECK_STAGE_URL)?.[1] ?? null;
const SERVE_PDFJS_PAIR = [`${SERVE_PDFJS_BASE}pdf.min.mjs`, `${SERVE_PDFJS_BASE}pdf.worker.min.mjs`];
export const serveAssetCacheDir = () => process.env.SPACE_ASSET_CACHE || join(homedir(), ".space", "assets");
/**
 * 缓存子目录名：线上地址的 scheme + host（`https_example.com`）；地址带路径（`https://example.com/a`）时再接上路径 ——
 * 同一个主机下两个路径是两套部署，不能共用一份缓存。路径部分 = 读得懂的一段 + 原路径的哈希（`/a/b` 与 `/a_b` 不撞）。
 */
export const serveAssetOriginKey = (base) => {
  try {
    const u = new URL(base);
    const host = `${u.protocol.replace(":", "")}_${u.host}`.toLowerCase().replace(/[^a-z0-9.-]+/g, "_");
    const path = u.pathname.replace(/\/+$/, "");
    if (!path) return host;
    return `${host}__${path.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "p"}-${createHash("sha256").update(path).digest("hex").slice(0, 10)}`;
  } catch { return "unknown"; }
};
/** 按脚本编译一遍（只编译、不执行）：过 ⇒ null；不过 ⇒ V8 的那句话。 */
const serveSyntaxOfScript = (text) => { try { new VmScript(text, { filename: "asset.js" }); return null; } catch (e) { return String(e?.message ?? e); } };
/**
 * 按**模块**查语法：`node --check <临时文件>.mjs`（子进程；不执行）。`check(text)` 回 null = 过、字符串 = V8 的那句话、undefined = 这台机器查不了。
 * 报错经**文件**收（不走管道）：Node 报语法错时先把出错的那一行源码整行打出来，压缩过的引擎一行就是一两 MB，
 * 进程退出时管道里的后半截（真正的那句 SyntaxError）在 macOS / Windows 上会丢。`done()` 收走临时目录。
 */
const serveModuleSyntax = () => {
  let dir = null;
  const check = (text) => {
    let fd = null;
    try {
      dir ??= mkdtempSync(join(tmpdir(), "space-syntax-"));
      const file = join(dir, "asset.mjs");
      writeFileSync(file, text);
      fd = openSync(join(dir, "err.txt"), "w+");
      const r = spawnSync(process.execPath, ["--check", file], { stdio: ["ignore", "ignore", fd], env: { ...process.env, NODE_OPTIONS: "" }, timeout: 20_000, windowsHide: true });
      if (r.status === 0) return null;
      if (r.status !== 1) return undefined; // 没起来 / 超时 / 被杀：不是语法的事
      const size = fstatSync(fd).size, n = Math.min(size, 8192), tail = Buffer.alloc(n);
      readSync(fd, tail, 0, n, size - n);
      const hits = [...tail.toString("utf8").matchAll(/(?:^|\n)SyntaxError: ([^\n]*)/g)];
      return hits.length ? hits[hits.length - 1][1] : undefined;
    } catch { return undefined; }
    finally { if (fd !== null) { try { closeSync(fd); } catch { /* 已经关了 */ } } }
  };
  const done = () => {
    if (!dir) return;
    for (const n of ["asset.mjs", "err.txt"]) { try { unlinkSync(join(dir, n)); } catch { /* 没建出来 */ } }
    try { rmdirSync(dir); } catch { /* 留在系统临时目录里，不碍事 */ }
    dir = null;
  };
  return { check, done };
};
/**
 * 编译不过的脚本，是**半截**的（下载断在中间），还是用了这台 Node 不认识的新语法？只看报错的那句话分不出来：断在字符串 / 注释 / 正则里
 * 报的是 `Invalid or unexpected token`，断在 `const x` 后面报的是 `Missing initializer…`，都不带「到末尾」的字样（以前这些都被当成新语法收下）。
 * 判法：V8 只报**第一个**错。错在文件中间 ⇒ 无论怎么动文件的**末尾**，报的还是同一句；动一动末尾（补一个收口的引号 / 反引号 / 注释尾 /
 * 正则尾，或者去掉最后一两个字、最后一个词、退回到几十个字以内的上一个 `;` `{` `}`）结果就变了 ⇒ 解析器是一路读到了末尾才出的错 ⇒ 半截。
 * 真文件上量过（deck-stage.js 与 pdf.js 的两个文件各 400 个切点）：漏掉的只有截出来本身就是合法脚本的 —— 正好切在语句边界上，
 * 或者末尾剩半个关键字（`…}}clas`，那是一个合法的标识符）；那种只能靠 Content-Length 与钉住的指纹。往完整文件中间插一段不合法的写法，
 * 没有一次被误判成半截。
 */
const serveCutBackTo = (ch) => (t) => { const i = t.lastIndexOf(ch); return i < 0 || t.length - i > 64 ? t : t.slice(0, i + 1); }; // 只退末尾的一小段（一两个词）
const SERVE_TAIL_PROBES = [
  (t) => t + '"', (t) => t + "'", (t) => t + "`", (t) => t + "*/", (t) => t + "/", (t) => t + "]/",
  (t) => t.slice(0, -1), (t) => t.slice(0, -2), (t) => t.slice(0, -3), (t) => t.replace(/[\w$]+$/, "") + " @", (t) => t + ' 0"', (t) => t + " 0'",
  serveCutBackTo(";"), serveCutBackTo("{"), serveCutBackTo("}"),
];
export const serveLooksTruncated = (text, message, check) => {
  if (/Unexpected end of input|Unterminated/.test(message)) return true; // 各版本的 V8 对「到末尾还没收口」都是这两句
  const t = text.trimEnd();
  return SERVE_TAIL_PROBES.some((probe) => { const v = probe(t); if (v === t) return false; const m = check(v); return m !== undefined && m !== message; });
};
/**
 * 取回来的引擎文件像不像它该是的那一种（回原因，像 = null）。Content-Type 是对面说的，这里看字节：
 *   · .js / .mjs：不能是二进制（含 NUL）；去掉开头的空白与 JS 注释后不能以 `<` 开头（HTML / XML，含 `<!-- … -->` 打头的 —— 那在脚本语法里也算注释）；
 *     整份不能是一段 JSON（`{"error":…}`）；不能是半截（判法见 serveLooksTruncated；模块按模块查）。这几样是「根本不是这个文件」。
 *   · 除此之外**这台机器的 Node 编译不过不算数**：引擎是给浏览器跑的，线上哪天用了比本机 Node 新的语法（旧 Node 报 Unexpected token 之类），
 *     那是 Node 旧、不是文件坏 —— 照收，经 `note` 说一声（以前一律拒 ⇒ 旧 Node 上整个 deck / PDF 都 502）。.mjs 里只有模块才有的写法同理。
 *   · pdf.js 的字体与 CMap：按格式的头几个字节认。
 */
export const serveAssetBodyProblem = (p, buf, note) => {
  const ext = extname(p).slice(1).toLowerCase();
  if (ext === "js" || ext === "mjs") {
    if (buf.includes(0)) return "是二进制内容，不是脚本";
    const text = buf.toString("utf8").replace(/^\ufeff/, "");
    let i = 0;
    for (;;) {
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text.startsWith("//", i)) { const n = text.indexOf("\n", i); i = n < 0 ? text.length : n + 1; }
      else if (text.startsWith("/*", i)) { const n = text.indexOf("*/", i + 2); if (n < 0) return "注释没有结束"; i = n + 2; }
      else break;
    }
    if (text[i] === "<") return "是一张网页（HTML / XML）";
    try { JSON.parse(text); return "是一段 JSON"; } catch { /* 不是 JSON：对 */ }
    const asScript = serveSyntaxOfScript(text);
    if (asScript === null) return null;
    // 模块（.mjs，或 .js 里用了 import / export / import.meta / 顶层 await）：按脚本编译一碰到这些就停了，后面断没断它看不到
    //   ⇒ 按模块再查一遍（子进程 `node --check`，只在这种文件刚取回来时跑一次；查不了 —— 起不了子进程 —— 就当没查，照收）。
    const moduleOnly = /outside a module|Unexpected token 'export'|await is only valid|import\.meta/.test(asScript);
    const mod = ext === "mjs" || moduleOnly ? serveModuleSyntax() : null;
    try {
      const check = mod ? mod.check : serveSyntaxOfScript;
      const m = mod ? check(text) : asScript;
      if (m === null || m === undefined) return null;
      if (serveLooksTruncated(text, m, check)) return `是半截的脚本（${m.slice(0, 80)}）`;
      note?.(`这台机器的 Node（${process.version}）编译不过它（${m.slice(0, 80)}）—— 多半是用了更新的语法，照收：它是给浏览器跑的`);
    } finally { mod?.done(); }
    return null;
  }
  const head = buf.subarray(0, 4).toString("hex");
  // 二进制 CMap 的第一个字节是个很小的头（种类 + 横竖排），后面才是数据；文本（出错页、JSON）不会以它开头
  if (ext === "bcmap") return buf.length > 1 && buf[0] < 8 ? null : "不是 pdf.js 的二进制 CMap";
  if (ext === "ttf" || ext === "otf") return /^(00010000|74727565|4f54544f|74746366)$/.test(head) ? null : "不是字体文件";
  if (ext === "pfb") return /^(0100|8001)/.test(head) ? null : "不是字体文件";
  return null;
};
/** 离线要用到的引擎文件（路径 = 线上的同源地址，不带查询串）。 */
export const serveAssetPaths = () => ({
  deck: [SERVE_DECK_STAGE_PATH, SERVE_DECK_CHROME_PATH],
  pdf: [...SERVE_PDFJS_PAIR, ...LOCAL_PDFJS_FILES.cmaps.map((n) => `${SERVE_PDFJS_BASE}cmaps/${n}`), ...LOCAL_PDFJS_FILES.standard_fonts.map((n) => `${SERVE_PDFJS_BASE}standard_fonts/${n}`)],
});
/**
 * 引擎文件的取用口。`offline` ⇒ 只认缓存，**绝不发请求**（缓存里没有 ⇒ 抛 `offline_missing`）；否则按上面的规则联网核对。
 * `cacheDir: null` = 不落盘（测试 / 对比检查自带 fetchAsset 时的缺省，免得写进真的家目录）。
 * `fetchAsset(地址)` 回字节，或 `{body, contentType, contentLength}`（给了 contentType 就照线上那样核对；给了 contentLength 就和字节数比）。
 */
export const createServeAssets = ({ cacheDir = serveAssetCacheDir(), offline = false, fetchAsset, base = BASE, log = () => {}, fetchTimeoutMs = 30_000, fetchFirstByteMs = Math.min(10_000, fetchTimeoutMs) } = {}) => {
  const noted = new Set();
  const mem = new Map();     // 这次启动已经定下来的字节
  const pending = new Map(); // 正在取的那一组（并发请求同一个文件只取一次）
  const sha = (b) => createHash("sha256").update(b).digest("hex");
  const root = cacheDir ? join(cacheDir, serveAssetOriginKey(base)) : null;
  const indexFile = root ? join(root, "index.json") : null;
  const fileOf = (p) => join(root, "files", ...p.split("/").filter(Boolean));
  const readIndex = () => {
    try { const j = JSON.parse(readFileSync(indexFile, "utf8")); if (j && typeof j === "object" && j.files && typeof j.files === "object" && !Array.isArray(j.files) && (j.base === undefined || j.base === String(base))) return j; } catch { /* 没有 / 写坏了 / 是另一个地址的 = 空缓存 */ }
    return { version: 2, base: String(base), files: {} };
  };
  const writeIndex = (index) => { mkdirSync(root, { recursive: true }); index.version = 2; index.base = String(base); writeFileSync(indexFile, JSON.stringify(index, null, 2) + "\n"); };
  const pinOk = (p, hex) => p !== SERVE_DECK_STAGE_PATH || !SERVE_DECK_STAGE_PIN || hex.startsWith(SERVE_DECK_STAGE_PIN);
  const groupOf = (p) => (SERVE_PDFJS_PAIR.includes(p) ? SERVE_PDFJS_PAIR : [p]);
  const cachedOne = (p, index) => {
    const e = index?.files[p];
    if (!e || typeof e.sha256 !== "string" || !existsSync(fileOf(p))) return null;
    const buf = readFileSync(fileOf(p));
    return sha(buf) === e.sha256 && pinOk(p, e.sha256) ? buf : null;
  };
  /** 缓存里这一组（单个文件，或 pdf.js 的 API + worker）齐不齐、是不是同一次取的。回 Map 或 null。 */
  const cachedGroup = (g, index = root ? readIndex() : null) => {
    if (!index) return null;
    const bufs = g.map((p) => cachedOne(p, index));
    if (bufs.some((b) => !b) || new Set(g.map((p) => index.files[p].gen ?? "")).size > 1) return null;
    return new Map(g.map((p, i) => [p, bufs[i]]));
  };
  const looksHtml = (buf) => /^\ufeff?\s*<(?:!doctype\s+html|html[\s>]|head[\s>]|body[\s>]|script[\s>])/i.test(buf.subarray(0, 512).toString("utf8"));
  const remoteOne = async (p) => {
    const url = p === SERVE_DECK_STAGE_PATH ? SERVE_DECK_STAGE_URL : p;
    let buf, type = null, declared = null; // declared = 对面说的 Content-Length（没压缩时才能拿来和收到的字节数比）
    if (fetchAsset) {
      const x = await fetchAsset(url);
      if (x && typeof x === "object" && !ArrayBuffer.isView(x) && "body" in x) { buf = Buffer.from(x.body); type = x.contentType ?? null; declared = x.contentLength ?? null; } else buf = Buffer.from(x);
    } else {
      let r;
      // 整个请求（连同读完响应体）有期限：对面收了连接不回话 / 回到一半不动，页面上的引擎请求不能跟着一直挂着（有缓存的会退回缓存）
      // 两个期限：`fetchFirstByteMs` 之内要等到响应头（对面不回话的，尽快退回缓存）；整个请求连同读完响应体不超过 `fetchTimeoutMs`（慢网上 1 MB 多的 pdf.js 要给够时间）
      const ctl = new AbortController();
      let why = null;
      const stop = (ms, text) => setTimeout(() => { why = text; ctl.abort(); }, ms);
      const tHead = stop(fetchFirstByteMs, `${Math.round(fetchFirstByteMs / 100) / 10} 秒没等到回应（对面不回话）`), tAll = stop(fetchTimeoutMs, `${Math.round(fetchTimeoutMs / 100) / 10} 秒没取完（网络太慢，或回到一半不动了）`);
      try {
        try { r = await fetch(`${base}${url}`, { redirect: "error", signal: ctl.signal }); } catch (e) { throw new Error(why ?? `取不到（网络不通，或线上把它跳转去了别处 —— 引擎文件不跟跳转）：${e?.cause?.message || e?.message || e}`); }
        clearTimeout(tHead);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        type = r.headers.get("content-type") ?? "";
        if (["", "identity"].includes((r.headers.get("content-encoding") ?? "").trim().toLowerCase())) declared = r.headers.get("content-length"); // 压缩过的：头里是压缩后的长度，比不了
        try { buf = Buffer.from(await r.arrayBuffer()); } catch (e) { throw new Error(why ?? `响应没收完：${e?.cause?.message || e?.message || e}`); }
      } finally { clearTimeout(tHead); clearTimeout(tAll); }
    }
    if (type !== null) {
      const t = String(type).toLowerCase();
      const ok = /\.m?js$/.test(p) ? /\b(?:java|ecma)script\b/.test(t) : !/^text\/|\b(?:html|xml|json|javascript)\b/.test(t);
      if (!ok) throw new Error(`Content-Type 不对（${type || "没有"}）—— 回来的不像引擎文件`);
    }
    // 对面说了多长、收到的不是这么长 ⇒ 半截（切点正好落在语句边界上的半截脚本语法上挑不出毛病，只有长度看得出来）
    if (declared !== null && /^\d+$/.test(String(declared)) && Number(declared) !== buf.length) throw new Error(`只收到 ${buf.length} 字节，对面说的是 ${declared} 字节 —— 半截`);
    if (!buf.length || looksHtml(buf)) throw new Error("回来的是一张网页而不是引擎文件（门户页 / 登录页？）");
    const wrong = serveAssetBodyProblem(p, buf, (m) => { if (!noted.has(p)) { noted.add(p); log(`! ${p}：${m}`); } });
    if (wrong) throw new Error(`回来的不像引擎文件：${wrong}（门户页 / 出错页？）`);
    return buf;
  };
  /** pdf.js：API 里写的版本号，worker 里也得有同一个（运行时两边对不上会直接抛）。认不出版本号 ⇒ 不判。 */
  const pairOk = (got) => {
    const api = got.get(SERVE_PDFJS_PAIR[0]), worker = got.get(SERVE_PDFJS_PAIR[1]);
    if (!api || !worker) return true;
    const v = /apiVersion:"(\d+\.\d+\.\d+)"/.exec(api.toString("latin1"))?.[1];
    return !v || worker.includes(`"${v}"`);
  };
  const remoteGroup = async (g) => {
    for (let round = 0; ; round++) {
      const got = new Map(await Promise.all(g.map(async (p) => [p, await remoteOne(p)])));
      if (pairOk(got)) return got;
      if (round) throw new Error("pdf.js 的 API 与 worker 不是同一版（线上正在换版？稍后再试）");
    }
  };
  const put = (p, buf, index, gen) => {
    mkdirSync(dirname(fileOf(p)), { recursive: true });
    writeFileSync(fileOf(p), buf);
    index.files[p] = { sha256: sha(buf), bytes: buf.length, gen };
  };
  let pinTold = false;
  const tellPin = () => { if (pinTold) return; pinTold = true; log(`! 线上的 deck 引擎已经更新，这一版 CLI 记的还是旧的（v=${SERVE_DECK_STAGE_PIN}）：这次直接用线上的新版、不进缓存 —— 重新下载 space.mjs 更新 CLI 后，缓存与离线才会恢复`); };
  const resolveGroup = async (g) => {
    const have = cachedGroup(g);
    if (offline) { if (!have) throw Object.assign(new Error("offline_missing"), { code: "offline_missing" }); return have; }
    // 钉了内容哈希且缓存里那份对得上：内容不会变，不用联网
    if (have && g.length === 1 && g[0] === SERVE_DECK_STAGE_PATH && SERVE_DECK_STAGE_PIN) return have;
    let got;
    try { got = await remoteGroup(g); }
    catch (e) { if (have) { log(`! ${g[0]} 联网核对失败（${e.message}）—— 用本机缓存里的那一份`); return have; } throw e; }
    if (g[0] === SERVE_DECK_STAGE_PATH && !pinOk(g[0], sha(got.get(g[0])))) { tellPin(); return got; }
    if (root && !(have && g.every((p) => have.get(p).equals(got.get(p))))) {
      try { const index = readIndex(), gen = new Date().toISOString(); for (const p of g) put(p, got.get(p), index, gen); writeIndex(index); } catch { /* 缓存目录写不了：这次照常用，下次再取 */ }
    }
    return got;
  };
  const known = (() => { const a = serveAssetPaths(); return new Set([...a.deck, ...a.pdf]); })();
  return {
    cacheDir: root,
    has: (p) => known.has(p),
    async get(p) {
      if (mem.has(p)) return mem.get(p);
      const g = groupOf(p), key = g[0];
      if (!pending.has(key)) pending.set(key, resolveGroup(g).then((m) => { for (const [k, v] of m) mem.set(k, v); return m; }).finally(() => pending.delete(key)));
      return (await pending.get(key)).get(p);
    },
    /**
     * 把离线要用的文件**无条件重取**一遍（不管缓存里有没有）。pdf.js 的 API + worker 两份都取到、且是同一版才进缓存；
     * deck-stage 对不上这一版 CLI 钉的哈希 ⇒ 不进缓存，记在 stale 里。回 { total, fetched, kept, failed, stale, bytes, dir }（kept = 取回来与缓存里一样）。
     */
    async prefetch({ concurrency = 8 } = {}) {
      if (!root) throw new Error("prefetch 需要缓存目录");
      const all = [...known], got = new Map();
      const out = { total: all.length, fetched: 0, kept: 0, failed: [], stale: [], bytes: 0, dir: root };
      let next = 0;
      const worker = async () => { while (next < all.length) { const p = all[next++]; try { got.set(p, await remoteOne(p)); } catch (e) { out.failed.push(`${p}：${e.message}`); } } };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, all.length)) }, worker));
      if (got.has(SERVE_DECK_STAGE_PATH) && !pinOk(SERVE_DECK_STAGE_PATH, sha(got.get(SERVE_DECK_STAGE_PATH)))) { got.delete(SERVE_DECK_STAGE_PATH); out.stale.push(SERVE_DECK_STAGE_PATH); }
      const pair = SERVE_PDFJS_PAIR.filter((p) => got.has(p));
      if (pair.length === 2 && !pairOk(got)) { try { for (const [p, b] of await remoteGroup(SERVE_PDFJS_PAIR)) got.set(p, b); } catch (e) { for (const p of SERVE_PDFJS_PAIR) { got.delete(p); out.failed.push(`${p}：${e.message}`); } } }
      else if (pair.length === 1) got.delete(pair[0]); // 只取到一份：另一份的失败已记在 failed 里，这一份也不进缓存
      const index = readIndex(), gen = new Date().toISOString();
      for (const [p, buf] of got) {
        const old = cachedOne(p, index);
        if (old && old.equals(buf)) out.kept++; else out.fetched++;
        put(p, buf, index, gen); out.bytes += buf.length;
      }
      index.fetched_at = gen;
      writeIndex(index);
      return out;
    },
    /** 缓存里现在齐不齐（deck / pdf 各一格）—— 启动时打一行给人看。 */
    status() {
      const index = root ? readIndex() : null;
      const a = serveAssetPaths();
      const ok = (ps) => !!index && ps.every((p) => !!cachedOne(p, index)) && !!cachedGroup(SERVE_PDFJS_PAIR.filter((p) => ps.includes(p)), index);
      return { deck: ok(a.deck), pdf: ok(a.pdf) };
    },
  };
};

// ── 本地运行时的数据与身份（线上 data/service.ts 的同一套规则，落在被 serve 的目录里）────────────────────────
// 目录里的约定（docs/local-runtime.md 是完整说明）：
//   _data/<表>.json            底表：行数组，或 {columns, rows}（data pull --json 的形状；可带下面那些设置键）
//   _data/<表>.meta.json       这张表的设置（可选）：append_open / members_only / append_role / append_review / reader_rows / expose / group_cols /
//                              identity / identity_visibility / per_reader / vote_key / form / amount / columns / revision
//   .space/viewer.json         本地身份（可选）：{name, role, id, avatar, title, profile}
//   .space/state.json          修订号与授权状态：{data_revision, tables: {<表>: {revision, sha}}, me: {<身份>: true|false}}
//   .space/data/<表>.rows.json 读者 / 成员写回的行（与线上 proposal_data_rows 一行对一行；底表文件不动）
//   .space/files/<表>/         上传的图片：<file_id>.<ext> + index.json
// `.space/` 以点开头：push / quick 的遍历不带它，serve 也不把它当静态文件出。
export const SERVE_STATE_DIR = ".space";
const SERVE_ROLES = ["owner", "editor", "viewer"];
const SERVE_SETTINGS = ["append_open", "members_only", "append_role", "append_review", "reader_rows", "expose", "group_cols", "identity", "identity_visibility", "per_reader", "vote_key", "form", "amount", "revision"];
const SERVE_READBACK = new Set(["_author", "_row_id", "_at", "_status", "_mine", "_by", "_edited", "_edited_at", "_base", ...LOCAL_PURE.SERVER_ROW_KEYS]);
const SERVE_B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
let serveSeq = 0;
/** 行 / 图片的 id：与线上同形（26 位 ULID —— 前 10 位是毫秒时刻，后 16 位随机），按 id 排序 = 按时间排序。 */
export const serveRowId = (ms = Date.now()) => {
  let t = "", n = ms;
  for (let i = 0; i < 10; i++) { t = SERVE_B32[n % 32] + t; n = Math.floor(n / 32); }
  const rnd = createHash("sha256").update(`${ms}:${process.pid}:${++serveSeq}:${Math.random()}`).digest();
  let r = "";
  for (let i = 0; i < 16; i++) r += SERVE_B32[rnd[i] % 32];
  return t + r;
};
/**
 * 本地身份：`--as <名字>` / `--role`（传进来的 override）盖过 `<目录>/.space/viewer.json`；都没有 = 匿名读者。
 * role（owner / editor / viewer）= 工作区成员那一档；不写 = 读者。key 是这个身份在本地数据里的稳定标识（没给 id 就由名字算）。
 */
export const serveViewer = (root, override = null) => {
  let file = {}, problem = null;
  // `.space/` 或 viewer.json 是符号链接 ⇒ 不读（当没写）：本地状态不跟着链接走，免得把目录外某个 JSON 里的 name / title 当成身份回给页面。
  // 只读普通文件（lstat 不会卡；直接读一个管道会把启动卡死）。有这个文件但用不了 ⇒ 当没写，原因记在 problem 里（serve 会说一声，不悄悄变匿名）。
  const dir = join(root, SERVE_STATE_DIR), f = join(dir, "viewer.json");
  let st = null;
  try { st = lstatSync(dir).isSymbolicLink() ? "link" : lstatSync(f); } catch { /* 没有 = 匿名 */ }
  if (st === "link" || st?.isSymbolicLink()) problem = "是符号链接（本地状态不跟着链接读）";
  else if (st && !st.isFile()) problem = "不是普通文件";
  else if (st) {
    try { const j = JSON.parse(readFileSync(f, "utf8").replace(/^\uFEFF/, "")); if (j && typeof j === "object" && !Array.isArray(j)) file = j; else problem = "不是一个 JSON 对象（要是 {\"name\": …, \"role\": …}）"; }
    catch (e) { problem = `不是合法的 JSON（${String(e?.message || e).slice(0, 80)}）`; }
  }
  const v = { ...file, ...Object.fromEntries(Object.entries(override ?? {}).filter(([, x]) => x !== undefined && x !== null)) };
  const name = typeof v.name === "string" && v.name.trim() ? v.name.trim().slice(0, 64) : null;
  const role = SERVE_ROLES.includes(v.role) ? v.role : null;
  // id 会被拿去当对象的键（state.json 的 me）：`__proto__` 这类保留字不收（按没写 id 处理）
  const key = typeof v.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v.id) && !["__proto__", "constructor", "prototype"].includes(v.id) ? v.id : name ? createHash("sha256").update(name).digest("hex").slice(0, 12) : "local";
  const title = typeof v.title === "string" && v.title ? v.title : null;
  // profile：线上只有开了「成员实名 + 岗位」的工作区，space.viewer() 才多回 id / name / title —— 本地写了 title（或 profile:true）才算开着
  return { name, role, key, avatar: typeof v.avatar === "string" && v.avatar ? v.avatar : null, title, profile: v.profile === true || !!title, problem };
};
/** 认图：只收 JPG / PNG / WebP / GIF（看文件头，不看后缀），顺带读出宽高。认不出回 null。本地不重新编码、不做缩略图（线上会压到长边 1600）。 */
export const serveImageInfo = (b) => {
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return { ext: "png", mime: "image/png", width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length >= 10 && /^GIF8[79]a$/.test(b.toString("latin1", 0, 6))) return { ext: "gif", mime: "image/gif", width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (b.length >= 30 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    const kind = b.toString("latin1", 12, 16);
    if (kind === "VP8X") return { ext: "webp", mime: "image/webp", width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (kind === "VP8 ") return { ext: "webp", mime: "image/webp", width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") { const n = b.readUInt32LE(21); return { ext: "webp", mime: "image/webp", width: 1 + (n & 0x3fff), height: 1 + ((n >>> 14) & 0x3fff) }; }
    return null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { ext: "jpg", mime: "image/jpeg", width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
      i += 2 + b.readUInt16BE(i + 2);
    }
    return { ext: "jpg", mime: "image/jpeg", width: 0, height: 0 };
  }
  return null;
};
const NODE_FS = { readFileSync, existsSync, statSync, lstatSync, readdirSync, writeFileSync, mkdirSync };
// 同一个目录的「读状态 → 改 → 写回」排成一队（模块级：同一进程里对同一个目录起了两个处理器也排同一队）。
// 进队之前请求体已经读完，队里的每一段都是同步的 —— 不会有两个请求各读一份旧状态、后写的盖掉先写的。
const serveQueues = new Map();
const serveLocked = (key, fn) => {
  const run = (serveQueues.get(key) ?? Promise.resolve()).then(fn);
  const tail = run.then(() => {}, () => {});
  serveQueues.set(key, tail);
  tail.then(() => { if (serveQueues.get(key) === tail) serveQueues.delete(key); });
  return run;
};
/**
 * 在底表文件的**原文**上只动一行：改（update）/ 删（delete）第 index 行，或在末尾加一行（insert）。
 *   · 改：这一行里只换**值变了的那几格**的字节；没动的格（超出双精度的大整数 `12345678901234567890`、`\u4e2d` 这样的转义写法、
 *     `1.50`、嵌套的对象、重复的键）一个字节都不动。行里原来没有的键接在这一行末尾，照这一行自己的分隔写法。
 *   · 删 / 加：别的行、列声明、缩进、空行、换行符（CRLF）原样；新加的行照最后一行的写法（单行 / 多行、冒号逗号后有没有空格）。
 * 回新的文本。原文的写法扫不明白（行不是对象、不在末尾加行 …）⇒ 回 null —— 调用方**拒绝**这次改动，不整份重排。
 * 只扫结构（字符串、括号深度），不解释值；`arrayDoc` = 文件本身是行数组，否则是 `{…, "rows": [...]}`（键写成转义的也认；写了两遍的认最后一个，与 JSON.parse 相同）。
 * `text` 不带 BOM（调用方读的时候去掉、写的时候加回）。
 */
export const serveJsonRowsPatch = (text, arrayDoc, { op, index, row }) => {
  let i = 0;
  const n = text.length;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const ws = () => { while (i < n && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) i++; };
  const str = () => { i++; while (i < n && text[i] !== '"') i += text[i] === "\\" ? 2 : 1; i++; };
  const skip = () => {
    ws();
    if (text[i] === '"') return str();
    if (text[i] === "{" || text[i] === "[") {
      let depth = 0;
      do { const ch = text[i]; if (ch === '"') { str(); continue; } if (ch === "{" || ch === "[") depth++; else if (ch === "}" || ch === "]") depth--; i++; } while (depth > 0 && i < n);
      return undefined;
    }
    while (i < n && !/[\s,\]}]/.test(text[i])) i++;
    return undefined;
  };
  /** 扫 i 处的一个对象：成员的键（解码后）与键、值在原文里的位置。i 停在 `}` 之后。写法不认识 ⇒ null。 */
  const members = () => {
    if (text[i] !== "{") return null;
    const open = i;
    i++;
    const list = [];
    ws();
    if (text[i] === "}") { i++; return { open, close: i - 1, list }; }
    for (;;) {
      ws();
      if (text[i] !== '"') return null;
      const ks = i; str();
      const ke = i;
      let key;
      try { key = JSON.parse(text.slice(ks, ke)); } catch { return null; }
      ws();
      if (text[i] !== ":") return null;
      i++; ws();
      const vs = i; skip();
      if (i === vs || i > n) return null;
      list.push({ key, ks, ke, vs, ve: i });
      ws();
      if (text[i] === ",") { i++; continue; }
      if (text[i] !== "}") return null;
      i++;
      return { open, close: i - 1, list };
    }
  };
  ws();
  if (!arrayDoc) {
    const top = members();
    const rowsAt = top?.list.filter((m) => m.key === "rows").pop();
    if (!rowsAt) return null;
    i = rowsAt.vs;
  }
  if (text[i] !== "[") return null;
  const aOpen = i;
  i++;
  const spans = [];
  let aClose = -1;
  for (;;) {
    ws();
    if (i >= n) return null;
    if (text[i] === "]") { aClose = i; break; }
    const a = i; skip();
    if (i === a) return null;
    spans.push([a, i]);
    ws();
    if (text[i] === ",") { i++; continue; }
    if (text[i] !== "]") return null;
  }
  /** 一行（对象）的写法：`{` 后的空白、键与值之间、两格之间、`}` 前的空白 —— 都是原文里抄来的，CRLF、制表符缩进自然跟着走。 */
  const styleAt = (at, end) => {
    i = at;
    const m = text[at] === "{" ? members() : null;
    if (!m || i !== end) return null;
    const L = m.list;
    if (!L.length) return { m, pad: "", colon: ":", sep: ",", end: "" };
    const pad = text.slice(m.open + 1, L[0].ks), colon = text.slice(L[0].ke, L[0].vs);
    return { m, pad, colon, sep: L.length > 1 ? text.slice(L[0].ve, L[1].ks) : `,${/[\r\n]/.test(pad) ? pad : /\s$/.test(colon) ? " " : ""}`, end: text.slice(L[L.length - 1].ve, m.close) };
  };
  const cellsOf = (entries, st) => entries.map(([k, v]) => JSON.stringify(k) + st.colon + JSON.stringify(v));
  if (op === "update") {
    const sp = spans[index];
    if (!sp) return null;
    const st = styleAt(sp[0], sp[1]);
    if (!st) return null;
    let old;
    try { old = JSON.parse(text.slice(sp[0], sp[1])); } catch { return null; }
    if (Object.keys(old).some((k) => !Object.hasOwn(row, k))) return null; // 改行只换值 / 加键，不删键
    const edits = [], added = [];
    for (const [k, v] of Object.entries(row)) {
      if (!Object.hasOwn(old, k)) { added.push([k, v]); continue; }
      if (JSON.stringify(old[k]) === JSON.stringify(v)) continue;
      const at = st.m.list.filter((x) => x.key === k).pop(); // 键写了两遍：生效的是最后一个
      if (!at) return null;
      edits.push([at.vs, at.ve, JSON.stringify(v)]);
    }
    if (added.length) {
      const L = st.m.list;
      if (!L.length) edits.push([sp[0], sp[1], `{${cellsOf(added, st).join(st.sep)}}`]);
      else edits.push([L[L.length - 1].ve, L[L.length - 1].ve, cellsOf(added, st).map((c) => st.sep + c).join("")]);
    }
    let out = text;
    for (const [from, to, by] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, from) + by + out.slice(to);
    return out;
  }
  if (op === "delete") {
    const sp = spans[index];
    if (!sp) return null;
    if (spans.length === 1) return text.slice(0, aOpen + 1) + text.slice(aClose); // 最后一行也删了：留一个干净的 []
    if (index > 0) return text.slice(0, spans[index - 1][1]) + text.slice(sp[1]);
    return text.slice(0, sp[0]) + text.slice(spans[1][0]);
  }
  if (op === "insert") {
    if (index !== spans.length) return null;
    if (!spans.length) {
      const one = JSON.stringify(row);
      if (!/[\r\n]/.test(text)) return text.slice(0, aOpen + 1) + one + text.slice(aClose); // 单行文件：[{…}]
      const lead = /(?:^|\n)([ \t]*)[^\r\n]*$/.exec(text.slice(0, aOpen))?.[1] ?? "";
      const unit = /\n([ \t]+)\S/.exec(text)?.[1] ?? "  ";
      return text.slice(0, aOpen + 1) + eol + lead + unit + one + eol + lead + text.slice(aClose);
    }
    const last = spans[spans.length - 1];
    const st = styleAt(last[0], last[1]);
    if (!st) return null; // 别的行不是 {列: 值}（数组的数组）：加一个对象进去就成了两种写法混在一起
    const lead = text.slice(aOpen + 1, spans[0][0]);
    const between = spans.length > 1 ? text.slice(spans[spans.length - 2][1], last[0]) : `,${/[\r\n]/.test(lead) ? lead : ""}`;
    const entries = Object.entries(row);
    const one = entries.length && st.m.list.length ? `{${st.pad}${cellsOf(entries, st).join(st.sep)}${st.end}}` : JSON.stringify(row);
    return text.slice(0, last[1]) + between + one + text.slice(last[1]);
  }
  return null;
};
/** push / quick 上传时遍历目录的那个函数（定义在下面的 walk）：从这里导出给测试用，验证 `.space/` 与点文件不会被带上去。 */
export const servePushWalk = (root, o) => walk(root, o);
/**
 * 兜底找文件要的「包里有哪些文件」：每个 404 都把整个目录走一遍太贵（大目录、页面里一串写错的地址）。走一遍记下来，
 * 走过的目录 mtime 都没变就接着用（加、删、改名都会动所在目录的 mtime）。刚动过的目录不记 —— mtime 粒度粗的文件系统上，
 * 同一拍里的改动看不出来。
 */
export const createServeWalkCache = (root, walkFn = walk, { racyMs = 2000, now = Date.now } = {}) => {
  let memo = null;
  const mt = (d) => { try { return statSync(d).mtimeMs; } catch { return -1; } };
  return () => {
    if (memo && memo.dirs.every(([d, m]) => mt(d) === m)) return memo.list;
    const dirs = [], at = now();
    const list = walkFn(root, { dirs });
    memo = dirs.length && dirs.every(([, m]) => at - m > racyMs) ? { list, dirs } : null;
    return list;
  };
};
/**
 * 一个目录里有哪些名字（NFC 写法 → 磁盘上的原名）。serve 每个请求的每一段路径都要问一次（见 exactPath）：根目录里一万个文件时，
 * 每次都 readdir + 逐个规整要 8 毫秒 —— 记下来，目录的 mtime 没变就接着用（加、删、改名都会动它）。刚动过的目录不记
 * （mtime 粒度粗的文件系统上同一拍里的改动看不出来）。目录读不了 ⇒ null。最多记 `max` 个目录。
 */
export const createServeDirNames = ({ racyMs = 2000, now = Date.now, max = 512, readdir = readdirSync, mtimeOf = (d) => statSync(d).mtimeMs } = {}) => {
  const memo = new Map();
  return (dir) => {
    let mtime;
    try { mtime = mtimeOf(dir); } catch { return null; }
    const hit = memo.get(dir);
    if (hit && hit.mtime === mtime) return hit.names;
    let list;
    try { list = readdir(dir); } catch { return null; }
    const names = new Map();
    for (const n of list) { const k = n.normalize("NFC"); if (!names.has(k)) names.set(k, n); }
    memo.delete(dir);
    if (now() - mtime > racyMs) { if (memo.size >= max) memo.delete(memo.keys().next().value); memo.set(dir, { mtime, names }); }
    return names;
  };
};
/** 文件的第 start–end 字节（含两端）：Range 请求只读要的那一段，不把整部视频读进内存。 */
const serveReadSlice = (file, start, end) => {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.allocUnsafe(end - start + 1);
    let n = 0;
    while (n < buf.length) { const got = readSync(fd, buf, n, buf.length - n, start + n); if (!got) break; n += got; }
    return buf.subarray(0, n);
  } finally { closeSync(fd); }
};
/**
 * serve 用哪份 manifest：给了 `--manifest` 就是它；没给 ⇒ 包根的 manifest.json（认得出是活页 manifest 时），与 push / pull 同一条规矩。
 * 被当成 manifest 的那个文件 push 不上传 ⇒ 线上没有它，本地也不当页面的文件出（manifestFile = 它在包里的路径）。
 * 包根那份认不出（PWA 清单）/ 不是 JSON ⇒ 当普通文件，manifest 为空。
 */
export const serveManifestOf = (dir, mPath = null) => {
  if (mPath) {
    const rel = relative(resolve(dir), resolve(mPath)).split("\\").join("/");
    return { manifest: JSON.parse(readFileSync(mPath, "utf8")), manifestFile: rel && !/^(\.\.(\/|$)|\/|[a-zA-Z]:)/.test(rel) ? rel : null, note: null };
  }
  const file = join(dir, PACKAGE_MANIFEST);
  if (!existsSync(file) || !statSync(file).isFile()) return { manifest: {}, manifestFile: null, note: null };
  let parsed;
  try { parsed = JSON.parse(readFileSync(file, "utf8")); }
  catch (e) { return { manifest: {}, manifestFile: null, note: `! 包根 ${PACKAGE_MANIFEST} 不是合法 JSON（${e.message}）—— 本地当普通文件出；push 会直接拒绝（要当普通文件传就改个名字）` }; }
  const m = asPackageManifest(parsed);
  return m
    ? { manifest: m, manifestFile: PACKAGE_MANIFEST, note: `→ 使用包根 ${PACKAGE_MANIFEST} 作 manifest（与 push 相同：这个文件不上传，本地也不当页面的文件出）${typeof m.entry === "string" ? `，入口 ${m.entry}` : ""}` }
    : { manifest: {}, manifestFile: null, note: `→ 包根 ${PACKAGE_MANIFEST} 看着不是活页 manifest（像 PWA 清单），当普通文件出；要指定 manifest 用 --manifest` };
};
// ── 本地 serve 写文件 / 跨进程互斥 / 路径不出目录 的几个小工具（只有 serve 这一段用；import 单独一行，不动文件头那一行）──
import { Script as VmScript } from "node:vm";
import { spawnSync } from "node:child_process";
const serveSleepSync = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* 不支持就不等 */ } };
/**
 * 原子写：先写同目录的临时文件，再改名盖过去。进程中途被杀 / 磁盘写满，原文件要么还是旧的、要么是完整的新的，不会剩半截
 * （以前直接 writeFileSync：写到一半被 Ctrl+C，用户的 `_data/<表>.json` 就是截断的）。
 * `follow`：目标是符号链接时写到它指的那个文件里（底表文件）；否则把链接本身换成普通文件（`.space/` 里的状态文件不跟链接走）。
 */
export const serveWriteAtomic = (file, data, { follow = false } = {}) => {
  let target = file, mode;
  if (follow) { try { target = realpathSync(file); } catch { /* 新文件 */ } }
  try { const st = lstatSync(target); if (st.isFile()) mode = st.mode & 0o7777; } catch { /* 新文件 */ }
  const tmp = join(dirname(target), `.${basename(target)}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`);
  try {
    writeFileSync(tmp, data, mode === undefined ? {} : { mode: mode & 0o777 });
    // 创建时给的权限会被 umask 削掉（0664 的文件在 umask 022 下写回去成了 0644）：写完再明着设一次，原文件是什么权限就还是什么
    if (mode !== undefined) chmodSync(tmp, mode);
    for (let i = 0; ; i++) {
      try { renameSync(tmp, target); break; }
      catch (e) { if (i >= 5 || !["EPERM", "EBUSY", "EACCES"].includes(e.code) || process.platform !== "win32") throw e; serveSleepSync(15 * (i + 1)); } // Windows：对方正开着这个文件
    }
  } catch (e) { try { unlinkSync(tmp); } catch { /* 没写出来 */ } throw e; }
};
/**
 * 跨进程的目录锁（`.space/lock`）：同一个目录起了两个 serve（一边一个身份地看，是最自然的用法）时，「读状态 → 改 → 写回」不能两边各读各的。
 * 排它地创建锁文件拿锁，用完删掉。锁的主人死了（进程号不在了）、锁放了太久、或者它的时间在将来 ⇒ 当它过期：先把它**改名**挪走再重新抢
 * （改名是原子的 —— 两个进程同时发现它过期，只有一个挪得动）。回一个「放锁」的函数。
 * 等不到（`waitMs`）⇒ 抛 `local_busy`；那个位置上不是普通文件（符号链接 / 目录 / 管道）或过期的锁挪不走 ⇒ 抛 `local_lock_invalid`，都不会一直转。
 */
export const serveDirLock = async (lockFile, { staleMs = 30_000, waitMs = 20_000, futureMs = 5000 } = {}) => {
  const token = `${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}`;
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
  const peek = () => { try { return JSON.parse(readFileSync(lockFile, "utf8")); } catch { return null; } };
  const invalid = (why) => Object.assign(new Error(why), { code: "local_lock_invalid" });
  const started = Date.now();
  for (let round = 0; ; round++) {
    // 每一轮（第一轮除外）先看期限、再让出一拍：下面任何一条「再试一次」的路都经过这里 —— 不会有不睡觉、不看表的空转
    //（以前两条路直接 continue：锁是个断掉的符号链接、或过期的锁在一个写不了的目录里挪不走，进程就 100% CPU 转到天荒地老）。
    if (round) {
      if (Date.now() - started > waitMs) throw Object.assign(new Error("另一个 serve 进程一直占着这个目录的锁"), { code: "local_busy" });
      await new Promise((ok) => setTimeout(ok, 2 + Math.random() * 8));
    }
    let made = null;
    try { writeFileSync(lockFile, JSON.stringify({ pid: process.pid, token, at: new Date().toISOString() }), { flag: "wx" }); break; }
    catch (e) { made = e; }
    // 那个位置上有东西。锁文件也是目录里的东西（可能是别人给的包里带的）：只认普通文件 —— 符号链接（哪怕是断的）、目录、管道一律不碰，报出来。
    let st;
    try { st = lstatSync(lockFile); } catch (e) { if (e.code === "ENOENT" && made.code === "EEXIST") continue; throw made.code === "EEXIST" ? e : made; } // 刚被放掉：下一轮再抢
    if (st.isSymbolicLink()) throw invalid("是个符号链接");
    if (!st.isFile()) throw invalid(st.isDirectory() ? "是个目录" : "不是普通文件");
    if (made.code !== "EEXIST") throw made;
    const age = Date.now() - st.mtimeMs;
    const held = peek();
    // 过期：主人的进程不在了、放了太久、或者修改时间在「将来」（本机的进程写不出这种锁 —— 包里带来的 / 改过时间的，不等它）。
    // 读不出主人（对方刚建出来还没写完）⇒ 等一小会儿，放了 2 秒还读不出才算坏锁。进程号得是正整数才拿去问系统。
    const stale = age < -futureMs || (held && Number.isInteger(held.pid) && held.pid > 0 ? !alive(held.pid) || age > staleMs : age > 2000);
    if (!stale) continue;
    if ((peek()?.token ?? null) !== (held?.token ?? null)) continue; // 刚换了主人
    // 先把过期的锁**改名**挪走再重新抢（改名是原子的：两个进程同时发现它过期，只有一个挪得动）
    const aside = `${lockFile}.${token}.stale`;
    try { renameSync(lockFile, aside); }
    catch (e) {
      if (e.code === "ENOENT") continue; // 别人先挪走了
      if (process.platform === "win32" && ["EPERM", "EBUSY", "EACCES"].includes(e.code)) continue; // 对方正开着它：下一轮（有期限）
      throw invalid(`已经过期，但挪不走（${e.code || e.message}）`); // 目录写不了：再转多少轮也一样
    }
    // 挪走的要是已经不是那把过期的锁（别人抢先清掉它、第三个进程刚拿到新锁）⇒ 原样放回去（硬链接：那个位置已经有锁就放不回，也不会盖掉谁）
    let moved = null;
    try { moved = JSON.parse(readFileSync(aside, "utf8")); } catch { /* 读不出 = 坏锁 */ }
    if ((moved?.token ?? null) !== (held?.token ?? null)) { try { linkSync(aside, lockFile); } catch { /* 位置上已经有新锁 */ } }
    try { unlinkSync(aside); } catch { /* 已经不在了 */ }
  }
  return () => { try { if (peek()?.token === token) unlinkSync(lockFile); } catch { /* 已经被当成过期的挪走了 */ } };
};
/**
 * `abs` 解析掉符号链接之后还在 `realRoot` 里面吗？在 ⇒ 回它相对 realRoot 的路径（`/` 分隔）；不在 / 断链 ⇒ null。
 * 页面包里带一个 `l -> ../../.ssh` 的链接，页面脚本就能 `fetch('/l/id_ed25519')` —— 所以凡是按请求路径出文件的地方都要过这一道。
 */
export const serveRealRel = (realRoot, abs) => {
  let real;
  try { real = realpathSync(abs); } catch { return null; }
  const rel = relative(realRoot, real);
  if (!rel || rel.split(/[\\/]/)[0] === ".." || /^(?:[\\/]|[a-zA-Z]:)/.test(rel)) return null;
  return rel.split("\\").join("/");
};
/**
 * Host 白名单（挡 DNS 重绑定：别的站把自己的域名解析到 127.0.0.1 之后，浏览器发来的 Host 仍是它自己的域名）。
 * 回环地址的三个名字任何端口都认（经 ssh -L / 编辑器的端口转发进来时，浏览器里的端口与监听的端口本来就不一样）；
 * 别的名字（隧道的域名、hosts 里起的别名）要 `--allow-host 名字[:端口]` 逐个写明，写了端口就只认那个端口。没有通配。
 */
export const serveHostRules = (list = []) => {
  const rules = [];
  for (const raw of list) {
    const v = String(raw ?? "").trim().toLowerCase();
    const m = /^(\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)(?::(\d{1,5}))?$/.exec(v);
    if (!m) throw new Error(`--allow-host 要写成 主机名 或 主机名:端口（不收通配符、协议、路径）：${JSON.stringify(String(raw))}`);
    rules.push({ name: m[1], port: m[2] === undefined ? null : Number(m[2]) });
  }
  return (hostHeader) => {
    const m = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(String(hostHeader ?? "").toLowerCase());
    if (!m) return false;
    if (m[1] === "127.0.0.1" || m[1] === "localhost" || m[1] === "[::1]") return true;
    const port = m[2] === undefined ? null : Number(m[2]);
    return rules.some((r) => r.name === m[1] && (r.port === null || r.port === port));
  };
};
/** 上传的图片只有这几种（serveImageInfo 认得出的）。取图时扩展名与 Content-Type 都从这张表来，不用 index.json 里写的。 */
const SERVE_IMAGE_MIME = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
/**
 * `.space/files/<表>/index.json` 里的一项，**核过才用**。`.space/` 与 `_data/` 里的东西一律当不可信的输入：这个目录可能是从别人给的包里解出来的。
 *   · 图片号得是线上的形状（P.FILE_ID），而且是 index 自己的键（不是 `constructor` 这类继承来的）；
 *   · `ext` 要拼进文件路径：只认 `^[a-z0-9]{1,8}$` 里上传时会写的那几种（以前原样拼 ⇒ `"ext": "/../../outside/secret.txt"` 就把目录外的文件当图片回给了匿名读者）；
 *   · Content-Type 由 ext 定（index 里写 `text/html` 不作数）；其余字段只收短字符串 / null。
 * 不合格 ⇒ null（当没有这张图）。
 */
export const serveFileEntry = (index, id) => {
  const raw = index && typeof index === "object" && !Array.isArray(index) && typeof id === "string" && LOCAL_PURE.FILE_ID.test(id) && Object.hasOwn(index, id) ? index[id] : null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.ext !== "string" || !/^[a-z0-9]{1,8}$/.test(raw.ext) || !Object.hasOwn(SERVE_IMAGE_MIME, raw.ext)) return null;
  if (typeof raw.field !== "string" || !raw.field || raw.field.length > 64) return null;
  const str = (v) => (typeof v === "string" && v && v.length <= 128 ? v : null);
  return { field: raw.field, ext: raw.ext, mime: SERVE_IMAGE_MIME[raw.ext], bytes: Number.isSafeInteger(raw.bytes) && raw.bytes >= 0 ? raw.bytes : 0, by_user_id: str(raw.by_user_id), visitor_id: str(raw.visitor_id), row_id: str(raw.row_id) };
};
/** 本地存上传图片的上限（每个被 serve 的目录）：到了就按线上「图片存满了」的错误码拒，免得一个页面把磁盘写满。 */
export const SERVE_UPLOAD_CAP = { files: 500, bytes: 200 * 1024 * 1024 };
class ServeError extends Error {
  constructor(status, code, message, fix, extra) { super(message); this.status = status; this.code = code; this.fix = fix; this.extra = extra; }
}
// 线上抛给页面的错误与回执里的话：一律从生成段的 LOCAL_HOSTED 取（scripts/gen-local-runtime.mjs 从 src/data/service.ts / files.ts / routes.ts 摘的），
// 这里不再手抄 —— 线上改了措辞，重新生成就跟上；只有「本地才有」的话（local_*、host_not_allowed、本地上限的 fix）写在这个文件里。
const serveFill = (s, v = {}) => (s == null ? undefined : String(s).replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(v, k) ? String(v[k] ?? "") : m)));
/** 线上的那一个错误。pick：源头是 `a ? x : y` 的那一句取哪一支（0 = x，1 = y）；fix 传了就换掉线上的 fix（只给本地才说得通的地方用）。 */
const serveHosted = (key, vars, { pick = 1, fix } = {}) => {
  const e = LOCAL_HOSTED.errors[key], one = (x) => (Array.isArray(x) ? x[pick] : x);
  return new ServeError(e.status, e.code, serveFill(one(e.message), vars), fix !== undefined ? fix : serveFill(one(e.fix), vars));
};
const serveText = (key, vars) => serveFill(LOCAL_HOSTED.texts[key], vars);

/**
 * 本地服务器的请求处理器（可 import 测试）。`root` = 包目录。
 *   closed    模拟「没开写回」的表名集合（`--closed a,b`；meta 里写 append_open:false 同效）
 *   viewer    本地身份的覆盖（`--as` / `--role`）：{name, role, id}
 *   offline   true ⇒ deck / PDF 引擎只从缓存出，绝不联网
 *   cacheDir  引擎缓存目录（缺省 ~/.space/assets；传了 fetchAsset 而没传它 ⇒ 不落盘）
 *   allowHosts 回环地址之外还认的 Host（`--allow-host 名字[:端口]`，可多个；见 serveHostRules）
 *   queueKey  进程内排队用的键（缺省 = 目录）。只给测试用：两个处理器给不同的键 = 模拟两个进程，互斥就只剩 `.space/lock`
 * 页面够得着的两组地址都认，回的形状与线上逐字段相同：
 *   内容域那一组  GET ./_data/<表>.json · GET ./_data/<表>/query?q= · POST ./_data/<表>（JSON / 普通表单）· DELETE ./_data/<表>/<row_id> ·
 *                 POST ./_data/<表>/_edit · POST ./_data/<表>/_import（本地不解析文件，回线上「没开通」那一句）
 *   SDK 那一组    /api/proposals/local/data/<表>[?view=page] · …/rows · …/rows/<id>/withdraw · …/edit · …/files[/<id>] · …/data/_viewer · /api/proposals/local/me
 * 另有 `/_space/rev`（数据修订号，本地 SDK 轮询它实现 onUpdated）与 `/_ai/*`（503 ai_unavailable）。
 */
export const createServeHandler = (root, { closed = new Set(), log = () => {}, manifest = {}, manifestFile = null, fetchAsset, viewer = null, offline = false, cacheDir, now = () => new Date(), uploadCap = SERVE_UPLOAD_CAP, allowHosts = [], queueKey, allowServiceWorker = false, archive = null } = {}) => {
  const P = LOCAL_PURE;
  const hostAllowed = serveHostRules(allowHosts);
  // `archive`（只有 `view` 传）：这个目录不在磁盘上，是从一份归档换算出来的只读目录 ——
  //   fs       读文件的那几个函数（内存里的 `_data/` 与 `.space/`；写的两个一律抛错）
  //   statics  这一版的文件：{entry, find(rel), read(file), open(file, range)}，按线上内容路由的规则出（入口、找不到时的兜底匹配、Range、超过上限的 HTML 不加 SDK）
  //   frameAncestors  框着这一页的查看器外框的源（CSP 的 frame-ancestors）
  // 开着时：每一种写都按线上「这张表不收」的形状拒绝、什么都不落；读、判权、取图与普通目录走的是同一套代码。
  const readOnly = !!archive;
  const { readFileSync, existsSync, statSync, lstatSync, readdirSync, writeFileSync, mkdirSync } = archive?.fs ?? NODE_FS;
  const frozen = new Map(); // 只读时：表名 → 开过的表（归档不会变，不必每个请求重新解析）
  const assets = createServeAssets({ cacheDir: cacheDir === undefined ? (fetchAsset ? null : serveAssetCacheDir()) : cacheDir, offline, fetchAsset, log });
  const deck = manifest && manifest.kind === "deck";
  const base = resolve(root);
  const stateDir = join(base, SERVE_STATE_DIR);
  const walked = createServeWalkCache(base);
  const namesIn = createServeDirNames();
  const walkFresh = () => walk(base);
  // 兜底查找的候选（清单没变就是同一个数组 ⇒ 不用每个 404 都重排一遍）
  const candidateMemo = new WeakMap();
  const candidatesOf = (list, notServed) => { let c = candidateMemo.get(list); if (!c) { c = list.map((f) => ({ path: f.rel, abs: f.abs })).filter((f) => !notServed(f.path)); candidateMemo.set(list, c); } return c; };
  let realBaseMemo = null;
  const realBase = () => (realBaseMemo ??= realpathSync(base));
  const send = (res, status, headers, body) => { res.writeHead(status, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers }); res.end(body); };
  const json = (res, status, obj, extra = {}) => send(res, status, { "Content-Type": "application/json; charset=utf-8", ...extra }, JSON.stringify(obj));
  const errBody = (e) => ({ error: { code: e.code, message: e.message, ...(e.fix ? { fix: e.fix } : {}), ...(e.extra ?? {}) } });
  const isSvcErr = (e) => e instanceof ServeError || (!!e && typeof e.code === "string" && Number.isInteger(e.status));
  /** `/api/proposals/…/rows` 与 `/edit` 的错误形状（data/routes.ts）：多一项 issues（没有就是 []）。两个例外与线上相同：
   *  读者被 members_only 挡回（线上给 login_url，本地没有登录这回事）、认不出编辑者（editorRequiredBody）—— 这两种不带 issues。 */
  const apiErr = (res, e) => json(res, e.status, { error: { code: e.code, message: e.message, ...(e.fix ? { fix: e.fix } : {}), ...(e.bare || e.code === "members_only" ? {} : { issues: e.issues ?? [] }), ...(e.extra?.detail ? { detail: e.extra.detail } : {}) } });
  const H = serveHosted, T = serveText;
  // 普通表单的错误：读者在看的是整页 ⇒ 与线上（data/routes.ts 的 fail）同一页人话 + 回去的链接，不是一屏 JSON。
  const formErr = (res, status, code, message, fix, back) => {
    const esc = (v) => String(v).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
    send(res, status, { "Content-Type": "text/html; charset=UTF-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'", "Referrer-Policy": "same-origin" },
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(T("route.form_fail_title"))}</title>`
      + `<body style="font:16px/1.6 system-ui,sans-serif;margin:2em 1.25em"><p><b>${esc(message)}</b></p>${fix ? `<p>${esc(fix)}</p>` : ""}<p data-space-error="${esc(code)}"><a href="${esc(back)}">${esc(T("route.back"))}</a></p>`);
  };
  const readBody = (req, limit = 1 << 20) => new Promise((ok, no) => { const cs = []; let n = 0; req.on("data", (c) => { n += c.length; if (n > limit) { no(new Error("too_large")); req.destroy(); } else cs.push(c); }); req.on("end", () => ok(Buffer.concat(cs))); req.on("error", no); });
  const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  /** 没有原型的表：键是页面 / 身份文件给的名字（`__proto__`、`constructor` 也只是普通的键）。 */
  const bare = (o) => Object.assign(Object.create(null), isObj(o) ? o : {});
  /** `.space/` 第一次写东西时放一个 `.gitignore`（内容 `*`）：本地状态里有读者交的行，不该被顺手提交进版本库。 */
  const ensureStateDir = () => {
    const ignore = join(stateDir, ".gitignore");
    if (!inState(stateDir)) throw stateBroken();
    let st = null;
    try { st = lstatSync(stateDir); } catch { /* 还没有 */ }
    if (st && !st.isDirectory()) throw stateInvalid(stateDir, "不是一个目录");
    if (existsSync(ignore)) return;
    mkdirSync(stateDir, { recursive: true });
    serveWriteAtomic(ignore, "# space-cli serve 的本地状态（读者行、上传的图片、本地身份）：不进版本库\n*\n");
  };
  /**
   * `.space/` 里的路径一段一段都不能是符号链接（包里带一个 `.space -> ~/.ssh`、`.space/files/t/x.png -> ~/.ssh/id_ed25519`，
   * 或者 `.space/data -> 别处`，就能借本地状态把目录外的文件读出来 / 把状态写到目录外面去）。还不存在的段不算。
   */
  const inState = (file) => {
    if (archive) return true; // 归档换算出来的内存目录：没有链接这回事，也不去看磁盘上碰巧同名的路径
    let p = stateDir;
    const segs = relative(stateDir, file).split(/[\\/]/).filter(Boolean);
    for (let i = 0; ; i++) {
      try { if (lstatSync(p).isSymbolicLink()) return false; } catch { return true; }
      if (i >= segs.length) return true;
      p = join(p, segs[i]);
    }
  };
  const stateBroken = () => new ServeError(500, "local_state_invalid", `${SERVE_STATE_DIR}/ 里有符号链接，本地状态不跟着链接读写`, `${SERVE_STATE_DIR}/ 是 serve 自己的状态目录：把那个链接删掉（或整个 ${SERVE_STATE_DIR}/ 删掉重来）`);
  const stateInvalid = (file, why) => {
    const rel = relative(base, file).split("\\").join("/");
    warnOnce(`state:${rel}:${why}`, `! ${rel} ${why} —— 碰到它的请求一律回 500 local_state_invalid；serve 不会覆盖这个文件。改好它，或者把它挪走 / 删掉`);
    return stateInvalidError(rel, why);
  };
  const stateInvalidError = (rel, why) => new ServeError(500, "local_state_invalid", `${rel} ${why}`,
    `这是 serve 的本地状态文件，serve 不会去覆盖一个它读不懂的文件（里面可能是读者交的行）。改好它，或者把它挪走 / 删掉（= 这一部分本地状态从头来）再试`);
  /**
   * 读 `.space/` 里的一个 JSON。**只有「没有这个文件」才回 fallback**；其余一律报错、指名是哪个文件，绝不当成空的 ——
   * 以前读不出就当空：手改时多打一个逗号，下一次读者提交就把整份行文件（之前收的所有行）盖成了只有新的一行。
   *   · 路径上有符号链接 ⇒ 不读；不是普通文件（管道、设备、目录：readFileSync 读管道会把整个进程卡死）⇒ 不读；
   *   · 不是合法的 JSON、或形状不对（`shape` 判）⇒ 不读。
   */
  const readState = (file, fallback, shape, shapeWhy) => {
    if (!inState(file)) throw stateBroken();
    let st;
    try { st = lstatSync(file); } catch (e) { if (e.code === "ENOENT" || e.code === "ENOTDIR") return fallback; throw stateInvalid(file, `读不了（${e.code || e.message}）`); }
    if (!st.isFile()) throw stateInvalid(file, "不是普通文件");
    let j;
    try { j = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch (e) { throw stateInvalid(file, `不是合法的 JSON（${String(e?.message || e).slice(0, 80)}）`); }
    if (shape && !shape(j)) throw stateInvalid(file, shapeWhy);
    return j;
  };
  const writeState = (file, data) => {
    ensureStateDir();
    mkdirSync(dirname(file), { recursive: true });
    if (!inState(dirname(file))) throw stateBroken();
    serveWriteAtomic(file, data);
  };
  const writeJson = (file, obj) => writeState(file, JSON.stringify(obj, null, 2) + "\n");

  // ── 状态：修订号、授权 ──
  const stateFile = join(stateDir, "state.json");
  const loadState = () => {
    const o = readState(stateFile, {}, isObj, "不是一个 JSON 对象（要是 {data_revision, tables, me}）");
    return { data_revision: Number.isSafeInteger(o.data_revision) && o.data_revision >= 0 ? o.data_revision : 0, tables: bare(o.tables), me: bare(o.me) };
  };
  const saveState = (st) => writeJson(stateFile, st);
  const bump = (st) => { st.data_revision++; saveState(st); return st.data_revision; };
  const rowsFile = (name) => join(stateDir, "data", `${name}.rows.json`);
  const loadExtra = (name) => readState(rowsFile(name), [], (j) => Array.isArray(j) && j.every((r) => isObj(r) && typeof r.id === "string" && isObj(r.row)), "不是行的数组（每一项要是 {id, row: {…}, …}）");
  const loadFiles = (file) => readState(file, {}, isObj, "不是一个 JSON 对象（要是 {<图片号>: {field, ext, …}}）");
  const saveExtra = (name, rows) => writeJson(rowsFile(name), rows);

  // ── 谁在看 ──
  const whoOf = (st) => {
    const v = serveViewer(base, viewer);
    if (v.problem) warnOnce(`viewer:${v.problem}`, `! ${SERVE_STATE_DIR}/viewer.json ${v.problem} —— 没用它：现在的身份只看 --as / --role（都没写 = 匿名读者）`);
    const granted = st.me[v.key] === undefined ? !!v.name : st.me[v.key] === true;
    return { ...v, member: !!v.role, editor: v.role === "owner" || v.role === "editor", userId: v.role ? `u_${v.key}` : null, visitorId: v.role ? null : `v_${v.key}`,
      identityId: granted ? `r_${v.key}` : null, me: granted ? { id: `r_${v.key}`, name: v.name ?? "本地读者", avatar: v.avatar } : null };
  };
  const isMine = (r, w) => (r.by_user_id ? !!w.userId && r.by_user_id === w.userId : (!!w.visitorId && r.visitor_id === w.visitorId) || (!!r.reader_identity_id && !!w.identityId && r.reader_identity_id === w.identityId));
  const readerKey = (r) => (r.by_user_id ? `member:${r.by_user_id}` : r.reader_identity_id ? `reader:${r.reader_identity_id}` : null);
  const voteOf = (row, key) => { const v = key && isObj(row) ? row[key] : null; return v === null || v === undefined ? "" : String(v).trim(); };

  // ── 表：底表文件 + 设置 + 写回的行；文件在磁盘上被改过 ⇒ 这张表的 revision 与 data_revision 各 +1 ──
  const seen = new Map(); // 表名 → 上次见到的文件摘要
  const polled = new Map(); // 表名 → 上次轮询（/_space/rev）时两个文件的时间与大小
  const warned = new Set();
  const warnOnce = (k, m) => { if (!warned.has(k)) { warned.add(k); log(m); } };
  const shaOf = (text, metaText) => createHash("sha256").update(text).update("\0").update(metaText).digest("hex").slice(0, 16);
  const openTable = (name, st) => {
    if (!SERVE_TABLE_NAME.test(name)) return null;
    if (frozen.has(name)) return frozen.get(name);
    const file = join(base, "_data", `${name}.json`), metaFile = join(base, "_data", `${name}.meta.json`);
    const there = (f) => { try { lstatSync(f); return true; } catch { return false; } };
    const regular = (f) => { try { return statSync(f).isFile(); } catch { return false; } };
    if (!there(file)) return null;
    // 表文件 / 设置文件是符号链接时，指的必须还是这个目录里的普通文件（不在点目录里）：包里带一个 `_data/x.json -> 目录外的某个 JSON`，
    // 页面就能经数据读口把它读出来。指到外面 ⇒ 当没有这张表，说一声。
    const insideOk = (f) => { if (archive) return true; const rel = serveRealRel(realBase(), f); return rel !== null && !rel.split("/").some((x) => x.startsWith(".")); };
    const hasMeta = there(metaFile);
    // 先看是不是普通文件再读（stat 不会卡；readFileSync 读一个管道会一直等到有人往里写 —— 整个进程，连静态文件都出不了）
    if (!regular(file) || (hasMeta && !regular(metaFile))) { warnOnce(`kind:${name}`, `! _data/${name}.json（或它的 .meta.json）不是普通文件（管道 / 设备 / 目录 / 断掉的链接）—— 不当成表`); return null; }
    if (!insideOk(file) || (hasMeta && !insideOk(metaFile))) { warnOnce(`link:${name}`, `! _data/${name}.json（或它的 .meta.json）是指到这个目录外面的符号链接 —— 不当成表`); return null; }
    // 文件头的 UTF-8 BOM（Windows 上的编辑器、Excel 导出常带）不算内容：读的时候去掉，改底表写回时原样带上
    const fileText = readFileSync(file, "utf8"), bom = fileText.charCodeAt(0) === 0xfeff ? "\uFEFF" : "";
    const text = bom ? fileText.slice(1) : fileText;
    const metaRaw = hasMeta ? readFileSync(metaFile, "utf8") : "", metaText = metaRaw.charCodeAt(0) === 0xfeff ? metaRaw.slice(1) : metaRaw;
    let doc, meta = {};
    try { doc = JSON.parse(text); } catch { throw new ServeError(500, "local_table_invalid", `_data/${name}.json 不是合法的 JSON`, "内容要是 [ {…}, … ]（或 data pull --json 的 {columns, rows}）"); }
    if (metaText) { try { meta = JSON.parse(metaText); } catch { meta = null; } if (!isObj(meta)) throw new ServeError(500, "local_table_invalid", `_data/${name}.meta.json 不是 JSON 对象`, "内容要是 {\"append_open\": true, …}"); }
    const rowsIn = Array.isArray(doc) ? doc : isObj(doc) && Array.isArray(doc.rows) ? doc.rows : null;
    if (!rowsIn) throw new ServeError(500, "local_table_invalid", `_data/${name}.json 不是行数组`, "内容要是 [ {…}, … ]（或 data pull --json 的 {columns, rows}）");
    const inline = Array.isArray(doc) ? {} : doc;
    const s = {};
    for (const k of SERVE_SETTINGS) { const v = meta[k] !== undefined ? meta[k] : inline[k]; if (v !== undefined) s[k] = v; }
    // 列与底表行：与线上 set_data 同一套规整（列 = 声明的，或各行键的并集；缺的格是空）。规整不过 ⇒ 线上 set_data 会拒，本地照原样出并说一声。
    const declared = Array.isArray(meta.columns) ? meta.columns : Array.isArray(inline.columns) ? inline.columns : undefined;
    let columns = [], rows = rowsIn;
    if (rowsIn.length || declared?.length) {
      const n = P.fromJson(rowsIn, declared);
      if (n.table) ({ columns, rows } = n.table);
      else { columns = Array.isArray(declared) ? declared.filter((c) => typeof c === "string") : [...new Set(rowsIn.flatMap((r) => (isObj(r) ? Object.keys(r) : [])))]; warnOnce(`norm:${name}:${n.issues[0]?.code}`, `! _data/${name}.json：${n.issues[0]?.message ?? "规整不过"}（线上 set_data 会拒收这份数据；本地照原样出）`); }
    }
    // `_ai` 不是列：线上它是行上的一个登记键（哪一格是页面 AI 填的），不在 columns 里。行数组的写法按「各行键的并集」推列时别把它算进去
    // （否则读回的每一行都多一格 `_ai`）；行里的那一格在 pageRows 里去掉。
    if (!declared && columns.includes("_ai")) columns = columns.filter((c) => c !== "_ai");
    const form = isObj(s.form) && Array.isArray(s.form.fields) ? s.form : null;
    // 表单的字段表也是包里的文件：线上在 set_form 时校验过才存，本地是手写的 —— 有一项连 {key, …} 都不是，后面的校验函数会直接抛 TypeError（500 一屏堆栈）。这里先说清楚
    const badField = form ? form.fields.findIndex((f) => !isObj(f) || typeof f.key !== "string" || !f.key || (f.type !== undefined && typeof f.type !== "string")) : -1;
    if (badField >= 0) throw new ServeError(500, "local_table_invalid", `_data/${name} 的表单设置里，fields 的第 ${badField + 1} 项不是一个字段`, "每一项要是 {\"key\": \"列名\", \"label\": \"…\", \"type\": \"text\" …}（线上用 set_form 设的那一份）");
    if (form) for (const f of form.fields) if (isObj(f) && typeof f.key === "string" && !columns.includes(f.key)) columns = [...columns, f.key];
    const extra = loadExtra(name);
    // 空表又没声明列（`[]`）：列 = 已经收下的行的键（第一行交什么键就有什么列）
    const loose = !columns.length;
    if (loose) columns = [...new Set(extra.flatMap((r) => Object.keys(r.row).filter((k) => !k.startsWith("_"))))];
    const sha = shaOf(fileText, metaRaw);
    const declaredRev = Number.isSafeInteger(s.revision) && s.revision > 0 ? s.revision : 1;
    // 「上次见到的摘要」先看共享的 state.json，再看这个进程自己记的：同一个目录起了两个 serve 时，一边改了底表（摘要已经记进 state.json），
    // 另一边不能拿自己那份旧记忆再把修订号加一次 —— 那会让刚拿到新修订号的编辑者下一次改动必然 409。
    const prev = (typeof st.tables[name]?.sha === "string" ? st.tables[name].sha : null) ?? seen.get(name);
    if (prev && prev !== sha) { st.tables[name] = { revision: Math.max(Number(st.tables[name]?.revision) || 0, declaredRev) + 1, sha }; bump(st); log(`~ _data/${name}.json 在磁盘上变了 ⇒ revision ${st.tables[name].revision}`); }
    seen.set(name, sha);
    const revision = Math.max(Number(st.tables[name]?.revision) || 0, declaredRev);
    const expose = P.parseExpose(s.expose, columns);
    // 读者读得到哪些行：all / own 本地照线上判。其余几种本地判不了，一律按**最严的**来 —— 只有协作者及以上看得到整张表，别人只看得到自己交的行
    // （线上认不出人时也是这样）：assigned 靠专属链接认人、access / lookup_by 是按人判权的规则（这些证据本地都没有）；
    // reader_rows / expose 写了认不得的值（线上 set_data 会拒收，不会存成「放开」）。每张表说一次。
    const unknownSetting = (v, known) => v !== undefined && v !== null && !known.includes(v);
    const ruled = ["access", "access_rules", "lookup_by"].some((k) => { const v = meta[k] !== undefined ? meta[k] : inline[k]; return v !== undefined && v !== null; });
    const why = s.reader_rows === "assigned" ? "reader_rows=assigned 要靠专属链接认人，本地没有"
      : ruled ? "按人判权的规则（access / lookup_by）本地不判"
      : unknownSetting(s.reader_rows, ["all", "own"]) ? `reader_rows 只能是 all、own 或 assigned，认不得 ${JSON.stringify(s.reader_rows)}`
      : expose instanceof Error ? `expose 写得不对（${expose.message}）` : null;
    const limited = why !== null;
    if (limited) warnOnce(`limited:${name}`, `! _data/${name}：${why} —— 按最严的来：只有协作者及以上看得到整张表，其余人只看得到自己交的行`);
    const hideWho = unknownSetting(s.identity_visibility, ["all", "author"]);
    if (hideWho) warnOnce(`idv:${name}`, `! _data/${name}：identity_visibility 只能是 all 或 author，认不得 ${JSON.stringify(s.identity_visibility)} —— 按 author 处理（读者之间看不到是谁交的）`);
    const opened = { limited, id: `${base}#${name}@${sha}:${columns.join(",")}`, name, file, text, bom, metaText, metaRaw, doc, rawRows: rowsIn, columns, rows, extra, loose, revision, formSchema: form, amount: isObj(s.amount) ? s.amount : null,
      appendOpen: !closed.has(name) && s.append_open !== false, membersOnly: s.members_only === true, appendRole: ["member", "editor", "owner"].includes(s.append_role) ? s.append_role : null,
      appendReview: s.append_review === "author" ? "author" : null, readerRows: s.reader_rows === "own" ? "own" : "all",
      expose: expose instanceof Error ? null : expose, groupCols: Array.isArray(s.group_cols) ? s.group_cols.filter((c) => columns.includes(c)) : null,
      identity: ["wechat", "wechat_optional"].includes(s.identity) ? s.identity : "off", identityVisibility: s.identity_visibility === "author" || hideWho ? "author" : "all",
      perReader: ["one", "latest", "vote"].includes(s.per_reader) ? s.per_reader : null, voteKey: typeof s.vote_key === "string" ? s.vote_key : null };
    if (readOnly) frozen.set(name, opened);
    return opened;
  };
  /** 读口（GET …/data/<表>、…/query）：线上这两条的「没有这张表」是另一句、不带 fix（data/routes.ts）。 */
  const mustRead = (name, st) => {
    if (!SERVE_TABLE_NAME.test(name)) throw new ServeError(422, "invalid_table_name", T("read.invalid_table_name"));
    const t = openTable(name, st);
    if (!t) { warnOnce(`missing:${name}`, `! 页面用到了表「${name}」，目录里没有 _data/${name}.json —— 本地建一个（内容 []）；线上用 set_data 建表`); throw new ServeError(404, "table_not_found", T("read.table_not_found")); }
    return t;
  };
  const mustTable = (name, st) => {
    if (!SERVE_TABLE_NAME.test(name)) throw H("append.invalid_table_name");
    const t = openTable(name, st);
    if (!t) { warnOnce(`missing:${name}`, `! 页面用到了表「${name}」，目录里没有 _data/${name}.json —— 本地建一个（内容 []）；线上用 set_data 建表并打开 append_open`); throw H("append.table_not_found"); }
    return t;
  };
  const tableNames = () => { try { return readdirSync(join(base, "_data")).filter((f) => f.endsWith(".json") && SERVE_TABLE_NAME.test(f.slice(0, -5))).map((f) => f.slice(0, -5)); } catch { return []; } };
  /**
   * 底表文件由本地改写（编辑者改 / 删 / 加底表的行），revision +1。`rawRows` 是文件里**原样**的行数组改过那一行之后的结果 ——
   * 不是规整后的行：没声明成列的字段、键的顺序、别的行都原样留着；文件形状（数组还是 {columns, rows}）、缩进、末尾换行也照原文件
   * （能在原文上只动那一行就只动那一行：serveJsonRowsPatch）。
   */
  const writeBase = (t, rawRows, st, change) => {
    const arrayDoc = Array.isArray(t.doc);
    // 在原文上只动那一行、那一行里只动被改的格（serveJsonRowsPatch）；改完再解析一遍，行数组必须正好是 rawRows。
    // 原文的写法扫不明白 / 对不上 ⇒ **拒绝**，不整份重排：重排会把别的行里的大整数（超出双精度的那种）、转义的写法、缩进全改掉，而且没有一句提示。
    let text = serveJsonRowsPatch(t.text, arrayDoc, change);
    if (text !== null) { try { const back = JSON.parse(text); if (JSON.stringify(arrayDoc ? back : back.rows) !== JSON.stringify(rawRows)) text = null; } catch { text = null; } }
    if (text === null) throw new ServeError(422, "local_edit_unsupported", `_data/${t.name}.json 的写法，本地没法只改这一行`, `本地改底表只在原文件上动那一行、别的字节不碰；这份文件的写法（行不是 {列: 值} 的对象、rows 键重复 / 写了两遍之类）它认不准。直接用编辑器改 _data/${t.name}.json —— 保存后开着的页面会自己刷新`);
    const out = t.bom + text;
    // 先记状态、再换文件（两步都是原子写）：新摘要与新修订号先落进 state.json。中途被杀 ——
    //   · 死在两步之间：文件还是旧的、state.json 里是新摘要 ⇒ 下次打开时摘要对不上，修订号再 +1：拿旧修订号的改动照样 409，不会被当成没变过；
    //   · 状态都没写成：直接报错，底表文件一个字节没动。
    const sha = shaOf(out, t.metaRaw);
    st.tables[t.name] = { revision: t.revision + 1, sha };
    bump(st);
    serveWriteAtomic(t.file, out, { follow: true });
    seen.set(t.name, sha);
    return t.revision + 1;
  };

  // ── 读回：底表 + 写回的行（data/service.ts 的 pageRowsOf / projectRows 同一套可见性与读回键）──
  const fileUrl = (table, id, thumb) => `/api/proposals/local/data/${table}/files/${id}${thumb ? "?s=t" : ""}`;
  const currentRows = (t, rows) => {
    if (t.perReader !== "latest") return rows;
    const latest = new Map();
    for (const r of rows) { const k = readerKey(r); if (!k) continue; const old = latest.get(k); if (!old || r.created_at > old.created_at || (r.created_at === old.created_at && r.id > old.id)) latest.set(k, r); }
    return rows.filter((r) => { const k = readerKey(r); return !k || latest.get(k) === r; });
  };
  const project = (t, r, w) => {
    const out = Object.fromEntries(t.columns.filter((c) => !SERVE_READBACK.has(c)).map((c) => [c, r.row[c] ?? null]));
    for (const f of P.imageFieldsOf(t.formSchema)) {
      if (!(f.key in out)) continue;
      const ids = P.imageIdsOf(r.row[f.key]);
      out[f.key] = ids.length && (w.member || isMine(r, w) || (f.visibility === "all" && r.status === "approved")) ? ids.map((id) => ({ id, url: fileUrl(t.name, id), thumb_url: fileUrl(t.name, id, true) })) : null;
    }
    if (!w.member && !isMine(r, w)) for (const f of P.privateFieldsOf(t.formSchema)) if (f.key in out) out[f.key] = null;
    out._row_id = r.id; out._at = r.created_at; out._status = r.status;
    if (r.by_user_id) {
      out._author = true;
      if (w.member) { out._by = r.by?.name ?? null; if (r.row._via === "page" || r.row._via === "agent") out._via = r.row._via; }
    } else if (r.reader_identity_id && t.identity !== "off" && (t.identityVisibility === "all" || w.member)) {
      out._by = { id: r.reader_identity_id, name: r.by?.name ?? null, avatar: r.by?.avatar ?? null };
    }
    if (isMine(r, w)) out._mine = true;
    if (typeof r.row._edited_at === "string") { out._edited = true; out._edited_at = r.row._edited_at; if (w.member && r.row._edited_via) out._edited_via = r.row._edited_via; }
    return out;
  };
  const pageRows = (t, w) => {
    const ownOnly = (t.readerRows === "own" && !w.member) || (t.limited && !w.editor);
    const live = currentRows(t, t.extra).filter((r) => typeof r.row._withdrawn_at !== "string" && (ownOnly ? isMine(r, w) : w.member || r.status === "approved" || isMine(r, w)));
    const forged = t.columns.filter((c) => P.SERVER_ROW_KEYS.has(c));
    // `_ai`（哪一格是页面 AI 填的，作者一侧的登记）从不读回给页面：线上 publicRow 同口径
    const drop = t.rows.some((r) => isObj(r) && "_ai" in r) ? [...forged, "_ai"] : forged;
    const clean = drop.length ? t.rows.map((r) => { const o = { ...r }; for (const k of drop) delete o[k]; return o; }) : t.rows;
    const baseRows = ownOnly ? [] : w.editor ? clean.map((r, i) => ({ ...r, _base: i })) : clean;
    return [...baseRows, ...live.map((r) => project(t, r, w))];
  };

  // ── 写：追加一行（data/service.ts appendDataRow 的判序）──
  const issueOf = (issues) => Object.assign(new ServeError(422, issues[0].code, issues[0].message, issues[0].fix), { issues });
  const unknownCols = (t, columns, ignored) => (ignored.length ? [{ code: "unknown_columns", columns: ignored, message: T("warn.unknown_columns", { name: t.name, keys: ignored.join(", ") }), fix: T("warn.unknown_columns_fix", { columns: columns.join(", ") }) }] : []);
  const filesIndex = (name) => join(stateDir, "files", name, "index.json");
  const opAppend = (name, input, w, st, { asEditor = false } = {}) => {
    const t = mustTable(name, st);
    if (readOnly || (!t.appendOpen && !asEditor)) throw H("append.append_closed", { name });
    if (t.membersOnly && !w.member) throw H("append.members_only", { name });
    if (w.member) P.assertRowEditRole(t, w.role); // members_only 的表可再收紧到协作者 / 负责人（append_role）
    const identityOn = t.identity !== "off";
    const rid = identityOn && !w.member ? w.identityId : null;
    if (identityOn && t.identity === "wechat" && !w.member && !rid) throw H("append.reader_identity_required", { name });
    const key = readerKey({ by_user_id: w.userId, reader_identity_id: rid });
    const obj = isObj(input) ? input : {};
    const vote = t.perReader === "vote" ? voteOf(obj, t.voteKey) : "";
    if (t.perReader === "vote" && !vote) throw H("append.vote_value_required", { name, key: t.voteKey ?? "" });
    if (!asEditor && key) {
      if (t.perReader === "one" && t.extra.some((r) => readerKey(r) === key)) throw H("append.reader_already_submitted");
      if (t.perReader === "vote" && t.extra.some((r) => readerKey(r) === key && typeof r.row._withdrawn_at !== "string" && voteOf(r.row, t.voteKey) === vote)) throw H("append.reader_already_voted");
    }
    const columns = t.loose ? [...new Set([...t.columns, ...Object.keys(obj).filter((k) => !k.startsWith("_"))])] : t.columns;
    const known = new Set([...columns, ...(t.formSchema?.fields.map((f) => f.key) ?? [])]);
    const ignored = Object.keys(obj).filter((k) => !k.startsWith("_") && !known.has(k)).slice(0, 20);
    let rowIn = input, reserved = {};
    if (t.formSchema) {
      const v = P.validateSubmission(t.formSchema, t.amount, input);
      if (!v.ok) throw issueOf(v.issues);
      rowIn = v.ok.row;
      reserved = { _form_rev: t.revision, ...(v.ok.amountCents !== null ? { _amount_cents: v.ok.amountCents } : {}) };
    }
    // 定位字段：本地领不到定位凭据（space.location() 回 location_unavailable）⇒ 带了这一格按线上「凭据无效」拒
    const lf = P.locationFieldOf(t.formSchema);
    if (lf && isObj(rowIn) && typeof rowIn[lf.key] === "string") throw H("append.location_ticket_invalid");
    // 图片字段：只收这位读者刚传到这张表这个字段、还没随别的提交用过的图
    const imageCells = {}, imageIds = [];
    const files = loadFiles(filesIndex(name));
    for (const f of P.imageFieldsOf(t.formSchema)) {
      const ids = isObj(rowIn) ? P.imageIdsOf(rowIn[f.key]) : [];
      if (!ids.length) continue;
      for (const id of ids) {
        const x = serveFileEntry(files, id); // index.json 是不可信的输入：每一项核过才用
        const own = !!x && (w.member ? x.by_user_id === w.userId : !x.by_user_id && x.visitor_id === w.visitorId);
        if (!x || !own || x.field !== f.key || x.row_id) throw H("append.field_image", { label: f.label, key: f.key });
      }
      imageCells[f.key] = ids.join(P.IMAGE_SEP); imageIds.push(...ids);
    }
    const n = P.normalizeAppendRow(columns, imageIds.length ? { ...rowIn, ...Object.fromEntries(Object.keys(imageCells).map((k) => [k, true])) } : rowIn, t.perReader === "vote" ? t.voteKey : null, w.member ? P.MEMBER_CHAR_LIMITS : P.VISITOR_CHAR_LIMITS);
    if (!n.ok) throw issueOf(n.issues);
    Object.assign(n.ok.row, imageCells);
    // 线上还有限频、内容审核（命中 ⇒ held）、每张表的行数上限 —— 本地不模拟；held 只来自「先审后显」（append_review=author）
    const held = t.appendReview === "author" && !w.member;
    const at = now();
    const rec = { id: serveRowId(at.getTime()), created_at: at.toISOString(), status: held ? "held" : "approved", row: { ...n.ok.row, ...reserved, ...(w.member ? { _via: "page" } : {}) },
      by_user_id: w.userId, visitor_id: w.visitorId, reader_identity_id: rid, by: { name: w.member || rid ? w.name ?? (rid ? "本地读者" : null) : null, avatar: w.avatar, ...(w.role ? { role: w.role } : {}) } };
    // 先记状态再写行（都是原子写）：状态写不成 ⇒ 报错、这一行没存下（不会「回了 500 但行其实进去了」）；
    // 行没写成 ⇒ 只是数据修订号白加了一次（页面多读一遍），不会少算。
    const dataRevision = bump(st);
    saveExtra(name, [...t.extra, rec]);
    if (imageIds.length) { for (const id of imageIds) files[id].row_id = rec.id; writeJson(filesIndex(name), files); }
    log(`+ ${name} ← ${JSON.stringify(n.ok.row)}${held ? "（held：等发布者放行）" : ""}`);
    if (ignored.length) log(`! ${name}: 未知列没保存 ${ignored.join(", ")}`);
    const message = held ? (t.formSchema ? T("receipt.held_form") : T("receipt.held")) : t.formSchema ? T("receipt.ok_form") : T("receipt.ok");
    // quota：这位写入者这一小时在这张表上的写回额度。数字与整点窗口照线上（data/tables.ts）、用量按本地这一小时收下的行数；
    // 本地**不限频**（用完了也照收）—— 只是把回执里这一项报出来，页面读 quota.remaining 的写法两边同形。
    const lim = P.appendHourlyLimitOf(w.member ? "member" : "visitor"), win = P.appendWindowOf(at);
    const inWindow = [...t.extra, rec].filter((r) => P.appendWindowOf(new Date(r.created_at)).bucket === win.bucket && !!r.by_user_id === w.member);
    const used = inWindow.filter((r) => (w.member ? r.by_user_id === w.userId : r.visitor_id === w.visitorId)).length;
    const quota = { scope: w.member ? "member" : "device", per_hour: lim.perHour, used, remaining: Math.max(0, Math.min(lim.perHour - used, lim.perTablePerHour - inWindow.length)), resets_at: win.resetsAt.toISOString() };
    return { id: rec.id, status: rec.status, data_revision: dataRevision, amount_cents: reserved._amount_cents ?? null, message, ignored_columns: ignored, warnings: unknownCols(t, columns, ignored), quota, review: t.appendReview === "author" && !w.member };
  };
  // ── 写：撤回自己交的一行（withdrawDataRow：只认本人、24 小时内，投票表不限时；行留着、不再读回）──
  const opWithdraw = (name, id, w, st) => {
    const gone = () => H("withdraw.data_row_not_found");
    const t = openTable(name, st);
    const r = t?.extra.find((x) => x.id === id);
    const isVote = t?.perReader === "vote";
    const mine = !!r && (w.member ? r.by_user_id === w.userId : !r.by_user_id && (r.visitor_id === w.visitorId || (isVote && !!r.reader_identity_id && r.reader_identity_id === w.identityId)));
    if (!r || !mine) throw gone();
    if (typeof r.row._withdrawn_at === "string") return { withdrawn_at: r.row._withdrawn_at, data_revision: st.data_revision, message: T("withdraw.again") };
    const at = now();
    if (readOnly) throw H("withdraw.withdraw_expired"); // 归档：自己的行也撤不了 —— 线上过了时限的那一句
    if (!isVote && at.getTime() - new Date(r.created_at).getTime() > P.WITHDRAW_WINDOW_MS) throw H("withdraw.withdraw_expired");
    r.row._withdrawn_at = at.toISOString();
    const dataRevision = bump(st);
    saveExtra(name, t.extra);
    log(`- ${name} 撤回 ${id}`);
    return { withdrawn_at: r.row._withdrawn_at, data_revision: dataRevision, message: T("withdraw.done") };
  };
  // ── 写：编辑者直接改一行（editDataRow：写回的行按 row_id，底表的行按 base + revision）──
  // 线上分两句：认不出是成员（读者）⇒ routes.ts 的 editorRequiredBody，不带 issues；是成员但只读（viewer）⇒ service.ts 的 editorRequired(role)，说的是「你是只读成员」。
  const editorRequired = (w) => (w.member ? H("edit.editor_required", {}, { pick: 0 }) : Object.assign(H("edit.editor_required", {}, { pick: 1 }), { bare: true }));
  const opEdit = (name, input, w, st) => {
    const invalid = (why, fix) => new ServeError(422, "invalid_edit", why, fix ?? T("edit.default_fix"));
    const rowGone = () => H("edit.data_row_not_found");
    if (!w.member || readOnly) throw editorRequired(w); // 归档：谁都改不了 —— 成员得到线上「只读成员」那一句，读者得到读者那一句
    if (typeof input.op !== "string" || !["insert", "update", "delete"].includes(input.op)) throw invalid(T("edit.bad_op"));
    if (!w.editor) throw editorRequired(w);
    // 认领（expect，线上 data/service.ts 的 expectOf / expectMatches / expectFailed）：只配 op=update；{列: 期望的当前值}，null = 必须是空的
    if (input.op !== "update" && input.expect !== undefined && input.expect !== null) throw invalid("expect 只能和 op=update 一起用", "要先认领再改：op=update，patch 写新值，expect 写你认为它现在的值（null = 必须是空的）");
    if (input.op === "insert" && input.base === undefined) {
      const x = opAppend(name, input.row ?? input.patch, w, st, { asEditor: true });
      return { op: "insert", table: name, row_id: x.id, base: null, status: x.status, revision: null, data_revision: x.data_revision, message: T("edit.inserted"), ignored_columns: x.ignored_columns, warnings: x.warnings, quota: x.quota };
    }
    let target;
    if (typeof input.row_id === "string" && input.row_id.trim()) target = { row_id: input.row_id.trim().slice(0, 64) };
    else if (input.base !== undefined && input.base !== null) {
      if (typeof input.base !== "number" || !Number.isSafeInteger(input.base) || input.base < 0) throw invalid(T("edit.bad_base"));
      if (typeof input.revision !== "number" || !Number.isSafeInteger(input.revision) || input.revision < 0) throw invalid(T("edit.need_revision"), T("edit.need_revision_fix"));
      target = { base: input.base, revision: input.revision };
    } else throw invalid(T("edit.no_target"), T("edit.no_target_fix"));
    if (input.op === "insert" && "row_id" in target) throw invalid(T("edit.insert_needs_base"));
    if (!SERVE_TABLE_NAME.test(name)) throw H("edit.invalid_table_name", { name: String(name ?? "").slice(0, 40) });
    const t = openTable(name, st);
    if (!t) throw H("edit.table_not_found", { name });
    P.assertRowEditRole(t, w.role);
    const conflict = () => H("edit.revision_conflict", { name, revision: t.revision }, { pick: 1 });
    if (input.op === "delete") {
      if ("row_id" in target) {
        if (!t.extra.some((x) => x.id === target.row_id)) throw rowGone();
        const dataRevision = bump(st);
        saveExtra(name, t.extra.filter((x) => x.id !== target.row_id));
        log(`- ${name} 删除写回的行 ${target.row_id}`);
        return { op: "delete", table: name, row_id: target.row_id, base: null, status: null, revision: t.revision, data_revision: dataRevision, message: T("edit.deleted"), ignored_columns: [], warnings: [] };
      }
      if (t.revision !== target.revision) throw conflict();
      if (target.base >= t.rows.length) throw rowGone();
      const revision = writeBase(t, t.rawRows.filter((_, i) => i !== target.base), st, { op: "delete", index: target.base });
      log(`- _data/${name}.json 删除底表第 ${target.base} 行 ⇒ revision ${revision}`);
      return { op: "delete", table: name, row_id: null, base: target.base, status: null, revision, data_revision: st.data_revision, message: T("edit.deleted_base"), ignored_columns: [], warnings: [] };
    }
    const insertBase = input.op === "insert";
    let expect = null;
    if (!insertBase && input.expect !== undefined && input.expect !== null) {
      const shape = 'expect 传 {列名: 期望的当前值}，null 表示那一格必须是空的，例如 {"owner": null}';
      if (!isObj(input.expect)) throw invalid("expect 不是对象", shape);
      const entries = Object.entries(input.expect);
      if (entries.length > 20) throw invalid("expect 最多点名 20 格", shape);
      const cols = new Set(t.columns.filter((c) => !P.SERVER_ROW_KEYS.has(c)));
      for (const [k, v] of entries) {
        if (!cols.has(k)) throw invalid(`expect 里的「${k.slice(0, 40)}」不是这张表的列`, `表的列是 ${t.columns.join(", ")}`);
        if (v !== null && typeof v !== "string" && typeof v !== "boolean" && !(typeof v === "number" && Number.isFinite(v))) throw invalid(`expect 里「${k}」的值只能是文字、数字、真假或 null`, shape);
      }
      if (entries.length) expect = Object.fromEntries(entries);
    }
    const expectCheck = (row, extra) => {
      if (!expect || Object.entries(expect).every(([k, v]) => (v === null ? row[k] === undefined || row[k] === null || row[k] === "" : row[k] === v))) return;
      throw new ServeError(409, "data_row_expect_failed", "这一行的值已经变了，没有保存（expect 对不上）", "多半是别人（另一个 Agent）先改过或先认领了：看 detail.current 里现在的值，决定放弃还是在新值上再改",
        { detail: { current: Object.fromEntries(Object.keys(expect).map((k) => [k, row[k] ?? null])), ...extra } });
    };
    const n = P.normalizePatch(t.columns, insertBase ? input.row ?? input.patch : input.patch ?? input.row, t.perReader === "vote" ? t.voteKey : null, P.MEMBER_CHAR_LIMITS);
    if (!n.ok) throw issueOf(n.issues);
    const { cells, ignored } = n.ok;
    if (!Object.keys(cells).length) throw invalid(T("edit.no_cells", { name, columns: t.columns.join(", ") }));
    const locked = [...P.imageFieldsOf(t.formSchema).map((f) => f.key), P.locationFieldOf(t.formSchema)?.key].filter((k) => !!k && k in cells);
    if (locked.length) throw invalid(T("edit.locked", { keys: locked.join(", ") }), T("edit.locked_fix"));
    const warnings = unknownCols(t, t.columns, ignored);
    if ("row_id" in target) {
      const r = t.extra.find((x) => x.id === target.row_id);
      if (!r) throw rowGone();
      if (typeof r.row._withdrawn_at === "string") throw H("edit.data_row_withdrawn");
      expectCheck(r.row, { row_id: r.id });
      // 改完之后整行的字数也有上限（成员档）：每一格都没超、合起来超了的，线上同样拒
      const chars = P.rowChars(t.columns, { ...r.row, ...cells });
      if (chars > P.APPEND_LIMITS.memberRowChars) throw H("edit.row_too_long", { n: chars, max: P.APPEND_LIMITS.memberRowChars });
      Object.assign(r.row, cells, { _edited_at: now().toISOString(), _edited_by: w.userId, _edited_via: "page" });
      const dataRevision = bump(st);
      saveExtra(name, t.extra);
      log(`~ ${name} 改写回的行 ${r.id} ← ${JSON.stringify(cells)}`);
      return { op: "update", table: name, row_id: r.id, base: null, status: r.status, revision: t.revision, data_revision: dataRevision, message: T("edit.saved"), ignored_columns: ignored, warnings };
    }
    if (t.revision !== target.revision) throw conflict();
    if (insertBase ? target.base !== t.rows.length : target.base >= t.rows.length) throw rowGone();
    if (!insertBase && !isObj(t.rawRows[target.base])) throw invalid(`底表第 ${target.base} 行在文件里不是对象，本地改不了`, `把 _data/${name}.json 的每一行写成 {列: 值}`);
    if (!insertBase) expectCheck(t.rows[target.base], { base: target.base, revision: t.revision });
    // 只动这一行里被改的格：这一行别的键（含没声明成列的）、别的行都原样
    const rawRows = insertBase ? [...t.rawRows, Object.fromEntries(t.columns.map((c) => [c, cells[c] ?? null]))] : t.rawRows.map((x, i) => (i === target.base ? { ...x, ...cells } : x));
    const revision = writeBase(t, rawRows, st, { op: insertBase ? "insert" : "update", index: target.base, row: rawRows[target.base] });
    log(`~ _data/${name}.json ${insertBase ? "加" : "改"}底表第 ${target.base} 行 ⇒ revision ${revision}`);
    return { op: insertBase ? "insert" : "update", table: name, row_id: null, base: target.base, status: null, revision, data_revision: st.data_revision, message: T("edit.saved_base"), ignored_columns: ignored, warnings };
  };
  // ── 写：往图片字段传一张图（data/files.ts upload 的闸；本地原样存，不重新编码、不做缩略图）──
  const opUpload = (name, field, body, w, st) => {
    if (!SERVE_TABLE_NAME.test(name)) throw H("upload.invalid_table_name");
    const t = openTable(name, st);
    if (!t) throw H("upload.table_not_found");
    if (readOnly || !t.appendOpen) throw H("upload.append_closed", { name });
    if (t.membersOnly && !w.member) throw H("upload.members_only");
    if (w.member) P.assertRowEditRole(t, w.role); // 最低写回角色（append_role），与写回口同一道闸
    if (!P.imageFieldsOf(t.formSchema).some((f) => f.key === field)) throw H("upload.field_not_image", { name, field: field.slice(0, 64) });
    if (!body.length) throw H("upload.image_empty");
    // 本地的上限（每个目录）：张数与总字节。线上是工作区的图片额度，满了回同一个错误码
    const used = { files: 0, bytes: 0 };
    const filesRoot = join(stateDir, "files");
    for (const tn of existsSync(filesRoot) ? readdirSync(filesRoot) : []) { const ix = loadFiles(join(filesRoot, tn, "index.json")); for (const x of Object.values(ix)) { used.files++; used.bytes += Number.isSafeInteger(x?.bytes) && x.bytes > 0 ? x.bytes : 0; } }
    if (used.files >= uploadCap.files || used.bytes + body.length > uploadCap.bytes) throw H("upload.image_storage_full", {}, { fix: `本地预览每个目录最多存 ${uploadCap.files} 张、共 ${Math.round(uploadCap.bytes / 1048576)} MiB 上传的图片（现在 ${used.files} 张）：删掉 ${SERVE_STATE_DIR}/files/ 里不要的再传` });
    const info = serveImageInfo(body);
    if (!info) throw H("upload.image_invalid");
    const at = now(), id = serveRowId(at.getTime());
    const dir = join(stateDir, "files", name);
    const files = loadFiles(filesIndex(name));
    writeState(join(dir, `${id}.${info.ext}`), body);
    writeJson(filesIndex(name), { ...files, [id]: { field, ext: info.ext, mime: info.mime, bytes: body.length, width: info.width, height: info.height, created_at: at.toISOString(), by_user_id: w.userId, visitor_id: w.visitorId, row_id: null } });
    log(`+ ${name}.${field} ← 图片 ${id}.${info.ext}（${body.length} 字节）`);
    return { proposal_id: "local", table: name, field, file_id: id, url: fileUrl(name, id), thumb_url: fileUrl(name, id, true), width: info.width, height: info.height };
  };

  /**
   * 路径的每一段都得是那一层目录里**原样**存在的名字（只把 Unicode 的合成 / 分解两种写法当同一个）。大小写不敏感的文件系统上
   * `/.Space/…`、`/_DATA/x.json`、`/INDEX.HTML` 都打得开同一个文件，Windows 还认 8.3 短名 —— 靠「请求里的名字长什么样」去猜哪些等价是猜不全的，
   * 所以反过来：只认目录里真有这个名字的。线上的文件路径本来就分大小写；写得不准时线上另有一条「唯一对得上才给」的兜底（P.fallbackArtifact），
   * 本地在静态文件那一支照样走它（候选只有 push 会带的文件，不含表文件与点文件）—— 等价写法由那条明确的规则定，不由文件系统定。
   */
  const exactPath = (segs) => {
    let dir = base;
    for (const seg of segs) {
      const names = namesIn(dir);
      if (!names) return false;
      const hit = names.get(seg.normalize("NFC"));
      if (hit === undefined) return false;
      dir = join(dir, hit);
    }
    return true;
  };
  /** 直接改行的回执（两组地址同一个形状，键的顺序也照 data/routes.ts 的 editBody；新增的那一种多一项 quota）。 */
  const editBody = (x) => ({ proposal_id: "local", table: x.table, op: x.op, row_id: x.row_id, base: x.base, status: x.status, revision: x.revision, data_revision: x.data_revision, message: x.message, ignored_columns: x.ignored_columns, warnings: x.warnings, ...("quota" in x ? { quota: x.quota } : {}) });
  /** 撤回的两条路由先自己找这一行（data/routes.ts）：这张表里没有这个行号 ⇒ 404、不带 fix；有但不是你的 ⇒ 才是 service 那一句（带 fix）。 */
  const rowExists = (name, id, st) => { const t = SERVE_TABLE_NAME.test(name) ? openTable(name, st) : null; return !!t && t.extra.some((r) => r.id === id); };
  const rowMissing = () => new ServeError(404, "data_row_not_found", T("route.row_not_found"));
  const DATA_HEADERS = (t, st) => ({ "X-Space-Revision": String(t.revision), "X-Space-Data-Revision": String(st.data_revision) });
  const queryFail = (res, e) => json(res, P.queryErrorStatus(e), { error: { code: e.code, message: e.message, fix: e.fix } });

  /** 写请求是不是别的源发来的（判据见 routeLocked 里的说明）。经 https 隧道进来时页面的 Origin 是 https://<同一个 Host>，也算本页。 */
  const isCross = (req, origin) => {
    const o = req.headers.origin, sfs = req.headers["sec-fetch-site"];
    return sfs ? sfs !== "same-origin" : o !== undefined && o !== origin && o !== origin.replace(/^http:/, "https:");
  };
  /** 拿跨进程的目录锁（`.space/lock`）；回放锁的函数。 */
  const lockDir = async (read = false) => {
    try {
      // `.space/` 可能正好被另一个进程收走（它那边一次被拒的提交把刚建的空目录删了，见 dropEmptyStateDir）：重建再拿，最多几次
      for (let i = 0; ; i++) {
        try { ensureStateDir(); return await serveDirLock(join(stateDir, "lock")); }
        catch (e) { if (e?.code !== "ENOENT" || i >= 3) throw e; }
      }
    }
    catch (e) {
      // 目录是只读的（别人给的、挂载成只读的）：读请求不上锁照常读 —— 这种目录里本来也没有谁在写状态
      if (read && ["EACCES", "EROFS", "EPERM"].includes(e?.code)) return null;
      if (e?.code === "local_lock_invalid") throw new ServeError(500, "local_state_invalid", `${SERVE_STATE_DIR}/lock ${e.message}`, `${SERVE_STATE_DIR}/lock 是 serve 自己放的锁文件（一个普通文件，用完就删）。确认没有别的 serve 在跑，把它删掉再试`);
      if (e?.code === "local_busy") throw new ServeError(503, "local_busy", "另一个 serve 进程一直占着这个目录", `等它放开再试；确认没有别的 serve 在跑之后还这样，就删掉 ${SERVE_STATE_DIR}/lock`);
      throw e;
    }
  };
  /**
   * 这一次请求才建出来的 `.space/`，到头来什么状态都没写（提交被拒了：没有这张表、表没开写回、内容不合格）⇒ 收走，
   * 不在一个纯静态的包里留下只有 `.gitignore` 的空目录。里面有别的东西（另一个进程的锁、状态）就不动。
   */
  const dropEmptyStateDir = () => {
    if (readOnly) return; // 归档的目录在内存里：这里的 unlink / rmdir 是真磁盘上的，绝不碰
    try {
      if (!inState(stateDir) || readdirSync(stateDir).some((n) => n !== ".gitignore")) return;
      try { unlinkSync(join(stateDir, ".gitignore")); } catch { /* 本来就没有 */ }
      rmdirSync(stateDir);
    } catch { /* 没有这个目录、或者别的进程刚往里放了东西：留着 */ }
  };
  const route = async (req, res, url, path, origin) => {
    // Service Worker 脚本的请求：没开 --allow-service-worker、不是读、或者落在平台接管的地址上（线上同：`_data/`、`_space/` 永远不当 SW）⇒ 注销脚本。
    // 开了的，下面按静态文件那一支找（只认包里原样有的 JS 文件，不走兜底）。
    const sw = P.isServiceWorkerScriptRequest((n) => (typeof req.headers[n] === "string" ? req.headers[n] : undefined));
    if (sw && (!allowServiceWorker || !["GET", "HEAD"].includes(req.method || "GET") || /^\/(?:_space|_ai|_data|api)(?:\/|$)/i.test(path) || assets.has(path))) return swRetire(res, req.method || "GET", path);
    const method = req.method || "GET";
    const read = method === "GET" || method === "HEAD";
    if (path === "/_space/sdk.js") return send(res, 200, { "Content-Type": "text/javascript; charset=utf-8" }, LOCAL_SDK_JS);
    if (path === "/_space/ai.js") return send(res, 200, { "Content-Type": "text/javascript; charset=utf-8" }, LOCAL_AI_JS);
    // 平台引擎（deck / pdf.js）：缓存优先；--offline 时绝不联网
    if (assets.has(path)) {
      try {
        const buf = await assets.get(path);
        return send(res, 200, { "Content-Type": /\.m?js$/.test(path) ? "text/javascript; charset=utf-8" : "application/octet-stream" }, method === "HEAD" ? "" : buf);
      } catch (e) {
        if (e.code === "offline_missing") return send(res, 503, { "Content-Type": "text/plain; charset=utf-8" }, `本地 serve（离线）：缓存里没有 ${path} —— 联网时先跑一次 space-cli.mjs serve --prefetch`);
        return send(res, 502, { "Content-Type": "text/plain; charset=utf-8" }, `本地 serve 取不到平台引擎文件（${BASE}${path}：${e.message}）—— 缓存里也没有；联网后重试，或先跑一次 serve --prefetch`);
      }
    }
    // 请求体**先读完**再进队读状态：读状态之后一个 await 都没有（以前先读状态再等请求体 ⇒ 两个请求交错，后写的把先写的修订号盖回去）。
    const body = { buf: Buffer.alloc(0), tooLarge: false };
    if (!read) {
      const limit = /^\/api\/proposals\/local\/data\/[^/]+\/files$/.test(path) ? P.FILE_LIMITS.rawBytes : 1 << 20;
      if (Number(req.headers["content-length"] ?? 0) > limit) body.tooLarge = true;
      else { try { body.buf = await readBody(req, limit); } catch { body.tooLarge = true; } }
    }
    // 进程内排一队；会碰状态的请求再拿跨进程的锁（同一个目录起两个 serve 时，另一个进程的「读 → 改 → 写」也排在外面）。
    // 状态与读者行每次都在锁里从磁盘重新读（loadState / loadExtra），不带进程里的旧值。纯读、而且 `.space/` 还不存在 ⇒ 不为了上锁去建它；
    // 别的站发来的写（下面会被同源闸拒掉）也不建。
    const stateful = path === "/_space/rev" || path.startsWith("/api/") || path.startsWith("/_data/"); // 会碰 `.space/` 的只有这三组地址
    // 不碰状态的（页面的静态文件、PDF 入口页、_ai 的 503）不排队也不拿锁：一个卡在锁上的数据请求不该把图片、脚本一起堵住。
    if (!stateful) return routeLocked(req, res, url, path, origin, body, sw);
    return serveLocked(queueKey ?? base, async () => {
      const fresh = !existsSync(stateDir);
      const release = !readOnly && (!fresh || (!read && !isCross(req, origin))) ? await lockDir(read) : null; // 归档：不上锁、不建也不收 `.space/`（release 恒为 null）
      try { return await routeLocked(req, res, url, path, origin, body, sw); } finally { release?.(); if (fresh && release) dropEmptyStateDir(); }
    });
  };
  /**
   * 浏览器来取 Service Worker 脚本（`Service-Worker: script`）而本地不给时：回线上那份「注销自己」的脚本（200），不是 403 / 404。
   * 规范里更新检查拿到非 2xx 只是「这次没更新」，已经装好的 SW 照旧留着拦请求 —— 上一次 serve 的那个包（或这个端口上别的开发服务器）
   * 留下的 SW 要靠这份脚本才撤得掉：它装上之后清掉自己作用域下的缓存、注销自己。头与线上 serviceWorkerKillResponse 相同。
   */
  const swRetire = (res, method, path) => {
    warnOnce("sw-retire", allowServiceWorker
      ? `! ${path}：浏览器来取 Service Worker 脚本，但包里没有这个 JS 文件 —— 回了一份「注销自己」的脚本（上一个包留在这个地址上的 SW 就此撤掉）`
      : `! ${path}：浏览器来取 Service Worker 脚本（页面要注册，或是之前留在这个地址上的 SW 在检查更新）。本地默认不装（这个地址下次 serve 的可能是另一个包，装下的 SW 会接着拦它的请求）—— 回了一份「注销自己」的脚本；要在本地试离线缓存：serve --allow-service-worker`);
    return send(res, 200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'", "X-Space-Service-Worker": "retired" }, method === "HEAD" ? "" : P.SW_KILL_SCRIPT);
  };
  const routeLocked = (req, res, url, path, origin, body, sw = false) => {
    const method = req.method || "GET";
    const read = method === "GET" || method === "HEAD";
    const text404 = () => send(res, 404, { "Content-Type": "text/plain; charset=utf-8" }, "not found");
    if (path === "/_space/rev") {
      const st = loadState();
      // 页面每 1.5 秒问一次：表文件（和它的 .meta.json）的时间与大小都没变，就不必把整张表读出来再算一遍摘要
      //（几张上万行的表，每次轮询要卡几十毫秒）。刚改过的（2 秒内）照旧读 —— mtime 粒度粗的文件系统上同一拍里的两次改动看不出来。
      const sigOf = (f) => { try { const x = statSync(f); return `${x.mtimeMs}:${x.size}:${x.ino}:${Date.now() - x.mtimeMs > 2000 ? "" : Math.random()}`; } catch { return "-"; } };
      if (!readOnly) for (const n of tableNames()) { // 归档不会变：不轮询磁盘
        const sig = `${sigOf(join(base, "_data", `${n}.json`))}|${sigOf(join(base, "_data", `${n}.meta.json`))}`;
        if (polled.get(n) === sig) continue;
        try { openTable(n, st); polled.set(n, sig); } catch { /* 写坏的表读的时候再报 */ }
      }
      return json(res, 200, { r: st.data_revision });
    }
    // 与线上内容域同一道 CSRF 闸（data/routes.ts）：有 Sec-Fetch-Site 就必须是 same-origin；没有就比 Origin。
    //   · `Origin: null`（沙箱 iframe、data: 页面发来的）没有 Sec-Fetch-Site: same-origin 撑着 ⇒ 拒。浏览器在本页发的写总带 same-origin；
    //     唯一合法的 null 是本页设了 Referrer-Policy: no-referrer 的原生表单，那时浏览器照样带 Sec-Fetch-Site: same-origin，线上也是这样放行的。
    //   · 本地比线上多放一种：两样都没有（curl / 脚本，不是浏览器）—— 线上靠它挡带 cookie 的跨站请求，本地的 Host 闸已经把别的站挡在外面。
    const cross = isCross(req, origin);
    const crossErr = () => new ServeError(403, "cross_origin", T("route.cross_origin"));
    const ct = String(req.headers["content-type"] || "");
    const isJson = /^application\/json\b/i.test(ct);
    /** 只收 JSON（不是 ⇒ 415）；解析不出来回 null —— 线上这几条口都是「不是对象 ⇒ 422」，解析失败与之同一句。 */
    const jsonBody = (fix) => {
      if (!isJson) throw new ServeError(415, "bad_request", T("route.bad_request"), fix);
      if (body.tooLarge) throw new ServeError(413, "too_large", T("route.too_large"));
      try { return JSON.parse(body.buf.toString("utf8")); } catch { return null; }
    };

    if (path.startsWith("/_ai/")) {
      log("! 页面 AI（_ai/）本地不连模型 ⇒ 503 ai_unavailable");
      return json(res, 503, { error: { code: "ai_unavailable", message: T("ai.unavailable"), fix: "本地预览不连模型；页面应当退回不调模型的做法" } });
    }

    // ── SDK 那一组：/api/proposals/local/… ──
    const api = /^\/api\/proposals\/local\/(.+)$/.exec(path)?.[1];
    if (api !== undefined) {
      const st = loadState(), w = whoOf(st);
      if (!read && cross) throw crossErr();
      if (api === "me") {
        if (read) return json(res, 200, { me: w.me });
        if (readOnly && (method === "POST" || method === "DELETE")) return json(res, 200, { me: method === "POST" ? w.me : null }); // 归档里是谁就是谁：不凭空授权，也不改
        if (method === "POST") { st.me[w.key] = true; saveState(st); log(`✓ space.me.request()：按本地身份「${whoOf(st).me.name}」回（没有微信授权这一步）`); return json(res, 200, { me: whoOf(st).me }); }
        if (method === "DELETE") { st.me[w.key] = false; saveState(st); log("✓ space.me.revoke()：已撤回本地身份"); return json(res, 200, { me: null }); }
      }
      if (api === "data/_viewer" && read) return json(res, 200, { member: w.member, role: w.role, editor: w.editor, ...(w.member && w.profile ? { id: w.userId, name: w.name, title: w.title } : {}) });
      const m = /^data\/([^/]+)(?:\/(.+))?$/.exec(api);
      if (m) {
        const [, name, rest] = m;
        if (!rest && read) {
          const t = mustRead(name, st);
          let rows;
          try { rows = P.rowsForReader(t, pageRows(t, w), w.member); } catch (e) { if (e instanceof P.QueryError) return queryFail(res, e); throw e; }
          return json(res, 200, { proposal_id: "local", table: name, revision: t.revision, columns: P.visibleColumns(t.columns, t.expose, w.member), rows, data_revision: st.data_revision, append_open: t.appendOpen, members_only: t.membersOnly }, DATA_HEADERS(t, st));
        }
        if (rest === "query" && read) {
          const t = mustRead(name, st);
          try { return json(res, 200, { proposal_id: "local", table: name, revision: t.revision, ...P.queryForReader(t, pageRows(t, w), url.searchParams.get("q") ?? "", w.member) }, DATA_HEADERS(t, st)); }
          catch (e) { if (e instanceof P.QueryError) return queryFail(res, e); throw e; }
        }
        if (rest === "rows" && method === "POST") {
          const input = jsonBody(T("route.rows_fix"));
          if (!isObj(input)) throw new ServeError(422, "bad_request", T("route.bad_request"), T("route.rows_fix"));
          let x;
          try { x = opAppend(name, input.row, w, st); } catch (e) { if (isSvcErr(e)) return apiErr(res, e); throw e; }
          return json(res, 201, { proposal_id: "local", table: name, row_id: x.id, status: x.status, data_revision: x.data_revision, amount_cents: x.amount_cents, message: x.message, ignored_columns: x.ignored_columns, warnings: x.warnings, quota: x.quota }, { "X-Space-Data-Revision": String(x.data_revision) });
        }
        const wd = /^rows\/(\w{6,64})\/withdraw$/.exec(rest ?? "");
        if (wd && method === "POST") {
          if (!isJson) throw new ServeError(415, "bad_request", T("route.bad_request"), T("route.withdraw_fix"));
          if (!rowExists(name, wd[1], st)) throw rowMissing();
          const x = opWithdraw(name, wd[1], w, st);
          return json(res, 200, { proposal_id: "local", row_id: wd[1], table: name, withdrawn: true, ...x }, { "X-Space-Data-Revision": String(x.data_revision) });
        }
        if (rest === "edit" && method === "POST") {
          const input = jsonBody(T("route.edit_fix"));
          if (!isObj(input)) throw new ServeError(422, "bad_request", T("route.bad_request"), T("route.edit_fix"));
          let x;
          try { x = opEdit(name, input, w, st); } catch (e) { if (isSvcErr(e)) return apiErr(res, e); throw e; }
          return json(res, x.op === "insert" ? 201 : 200, editBody(x), { "X-Space-Data-Revision": String(x.data_revision) });
        }
        if (rest === "files" && method === "POST") {
          if (!/^(image\/[a-z0-9.+-]+|application\/octet-stream)\b/i.test(ct)) throw new ServeError(415, "bad_request", T("route.bad_request"), T("route.files_fix"));
          if (body.tooLarge) throw new ServeError(413, "too_large", T("route.files_too_large"));
          return json(res, 201, opUpload(name, url.searchParams.get("field") ?? "", body.buf, w, st));
        }
        const fm = /^files\/(\w{6,64})$/.exec(rest ?? "");
        if (fm && read) {
          // 取图：谁看得到与线上同一个判法（data/files.ts 的 canSeeFile，生成段里原样摘来的）—— 成员都看得到；上传者本人看得到自己的；
          // 其余读者只在「字段 visibility=all 且这一行 approved、没撤回、表不是只看自己的」时看得到。看不到一律 404（线上同：不让人拿 id 探哪张图存在）。
          const t = SERVE_TABLE_NAME.test(name) ? openTable(name, st) : null;
          // index.json 里的每个字段都核过才用（serveFileEntry）；拼出来的路径解析掉符号链接之后必须正好是 `.space/files/<表>/<图片号>.<扩展名>`。
          // （归档的内存目录里没有链接这回事：只看这个名字在不在。）
          const x = t ? serveFileEntry(loadFiles(filesIndex(name)), fm[1]) : null;
          const stored = (rel) => inState(join(base, rel)) && (archive ? existsSync(join(base, rel)) : serveRealRel(realBase(), join(base, rel)) === rel) && statSync(join(base, rel)).isFile();
          const fileRel = x ? `${SERVE_STATE_DIR}/files/${name}/${fm[1]}.${x.ext}` : null;
          let file = x && stored(fileRel) ? join(base, fileRel) : null;
          const row = x?.row_id ? t.extra.find((r) => r.id === x.row_id) : null;
          const ok = !!file && !(x.row_id && !row) && LOCAL_CAN_SEE_FILE({ byUserId: x.by_user_id ?? null, visitorId: x.visitor_id ?? null, fieldKey: x.field }, t,
            row ? { status: row.status, visitorId: row.visitor_id, byUserId: row.by_user_id ?? null, withdrawn: typeof row.row._withdrawn_at === "string" } : null, { member: t.limited ? w.editor : w.member, userId: w.userId, visitorId: w.visitorId, ...(t.limited ? { ruleReadable: false } : {}) });
          if (!ok) return text404();
          const thumbRel = `${SERVE_STATE_DIR}/files/${name}/${fm[1]}.thumb.${x.ext}`; // 有缩略图（从归档解出来的目录才有）且要的是缩略图（`?s=t`）⇒ 出它（过同一道路径检查）
          if (url.searchParams.get("s") === "t" && stored(thumbRel)) file = join(base, thumbRel);
          return send(res, 200, { "Content-Type": x.mime, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" }, method === "HEAD" ? "" : readFileSync(file));
        }
        if (/^locate(\/|$)/.test(rest ?? "") && method === "POST") throw new ServeError(503, "location_unavailable", "本地预览拿不到位置", "定位打卡要线上的定位凭据；本地 space.location() 一律回 location_unavailable");
      }
      return json(res, 404, { error: { code: "not_found", message: T("route.page_not_found") } });
    }

    // ── 内容域那一组：只认包根下的 `_data/`（线上 DATA_PATH 同口径 —— 子目录里的 `_data/` 就是普通文件）──
    const dm = /^\/_data\/([^/]+?)(\.json)?$/.exec(path);
    const sub = /^\/_data\/([^/.]+)\/([^/]+)$/.exec(path);
    if (sub && method === "DELETE" && /^[0-9A-Za-z]{10,40}$/.test(sub[2])) {
      if (cross) throw crossErr();
      if (!SERVE_TABLE_NAME.test(sub[1])) throw new ServeError(422, "invalid_table_name", T("read.invalid_table_name"));
      const st = loadState();
      if (!rowExists(sub[1], sub[2], st)) throw rowMissing();
      const x = opWithdraw(sub[1], sub[2], whoOf(st), st);
      return json(res, 200, { id: sub[2], table: sub[1], withdrawn: true, ...x }, { "X-Space-Data-Revision": String(x.data_revision) });
    }
    if (method === "DELETE") return text404(); // 线上内容域的 DELETE 只认 ./_data/<表>/<行号>，别的一律 404
    if (sub && sub[2] === "_edit" && method === "POST") {
      if (cross) throw crossErr();
      if (!SERVE_TABLE_NAME.test(sub[1])) throw H("append.invalid_table_name");
      const input = jsonBody(T("route.edit_content_fix"));
      if (!isObj(input)) throw new ServeError(422, "bad_request", T("route.bad_request"), T("route.edit_fix"));
      const st = loadState();
      const x = opEdit(sub[1], input, whoOf(st), st);
      return json(res, x.op === "insert" ? 201 : 200, editBody(x), { "X-Space-Data-Revision": String(x.data_revision) });
    }
    if (sub && sub[2] === "_import" && method === "POST") {
      if (cross) throw crossErr();
      const st = loadState();
      if (!SERVE_TABLE_NAME.test(sub[1])) throw H("append.invalid_table_name");
      if (!whoOf(st).member) throw new ServeError(403, "members_only", T("route.import_members"), T("route.import_members_fix"));
      log("! 页面上传文件更新底表（_import）本地不解析 csv / xlsx ⇒ 403 import_not_enabled");
      throw new ServeError(403, "import_not_enabled", T("route.import_not_enabled"), "本地预览不解析上传的文件：直接改 _data/<表>.json（线上没开通时也是这个错误码）");
    }
    if (dm && method === "POST" && !dm[2]) {
      const table = dm[1];
      const isForm = /^application\/x-www-form-urlencoded\b/i.test(ct);
      // 303 回哪一页：同源 Referer（不是 _data 本身），拿不到回入口；`_next` 相对路径可覆盖，越界忽略（线上 formReturn 同口径）
      const hostOf = new URL(origin).host; // 经 https 隧道进来时 Referer 是 https 的：比 Host，不比 scheme
      const formReturn = (next, review) => {
        const from = (() => { try { const r = new URL(String(req.headers.referer || ""), origin); return r.host === hostOf && !r.pathname.startsWith("/_data/") ? r : null; } catch { return null; } })() ?? new URL(`/${String((manifest && manifest.entry) || "index.html").split("/").map(encodeURIComponent).join("/")}`, origin);
        let dest = from;
        if (safeNext(next)) { try { const n = new URL(next, from); if (n.host === hostOf && !n.pathname.startsWith("/_data/")) dest = n; } catch { /* 越界即忽略 */ } }
        dest.searchParams.set("space_submitted", table);
        if (review) dest.searchParams.set("space_review", "1");
        return dest.pathname + dest.search + dest.hash;
      };
      try {
        if (cross) throw crossErr();
        // 判序照线上（data/routes.ts 的 POST /v/:versionId/*）：表名 → 大小 → 解析 → 类型 → 是不是一行 → 才看表在不在、开没开
        if (!SERVE_TABLE_NAME.test(table)) throw H("append.invalid_table_name");
        const st = loadState(), w = whoOf(st);
        if (body.tooLarge) throw new ServeError(413, "too_large", T("route.too_large"));
        const text = body.buf.toString("utf8");
        let row, next = null;
        if (isForm) {
          row = {};
          for (const [k, v] of new URLSearchParams(text)) { if (k === "_next") next = v; else if (!k.startsWith("_")) row[k] = v; }
        } else if (isJson) {
          try { row = JSON.parse(text); } catch { throw new ServeError(400, "bad_request", T("route.bad_request"), T("route.row_fix")); }
        } else throw new ServeError(415, "bad_request", T("route.bad_request"), T("route.content_type_fix"));
        if (!isObj(row)) throw new ServeError(422, "row_not_object", T("route.row_not_object"), T("route.row_not_object_fix"));
        const x = opAppend(table, row, w, st);
        if (!isForm) return json(res, 201, { id: x.id, status: x.status, table, data_revision: x.data_revision, message: x.message, ignored_columns: x.ignored_columns, warnings: x.warnings, quota: x.quota }, { "X-Space-Data-Revision": String(x.data_revision) });
        return send(res, 303, { Location: formReturn(next, x.review) }, "");
      } catch (e) {
        if (isForm && e instanceof ServeError) return formErr(res, e.status, e.code, e.message, e.fix, formReturn(null).replace(/([?&])space_submitted=[^&#]*&?/, "$1").replace(/[?&]$/, ""));
        throw e;
      }
    }
    if (!read) return send(res, 405, { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" }, "method not allowed");
    if (sub && sub[2] === "query") {
      const st = loadState(), t = openTable(sub[1], st);
      if (t) {
        try { return json(res, 200, P.queryForReader(t, pageRows(t, whoOf(st)), url.searchParams.get("q") ?? "", whoOf(st).member), DATA_HEADERS(t, st)); }
        catch (e) { if (e instanceof P.QueryError) return queryFail(res, e); throw e; }
      }
    }
    if (dm && dm[2]) {
      const st = loadState(), t = openTable(dm[1], st);
      if (t) {
        const w = whoOf(st);
        let rows;
        try { rows = P.rowsForReader(t, pageRows(t, w), w.member); } catch (e) { if (e instanceof P.QueryError) return queryFail(res, e); throw e; }
        return send(res, 200, { "Content-Type": "application/json; charset=utf-8", ...DATA_HEADERS(t, st) }, method === "HEAD" ? "" : JSON.stringify(rows));
      }
    }

    // 包根下的 `_data/`：表文件（<表>.json）只从上面那条**按身份投影**的读口出，绝不当静态文件原样给 —— 大小写不敏感的文件系统上
    // `/_DATA/x.json`、`/_data/X.json` 读到的是同一个文件，原样给就绕开了 reader_rows / expose / 私密字段。（`<表>.meta.json` 与子目录是普通文件。）
    const segs = path.split("/").filter(Boolean);
    // 目录里就叫 `_data/Config.json`（带大写，不是合法表名）的文件也在此列：大小写不敏感的文件系统上它就是表 `config` 的文件
    //   （`/_data/config.json` 读到的是它），原样给等于绕开投影。线上把这种文件当普通包内文件出 —— 这一点本地从严，说明书 §2 记了。
    // 归档（`view`）：这一版自己带的 `_data/<名>.json`、又没有同名的表 ⇒ 是包里的普通文件，线上也照文件出（有同名表的已经在上面按投影出了；
    // 被表顶掉的包内文件不在 statics 里，见 createLpzViewer）。大小写不同的写法照样 404。
    const packaged = !!archive && segs[0] === "_data";
    if (!packaged && segs[0] && segs[0].toLowerCase() === "_data" && (segs[0] !== "_data" || (segs.length === 2 && /^[a-z][a-z0-9_]{0,63}\.json$/i.test(segs[1])))) return text404();

    // 入口是 PDF：本地的最小查看页（pdf.js 走上面的引擎缓存）。`?space_raw=1` / 直接点 .pdf 文件名照常出原文件。
    const entry = String((manifest && manifest.entry) || "");
    const rootPdfs = () => readdirSync(base).filter((f) => /\.pdf$/i.test(f));
    const statics = archive?.statics ?? null, ancestors = archive?.frameAncestors ?? origin;
    // manifest 是包里的文件（不可信）：entry 的每一段都得是正经的文件名（不含 `..`、点开头、反斜杠），才拿去拼路径问文件系统
    const entryOk = entry.split("/").every((x) => x && x !== ".." && !x.startsWith(".") && !/[\0\\]/.test(x));
    const pdfEntry = /\.pdf$/i.test(entry) ? (entryOk ? entry : null) : !statics && !entry && !existsSync(join(base, "index.html")) && rootPdfs().length === 1 ? rootPdfs()[0] : null;
    if (!sw && pdfEntry && (path === "/" || path === "/index.html") && (statics ? !!statics.find(pdfEntry) : exactPath(pdfEntry.split("/")) && serveRealRel(realBase(), join(base, pdfEntry)) !== null)) {
      return send(res, 200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": serveHtmlCsp(ancestors) }, method === "HEAD" ? "" : servePdfPage(`/${pdfEntry.split("/").map(encodeURIComponent).join("/")}`, (manifest && manifest.title) || pdfEntry));
    }

    // 归档里的一版：与线上内容路由（src/viewer/serve.ts 的 /v/:versionId/*）同一套出法 ——
    //   `/` = manifest.entry；按路径找不到 ⇒ 兜底匹配（大小写不同 / 只有文件名对得上且唯一）；HTML 不超过上限才加 SDK 那一行；其余文件认单区间 Range。
    if (statics) {
      const enc = (r) => r.split("/").map(encodeURIComponent).join("/");
      // `/`：入口在子目录里 ⇒ 跳到它自己的地址（与上面普通目录同一个道理：在 `/` 上出它的字节，页面里的相对路径全解析错）
      if (!segs.length && statics.entry && statics.entry.includes("/") && statics.find(statics.entry)) return send(res, 302, { Location: `/${enc(statics.entry)}${url.search}` }, "");
      const rel = segs.join("/") || statics.entry;
      const f = rel ? statics.find(rel) : null;
      if (!f) return text404();
      const html = /^text\/html/i.test(f.mime);
      const headers = { "Content-Type": f.mime };
      if (/^(text\/html|image\/svg\+xml)/i.test(f.mime)) headers["Content-Security-Policy"] = serveHtmlCsp(ancestors);
      else {
        headers["Content-Security-Policy"] = `default-src 'none'; sandbox; frame-ancestors 'self' ${ancestors}`;
        const dlName = url.searchParams.get("space_dl");
        if (dlName) headers["Content-Disposition"] = serveAttachmentHeader(dlName, f.path);
      }
      if (html && f.size <= P.SDK_INJECT_MAX) return send(res, 200, headers, method === "HEAD" ? "" : Buffer.from(injectLocalSdk(statics.read(f).toString("utf8"), { deck }), "utf8"));
      const range = html ? null : P.parseRange(req.headers.range, f.size);
      if (range === "unsatisfiable") return send(res, 416, { "Content-Range": `bytes */${f.size}`, "Accept-Ranges": "bytes" }, "");
      headers["Accept-Ranges"] = "bytes";
      headers["Content-Length"] = String(range ? range.end - range.start + 1 : f.size);
      if (range) headers["Content-Range"] = `bytes ${range.start}-${range.end}/${f.size}`;
      const go = () => {
        res.writeHead(range ? 206 : 200, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers });
        if (method === "HEAD") return res.end();
        return pipeline(statics.open(f, range), res).catch(() => { res.destroy(); });
      };
      // 流式出的文件：先确认它对得上归档清单里的 sha256（对过的记着；启动时整份核对过就不再读），对不上不出
      return statics.ensure ? statics.ensure(f).then(go, (e) => { log(`! ${f.path}：${e?.message || e}`); return send(res, 502, { "Content-Type": "text/plain; charset=utf-8" }, "这个文件的内容与归档清单里的 sha256 不符，不出"); }) : go();
    }

    // 静态文件：与线上内容路由（src/viewer/serve.ts 的 /v/:versionId/*）同一套出法 ——
    //   `/` = manifest.entry（没写 = index.html）；按路径原样找（见 exactPath）找不到 ⇒ 线上那条兜底（P.fallbackArtifact：只是大小写不同、
    //   或只有文件名对得上，且唯一）；HTML 不超过 P.SDK_INJECT_MAX 才加 SDK 那一行；其余文件认单区间 Range（P.parseRange；视频拖进度条靠它）。
    const kind = (f) => { try { const x = statSync(f); return x.isDirectory() ? "dir" : x.isFile() ? "file" : null; } catch { return null; } };
    // 包里有、但线上不当文件出的两种：表文件（只走上面按身份投影的读口）、被当成 manifest 用的包根 manifest.json（push 不上传它）。
    const notServed = (rel) => /^_data\/[a-z][a-z0-9_]{0,63}\.json$/i.test(rel) || (!!manifestFile && rel === manifestFile);
    /** 包内路径 → 磁盘上的文件：先原样找，找不到再走线上那条兜底（候选 = push 会带上去的文件；目录补的 index.html 不走兜底）。 */
    // 真正落在哪：符号链接解开之后必须还在这个目录里，且不是点文件 / `.space/` / 表文件 / manifest —— 包里一个 `l -> ../../.ssh`
    // 不能让页面里的脚本读到 `/l/id_ed25519`，指向表文件的链接也不能绕开按身份的投影。（线上的包里没有符号链接：push 遇到这种会拒绝。）
    // 路径中间的目录也不能是链接（哪怕指的是包里的另一个目录）：push 不带目录链接，线上没有这个地址。最后一段可以是指向包里普通文件的链接。
    const realOk = (rel, abs) => {
      const r = serveRealRel(realBase(), abs);
      const up = rel.split("/").slice(0, -1).join("/");
      const dirOk = !up || (serveRealRel(realBase(), dirname(abs)) ?? "").normalize("NFC") === up.normalize("NFC");
      if (dirOk && r !== null && !r.split("/").some((x) => x.startsWith(".") || x === "node_modules") && !notServed(r)) return true;
      if (dirOk && r === rel && r.split("/").includes("node_modules")) warnOnce("node_modules", `! /${rel}：node_modules/ 里的文件不出 —— push 不上传 node_modules/（线上没有这个地址），本地按 404。页面要用的那一个文件拷到包里别的目录（比如 vendor/）再引用`);
      else if (!dirOk || r === null || r !== rel) warnOnce(`link:${rel}`, `! /${rel}：这是个符号链接，指向这个目录之外或不当页面文件出的地方 —— 本地按 404 出，push 也不会带它`);
      return false;
    };
    const locate = (relSegs, { fallback = true } = {}) => {
      const rel = relSegs.join("/");
      const abs = join(base, ...relSegs);
      if (manifestFile && rel === manifestFile) warnOnce("manifest-file", `! /${rel}：这是这一版的 manifest，push 不上传它 —— 线上没有这个文件，本地也按 404 出`);
      if (!notServed(rel) && exactPath(relSegs) && kind(abs) === "file") return realOk(rel, abs) ? { rel, abs } : null;
      if (!fallback) return null;
      let hit = null;
      // 清单是记下来的（见 createServeWalkCache）：对上的文件要是已经不在了，重走一遍再对一次。
      for (let pass = 0; pass < 2; pass++) {
        hit = P.fallbackArtifact(candidatesOf(pass ? walkFresh() : walked(), notServed), rel);
        if (!hit || (kind(hit.abs) === "file" && realOk(hit.path, hit.abs))) break;
        hit = null;
      }
      if (hit) warnOnce(`fallback:${rel}`, `! /${rel}：包里没有这个路径，按线上的兜底给了「${hit.path}」（大小写不同，或只有文件名对得上）—— 把页面里的地址改对更稳`);
      return hit ? { rel: hit.path, abs: hit.abs } : null;
    };
    const enc = (rel) => rel.split("/").map(encodeURIComponent).join("/");
    if (relative(base, join(base, ...segs)).split(/[\\/]/)[0] === "..") return send(res, 400, { "Content-Type": "text/plain; charset=utf-8" }, "bad path");
    if (sw) {
      // --allow-service-worker：与线上给 SW 脚本的规矩一样 —— 包里确有这个文件（原样的路径，不走兜底）、是 JS；每次都回来核对（no-cache）；
      // SW 自己的 CSP 用线上那一份。不发 Service-Worker-Allowed：作用域只能是脚本所在的目录（线上工作区源上也是这样）。
      const hit = segs.length ? locate(segs, { fallback: false }) : null;
      const swMime = hit ? SERVE_MIME[extname(hit.abs).slice(1).toLowerCase()] || "" : "";
      if (!hit || !P.isScriptMime(swMime)) return swRetire(res, method, path);
      warnOnce("sw-allowed", `! /${hit.rel}：给了页面的 Service Worker 脚本（--allow-service-worker）。它会留在 ${origin} 这个地址上；之后在同一个端口 serve 别的目录（不带这个参数）时会被注销`);
      return send(res, 200, { "Content-Type": swMime, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": P.CONTENT_SW_CSP }, method === "HEAD" ? "" : readFileSync(hit.abs));
    }
    let found = null;
    if (!segs.length && entry && entry !== "index.html") {
      // `/`：manifest 里写的入口（线上的 /v/<版本>/ 给的就是它）。入口在子目录里 ⇒ 跳到它自己的地址（线上外框装的也是这个地址；
      // 在 `/` 上直接出它的字节，页面里的相对路径就全解析错了）。
      const es = entry.split("/");
      found = es.every((p) => p && p !== ".." && !p.startsWith(".") && !/[\0\\]/.test(p)) ? locate(es) : null;
      if (!found) { warnOnce(`entry:${entry}`, `! manifest 的 entry「${entry}」不在这个目录里 —— 线上打开会是 404`); return text404(); }
      if (found.rel.includes("/")) return send(res, 302, { Location: `/${enc(found.rel)}${url.search}` }, "");
    } else if (exactPath(segs) && kind(join(base, ...segs)) === "dir") {
      // 目录 ⇒ index.html。根目录线上也这样（入口）；子目录是本地多给的方便 —— 线上只按文件路径出，`sub/` 是 404，所以说一声。
      if (!path.endsWith("/")) return send(res, 301, { Location: `${url.pathname}/${url.search}` }, "");
      if (segs.length) warnOnce(`dirindex:${segs.join("/")}`, `! /${segs.join("/")}/：线上不会替子目录补 index.html（只有入口这样）—— 链接写全 /${segs.join("/")}/index.html`);
      found = locate([...segs, "index.html"], { fallback: false });
    } else if (segs.length) found = locate(segs);
    if (!found) return text404();
    const { abs: file, rel } = found;
    const mime = SERVE_MIME[extname(file).slice(1).toLowerCase()] || "application/octet-stream";
    const size = statSync(file).size;
    const headers = { "Content-Type": mime };
    if (/^(text\/html|image\/svg)/.test(mime)) headers["Content-Security-Policy"] = serveHtmlCsp(origin);
    else {
      // `?space_dl=<名>`（点击委托补的）⇒ attachment。线上 /v/ 的非 HTML 带 `Access-Control-Allow-Origin: *`（外框与内容不同源，要读得到）；
      // 本地只有一个源、页面自己读自己的文件用不着它 —— 而回环地址上的 ACAO * 等于让你开着的任何网站都能读这个目录，所以不带。
      const dlName = url.searchParams.get("space_dl");
      if (dlName) headers["Content-Disposition"] = serveAttachmentHeader(dlName, rel);
    }
    if (/^text\/html/.test(mime)) {
      // HTML：加 SDK 那一行（长度会变 ⇒ 这条路不谈 Range，线上同）。超过上限的线上一个字节不加（页面里没有 window.space），本地同样原样出。
      if (size <= P.SDK_INJECT_MAX) return send(res, 200, headers, method === "HEAD" ? "" : Buffer.from(injectLocalSdk(readFileSync(file).toString("utf8"), { deck }), "utf8"));
      warnOnce(`big:${rel}`, `! /${rel}：${(size / 1048576).toFixed(1)} MB，超过 ${P.SDK_INJECT_MAX / 1048576} MB —— 线上对这么大的 HTML 不加 SDK（页面里没有 window.space），本地同样原样出`);
      return send(res, 200, headers, method === "HEAD" ? "" : readFileSync(file));
    }
    const range = P.parseRange(typeof req.headers.range === "string" ? req.headers.range : undefined, size);
    if (range === "unsatisfiable") return send(res, 416, { "Content-Range": `bytes */${size}`, "Accept-Ranges": "bytes" }, "");
    headers["Accept-Ranges"] = "bytes";
    headers["Content-Length"] = String(range ? range.end - range.start + 1 : size);
    if (range) headers["Content-Range"] = `bytes ${range.start}-${range.end}/${size}`;
    if (method === "HEAD") return send(res, range ? 206 : 200, headers, "");
    return send(res, range ? 206 : 200, headers, range ? serveReadSlice(file, range.start, range.end) : readFileSync(file));
  };

  return async (req, res) => {
    // Host 闸（DNS 重绑定）：别的站把自己的域名解析到 127.0.0.1 之后，它的页面和这里「同源」，能读能写 —— 但浏览器发来的 Host 仍是它自己的域名，
    // 所以只认名字：回环地址的三个名字（任何端口 —— 经 ssh -L / 编辑器的端口转发进来，浏览器里的端口与监听的本来就不同），
    // 加上启动时用 --allow-host 逐个写明的（隧道的域名、hosts 里起的别名）。其余一律 421，不读请求体、不碰目录。
    const hostHeader = String(req.headers.host || "").toLowerCase();
    if (!hostAllowed(hostHeader)) return json(res, 421, { error: { code: "host_not_allowed", message: "本地 serve 只接受发给 127.0.0.1 / localhost / [::1] 的请求", fix: "用启动时打印的那个地址打开页面。经隧道或 hosts 里起的别名访问时，启动时加 --allow-host <主机名[:端口]>（可以写多个，没有通配）" } });
    const origin = `http://${hostHeader}`;
    const bad = () => send(res, 400, { "Content-Type": "text/plain; charset=utf-8" }, "bad path");
    let url;
    // 请求行里的路径接在自己的源后面解析（`//_data/x.json` 是路径，不是「主机名 _data」）
    try { const target = String(req.url || "/"); url = target.startsWith("/") ? new URL(origin + target) : new URL(target, origin); } catch { return bad(); }
    let raw;
    try { raw = decodeURIComponent(url.pathname); } catch { return bad(); }
    // 反斜杠（%5C）在 Windows 上是路径分隔符；`..` 不让出目录
    if (/[\0\\]/.test(raw) || raw.split("/").includes("..")) return bad();
    // 路径规整成「段」再判：连着的斜杠并成一个（`/_data//x.json` 就是 `/_data/x.json`，走按身份投影的读口，不是静态文件）。
    // 任何一段以点开头（`.space`、`.env`、`.git` …大小写、百分号编码都一样）⇒ 404：点文件不是页面的文件，push 也不带它们；
    // 一段以点或空格结尾（Windows 会把 `x.` / `x ` 当成 `x`）、Windows 上带冒号（备用数据流 `x::$DATA`）同样 404。
    const parts = raw.split("/").filter(Boolean);
    if (parts.some((p) => p.startsWith(".") || /[. ]$/.test(p) || (process.platform === "win32" && p.includes(":")))) return send(res, 404, { "Content-Type": "text/plain; charset=utf-8" }, "not found");
    const path = `/${parts.join("/")}${raw.endsWith("/") && parts.length ? "/" : ""}`;
    try { return await route(req, res, url, path, origin); }
    catch (e) {
      if (res.headersSent) { res.end(); return undefined; }
      // ServeError = 本地照线上写的拒绝；带 code + status 的是从 src/ 生成进来的那几个函数抛的线上错误本身
      if (e instanceof ServeError || (e && typeof e.code === "string" && Number.isInteger(e.status))) return json(res, e.status, errBody(e));
      log(`! 本地 serve 出错：${e?.stack || e}`);
      return json(res, 500, { error: { code: "local_error", message: String(e?.message || e) } });
    }
  };
};

// ── 归档 .lpz 的读一侧（verify / view / unpack，以及 export 下载完的核对）──────────────────────────────
// 与服务端 `src/archive/read.ts` 同一套判法、同一组错误代号（`src/viewer/lpz-view.test.ts` 拿同一批坏归档喂两边，代号必须一样）。
// 格式常量、路径规则、条目名规则不是手抄：在上面那段生成的 LOCAL_PURE 里（源头 `src/archive/format.ts`，改了没重新生成单测当场红）。
// 只用 Node 内置模块：自己读 zip 的中央目录，按条目随机读、流式解压 —— 不把整份归档读进内存，也不解到磁盘上。
// ★ 不信归档（它可能是别人发来的文件）。服务端有的闸这里都有：条目名必须是安全的相对路径、不许重名、不认加密 / ZIP64 / 别的压缩方式、
//   条目数 / 中央目录字节数 / 声明的解压后总量三道上限、条目的数据区不许互相重叠、清单与条目一一对上、解压出来比声明的多一个字节就停。
//   比服务端多判的（服务端收、这里不收，都是 bad_entry / size_mismatch）：原样存储的条目压缩前后的大小必须相同；条目的文件头必须与中央目录
//   说的是同一回事（压缩方式、没有加密位；没用数据描述符时 CRC 与两个大小也要相同）—— 别的解压工具有的信文件头、有的信目录，
//   两处不一致的归档在它们手里解出来的会是另一份内容。CRC-32 本身不重算：完整性靠清单里每个文件的 sha256（manifest.json 自己由文件尾那一行钉住）。
export class LpzReadError extends Error {
  constructor(code, message, path) { super(message); this.name = "LpzReadError"; this.code = code; if (path !== undefined) this.path = path; }
}
const lpzFail = (code, message, path) => { throw new LpzReadError(code, message, path); };
/** 读一侧的上限：四条都取自服务端的 LPZ_LIMITS（生成进来的那一份），与 `src/archive/read.ts` 判的是同一组数。 */
export const LPZ_READ_LIMITS = (() => {
  const L = LOCAL_PURE.LPZ_LIMITS;
  return {
    /** 中央目录里的条目数（含 manifest.json）。 */
    maxEntries: L.maxEntries,
    /** 整份读进内存的单个 JSON 文件。 */
    maxJsonBytes: L.maxJsonBytes,
    /** NDJSON 的一行（UTF-8 字节数，不含换行）。 */
    maxLineBytes: L.maxLineBytes,
    /** 一个 JSON 文件 / NDJSON 一行里对象与数组最多嵌套多少层。 */
    maxJsonDepth: L.maxJsonDepth,
    /** 中央目录本身（要整份读进内存）。 */
    maxCentralDirBytes: L.maxDirectoryBytes,
    /** 全部条目声明的解压后字节数之和。 */
    maxInflateBytes: L.maxTotalBytes,
  };
})();
const LPZ_CHUNK = 64 * 1024;
const lpzIsObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const lpzIsStr = (v, max = 4096) => typeof v === "string" && v.length > 0 && v.length <= max;
const lpzIsCount = (v) => Number.isSafeInteger(v) && v >= 0;
const lpzArr = (v) => (Array.isArray(v) ? v : []);
/**
 * manifest.json 的形状：与服务端 `src/archive/format.ts` 的 LpzManifest 逐字段同一个判法（必填 / 可空 / 长度 / 取值；多出来的字段照规格忽略）。
 * 不对回一句说明，对回 null。`src/viewer/lpz-view.test.ts` 把一份好清单的每个字段挨个改坏，两边的结论必须一样 —— 服务端改了形状这里没跟上，单测当场红。
 */
export const lpzManifestIssue = (m) => {
  const str = (v, max = Infinity, min = 0) => typeof v === "string" && v.length >= min && v.length <= max;
  const id = (v) => str(v, 64, 1), opt = (v, ok) => v === undefined || ok(v), nul = (v, ok) => v === null || ok(v);
  if (!lpzIsObj(m)) return "不是 JSON 对象";
  if (m.format !== LOCAL_PURE.LPZ_FORMAT) return "format 不对";
  if (!str(m.created_at, 40, 10)) return "created_at 缺失或不是时刻";
  if (!str(m.generator, 128)) return "generator 缺失或太长";
  const src = m.source;
  if (!lpzIsObj(src) || !str(src.base_url, 512) || !str(src.region, 16) || !nul(src.service_version, (v) => str(v, 64)) || !nul(src.commit, (v) => str(v, 64))) return "source 不完整";
  const sc = m.scope;
  if (!lpzIsObj(sc) || !["page", "folder", "workspace"].includes(sc.kind) || !id(sc.id) || !id(sc.workspace_id) || !str(sc.name) || !["all", "current"].includes(sc.versions)) return "scope 不完整";
  if (!opt(sc.part, (p) => lpzIsObj(p) && nul(p.after, id) && nul(p.next, id) && opt(p.readers, (v) => str(v, 64, 8) && /^[0-9A-Za-z_-]+$/.test(v)))) return "scope.part 不完整";
  const c = m.counts;
  if (!lpzIsObj(c) || ["pages", "versions", "version_files", "tables", "base_rows", "reader_rows", "feedback_threads", "feedback_events", "reader_files", "entries", "bytes"].some((k) => !lpzIsCount(c[k]))) return "counts 不完整";
  if (!Array.isArray(m.pages) || m.pages.some((p) => !lpzIsObj(p) || !id(p.id) || !str(p.title) || !str(p.dir) || !opt(p.self_only, (v) => typeof v === "boolean"))) return "pages 不完整";
  if (!Array.isArray(m.skipped) || m.skipped.some((x) => !lpzIsObj(x) || !str(x.kind, 64, 1) || !str(x.reason, 64, 1) || !opt(x.page_id, id) || !opt(x.version_id, id) || !opt(x.table, (v) => str(v)) || !opt(x.path, (v) => str(v)) || !opt(x.count, lpzIsCount))) return "skipped 不完整";
  if (!Array.isArray(m.files) || m.files.some((f) => !lpzIsObj(f) || !str(f.path, 1024, 1) || !lpzIsCount(f.size) || typeof f.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(f.sha256))) return "files 不完整";
  return null;
};
/**
 * 换算一页（view / unpack）时的上限。归档可能是别人给的：十几 KB 的压缩数据能声明几百万行空行，全读进内存就是几百 MB。
 * 行数取线上上限的 4 倍（线上以后放宽也不至于拒掉真归档）：底表 = 大表档 5 万行 × 4；写回 =（读者 5000 + 成员 20000）× 4。
 * 字节数按解压后的 NDJSON 算：单个文件 128 MiB（线上大表档单表 20 MB）、一页合计 256 MiB（线上每页合计 32 MB）。
 */
export const LPZ_LOAD_LIMITS = (() => {
  const A = LOCAL_PURE.APPEND_LIMITS;
  return { maxTableRows: 4 * 50000, maxReaderRows: 4 * (A.rowsPerTable + A.memberRowsPerTable), maxListLines: 200000, maxNdjsonBytes: 128 * 1024 * 1024, maxPageNdjsonBytes: 256 * 1024 * 1024 };
})();

/**
 * 打开并校验一份归档：zip 结构、文件尾那一行、manifest.json、清单与条目一一对上。不对就抛 LpzReadError（code 同服务端）。
 * 回的对象：manifest / entries / has / stream（可带单区间）/ bytes / bytesSync / json / ndjson / lines / verify / close。
 * 整份读进内存的（bytes / json）都有上限，且读完就对清单里的 sha256；NDJSON 边读边算、读到头对不上就抛；
 * 流式出字节的（stream）自己不算 —— 用之前先 `await ensure(path)`：这个文件还没核对过就整份读一遍对 sha256，对过的记着不再读。
 * 所以不管开头有没有整份 verify()（`--no-verify`），交到页面 / 磁盘上的每个文件都是对过清单的。
 */
export const openLpzFile = (file, { allowMissingComment = false } = {}) => {
  const { LPZ_FORMAT, LPZ_PATHS, manifestShaOfComment, safeEntryPath } = LOCAL_PURE;
  const LIM = LPZ_READ_LIMITS;
  const fd = openSync(file, constants.O_RDONLY);
  let closed = false;
  const close = () => { if (!closed) { closed = true; closeSync(fd); } };
  const read = (offset, length) => {
    const b = Buffer.allocUnsafe(length);
    let got = 0;
    while (got < length) { const n = readSync(fd, b, got, length - got, offset + got); if (!n) break; got += n; }
    return got === length ? b : b.subarray(0, got);
  };
  try {
    // ① 文件尾与中央目录
    const size = fstatSync(fd).size;
    if (size < 22) lpzFail("not_zip", "文件太小，不是完整的归档");
    const tailLen = Math.min(size, 22 + 0xffff), tail = read(size - tailLen, tailLen);
    let at = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50 && i + 22 + tail.readUInt16LE(i + 20) === tail.length) { at = i; break; }
    if (at < 0) lpzFail("not_zip", "找不到归档的结尾记录：文件不完整（下载没有完成），或者不是 zip");
    const count = tail.readUInt16LE(at + 10), cdSize = tail.readUInt32LE(at + 12), cdOffset = tail.readUInt32LE(at + 16);
    if (tail.readUInt16LE(at + 4) !== 0 || tail.readUInt16LE(at + 6) !== 0 || tail.readUInt16LE(at + 8) !== count) lpzFail("bad_entry", "不支持分卷的归档");
    const eocdPos = size - tailLen + at;
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff || (at >= 20 && tail.readUInt32LE(at - 20) === 0x07064b50)) lpzFail("zip64_unsupported", "这份归档用了 ZIP64，livepage-archive/v1 不支持");
    if (count > LIM.maxEntries) lpzFail("too_many_entries", `归档里的文件数超过上限 ${LOCAL_PURE.LPZ_LIMITS.maxEntries}`);
    if (cdSize > LIM.maxCentralDirBytes) lpzFail("too_large", `归档的中央目录超过上限 ${LIM.maxCentralDirBytes} 字节`);
    if (cdOffset + cdSize > eocdPos) lpzFail("not_zip", "中央目录的位置不对");
    const comment = tail.subarray(at + 22).toString("latin1");
    const cd = read(cdOffset, cdSize);
    if (cd.length !== cdSize) lpzFail("not_zip", "中央目录读不全");
    const entries = [], byPath = new Map();
    let declared = 0;
    for (let p = 0, i = 0; i < count; i++) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) lpzFail("not_zip", "中央目录的条目损坏");
      const flags = cd.readUInt16LE(p + 8), method = cd.readUInt16LE(p + 10), crc = cd.readUInt32LE(p + 16), compressedSize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28), extraLen = cd.readUInt16LE(p + 30), commentLen = cd.readUInt16LE(p + 32), offset = cd.readUInt32LE(p + 42);
      if (p + 46 + nameLen + extraLen + commentLen > cd.length) lpzFail("not_zip", "中央目录的条目损坏");
      const path = cd.subarray(p + 46, p + 46 + nameLen).toString("utf8");
      p += 46 + nameLen + extraLen + commentLen;
      if (compressedSize === 0xffffffff || usize === 0xffffffff || offset === 0xffffffff) lpzFail("zip64_unsupported", "这份归档用了 ZIP64，livepage-archive/v1 不支持", path);
      if (flags & 0x1) lpzFail("bad_entry", "归档里有加密的文件", path);
      if (method !== 0 && method !== 8) lpzFail("bad_entry", `不认识的压缩方式 ${method}`, path);
      if (!safeEntryPath(path)) lpzFail("bad_entry", "归档里有不安全的文件名（绝对路径、`..`、目录条目或控制字符）", path);
      if (byPath.has(path)) lpzFail("duplicate_entry", "归档里有两个同名的文件", path);
      if (offset + 30 > cdOffset) lpzFail("not_zip", "条目的位置不对", path);
      declared += usize;
      if (declared > LIM.maxInflateBytes) lpzFail("too_large", `归档声明的解压后总大小超过上限 ${LIM.maxInflateBytes} 字节`, path);
      const e = { path, size: usize, compressedSize, method, offset, nameLen, crc };
      entries.push(e); byPath.set(path, e);
    }
    // 条目互不重叠（多条目指向同一段压缩数据 = 用很小的文件声明很大的内容）。这里按目录算的是下界（文件头 30 字节 + 名字 + 压缩数据）：
    // 文件头里的扩展区长度要读到文件头才知道，所以把「最远能到哪」记在条目上，取它的字节时按真实的起点再判一次（dataAt）。
    const byOffset = [...entries].sort((a, b) => a.offset - b.offset);
    for (let i = 0; i < byOffset.length; i++) {
      const e = byOffset[i], end = e.offset + 30 + e.nameLen + e.compressedSize;
      e.end = i + 1 < byOffset.length ? byOffset[i + 1].offset : cdOffset;
      if (end > e.end) lpzFail("bad_entry", "归档里有数据区互相重叠的文件", e.path);
    }
    entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

    // ② 取一个条目的字节
    const entryOf = (path) => byPath.get(path) ?? lpzFail("entry_missing", "归档里没有这个文件", path);
    const dataAt = (e) => {
      if (e.dataAt !== undefined) return e.dataAt;
      const h = read(e.offset, 30);
      if (h.length < 30 || h.readUInt32LE(0) !== 0x04034b50) lpzFail("not_zip", "条目的文件头损坏", e.path);
      const n = h.readUInt16LE(26), x = h.readUInt16LE(28);
      if (n !== e.nameLen || read(e.offset + 30, n).toString("utf8") !== e.path) lpzFail("bad_entry", "条目的文件头与目录里的名字不一致", e.path);
      // 文件头与目录说的必须是同一回事：压缩方式、没有加密位；没用数据描述符（第 3 位）时 CRC 与两个大小也要相同。
      // 这个程序只信目录，但别的解压工具有的信文件头 —— 两处不一样的归档，核对通过的内容与别人解出来的不是同一份。
      const lf = h.readUInt16LE(6);
      if ((lf & 0x1) || h.readUInt16LE(8) !== e.method || (!(lf & 0x8) && (h.readUInt32LE(14) !== e.crc || h.readUInt32LE(18) !== e.compressedSize || h.readUInt32LE(22) !== e.size))) lpzFail("bad_entry", "条目的文件头与目录里登记的不一致（压缩方式、加密位、CRC 或大小）", e.path);
      // 数据的真实起点 = 文件头 + 名字 + 扩展区：谎报的扩展区长度能把这个条目的「数据」挪到下一个条目（或中央目录）身上
      if (e.offset + 30 + n + x + e.compressedSize > e.end) lpzFail("bad_entry", "归档里有数据区互相重叠的文件", e.path);
      return (e.dataAt = e.offset + 30 + n + x);
    };
    function* rawChunks(e, skip = 0, length = e.compressedSize - skip) {
      let pos = dataAt(e) + skip, left = length;
      while (left > 0) {
        const n = Math.min(LPZ_CHUNK, left), b = read(pos, n);
        if (b.length !== n) lpzFail("not_zip", "归档不完整：条目的数据读不全", e.path);
        pos += n; left -= n;
        yield b;
      }
    }
    async function* inflated(e) {
      const inflate = createInflateRaw(), src = Readable.from(rawChunks(e), { objectMode: false });
      src.on("error", (err) => inflate.destroy(err));
      src.pipe(inflate);
      try { for await (const c of inflate) yield c; }
      catch (err) { throw err instanceof LpzReadError ? err : new LpzReadError("not_zip", `条目解压失败（${err?.code || err?.message || err}）`, e.path); }
      finally { src.destroy(); inflate.destroy(); }
    }
    /** 一个条目解压后的字节（异步迭代）。`range` = {start, end}（含两端）只出这一段。读出的字节数与声明的不一样 ⇒ size_mismatch。 */
    async function* bytesOf(e, range = null) {
      if (range && e.method === 0) { yield* rawChunks(e, range.start, range.end - range.start + 1); return; }
      let out = 0;
      for await (const chunk of (e.method === 8 ? inflated(e) : rawChunks(e))) {
        const from = out;
        out += chunk.length;
        if (out > e.size) lpzFail("size_mismatch", "解压出来的内容比声明的大", e.path);
        if (!range) { yield chunk; continue; }
        const a = Math.max(range.start, from), b = Math.min(range.end + 1, out);
        if (a < b) yield chunk.subarray(a - from, b - from);
        if (out > range.end) return; // 这一段出完就停，后面的不再解
      }
      if (out !== e.size) lpzFail("size_mismatch", "解压出来的内容比声明的小", e.path);
    }
    const stream = (path, range = null) => Readable.from(bytesOf(entryOf(path), range), { objectMode: false });
    const listed = new Map(), verified = new Set();
    const sha256 = (b) => createHash("sha256").update(b).digest("hex");
    /** 这个文件的内容对过清单里的 sha256 了吗？没对过就整份读一遍（流式，不进内存）；对不上 ⇒ 抛 sha256_mismatch。 */
    const ensure = async (path) => {
      if (verified.has(path)) return;
      const want = listed.get(path) ?? lpzFail("entry_unlisted", "归档里有清单没列的文件", path);
      const h = createHash("sha256");
      for await (const chunk of bytesOf(entryOf(path))) h.update(chunk);
      if (h.digest("hex") !== want.sha256) lpzFail("sha256_mismatch", "文件内容与清单里的 sha256 不符", path);
      verified.add(path);
    };
    /** 整份读进内存（同步）：有上限；清单里列了的文件读完就对 sha256。 */
    const bytesSync = (path, maxBytes = LIM.maxJsonBytes) => {
      const e = entryOf(path);
      if (e.size > maxBytes || e.compressedSize > maxBytes + LPZ_CHUNK) lpzFail("too_large", `这个文件超过了一次读进内存的上限（${maxBytes} 字节）`, path);
      const raw = read(dataAt(e), e.compressedSize);
      if (raw.length !== e.compressedSize) lpzFail("not_zip", "归档不完整：条目的数据读不全", path);
      let out = raw;
      if (e.method === 8) {
        try { out = inflateRawSync(raw, { maxOutputLength: Math.max(1, e.size) }); }
        catch (err) { lpzFail(err?.code === "ERR_BUFFER_TOO_LARGE" ? "size_mismatch" : "not_zip", err?.code === "ERR_BUFFER_TOO_LARGE" ? "解压出来的内容比声明的大" : `条目解压失败（${err?.code || err?.message || err}）`, path); }
      }
      if (out.length !== e.size) lpzFail("size_mismatch", out.length > e.size ? "解压出来的内容比声明的大" : "解压出来的内容比声明的小", path);
      const want = listed.get(path);
      if (want && !verified.has(path)) { if (sha256(out) !== want.sha256) lpzFail("sha256_mismatch", "文件内容与清单里的 sha256 不符", path); verified.add(path); }
      return out;
    };
    // 解析一份 JSON（文件或 NDJSON 的一行），解析完先过嵌套深度（不递归；与服务端 read.ts 同一个判法、同一个代号）：
    // 之后递归地走这个值的地方（按形状核对、换算、JSON.stringify）不会被一份「几万层方括号」的归档撑爆调用栈。
    const parse = (text, path) => {
      let v;
      try { v = JSON.parse(text); } catch (e) { return e instanceof RangeError ? lpzFail("too_deep", `JSON 嵌套超过 ${LIM.maxJsonDepth} 层`, path) : lpzFail("invalid_json", "不是合法的 JSON", path); }
      if (LOCAL_PURE.jsonDeeperThan(v, LIM.maxJsonDepth)) lpzFail("too_deep", `JSON 嵌套超过 ${LIM.maxJsonDepth} 层`, path);
      return v;
    };

    // ③ manifest.json：先核文件尾那一行钉住的 sha256，再看格式版本，最后看形状
    if (!byPath.has(LPZ_PATHS.manifest)) lpzFail("manifest_missing", "归档里没有 manifest.json");
    const manifestBytes = bytesSync(LPZ_PATHS.manifest);
    const manifestSha256 = sha256(manifestBytes);
    const pinned = manifestShaOfComment(comment);
    if (!pinned && !allowMissingComment) lpzFail("comment_missing", "归档结尾没有 manifest 的校验行：下载不完整，或被别的工具重新打过包");
    if (pinned && pinned !== manifestSha256) lpzFail("manifest_mismatch", "manifest.json 与归档结尾的校验行不符");
    const manifest = parse(manifestBytes.toString("utf8"), LPZ_PATHS.manifest);
    const fmt = lpzIsObj(manifest) ? manifest.format : null;
    if (typeof fmt !== "string" || !fmt.startsWith("livepage-archive/")) lpzFail("unsupported_format", "这不是活页归档（manifest.json 没有 livepage-archive 的格式标识）");
    if (fmt !== LPZ_FORMAT) lpzFail("unsupported_format", `这份归档是 ${String(fmt).slice(0, 64)}，这个程序只认 ${LPZ_FORMAT}`);
    const issue = lpzManifestIssue(manifest);
    if (issue) lpzFail("manifest_invalid", `manifest.json 的内容不符合 ${LPZ_FORMAT}：${issue}`, LPZ_PATHS.manifest);

    // ④ 清单与条目一一对上（多一个、少一个、大小不同都不收）
    for (const f of manifest.files) {
      if (!safeEntryPath(f.path) || f.path === LPZ_PATHS.manifest) lpzFail("manifest_invalid", "清单里有不合法的路径", f.path);
      if (listed.has(f.path)) lpzFail("manifest_invalid", "清单里有重复的路径", f.path);
      listed.set(f.path, f);
      const e = byPath.get(f.path);
      if (!e) lpzFail("entry_missing", "清单里有、归档里没有", f.path);
      if (e.size !== f.size) lpzFail("size_mismatch", "文件大小与清单不符", f.path);
    }
    for (const e of entries) if (e.path !== LPZ_PATHS.manifest && !listed.has(e.path)) lpzFail("entry_unlisted", "归档里有清单没列的文件", e.path);
    // 原样存储的条目：压缩前后的大小必须相同（放在清单那几道之后判 —— 清单没列的文件报的是「没列」，与服务端同一个代号）
    for (const e of entries) if (e.method === 0 && e.compressedSize !== e.size) lpzFail("size_mismatch", "原样存储的文件，声明的大小与实际的不一致（解压出来的内容比声明的大或小）", e.path);

    /** 逐个文件核对大小与 sha256（manifest.files 的每一条，流式）。任何一条不符 ⇒ 抛。 */
    const verify = async ({ onFile } = {}) => {
      let total = 0;
      for (const f of manifest.files) {
        const h = createHash("sha256");
        for await (const chunk of bytesOf(entryOf(f.path))) { h.update(chunk); total += chunk.length; }
        if (h.digest("hex") !== f.sha256) lpzFail("sha256_mismatch", "文件内容与清单里的 sha256 不符", f.path);
        verified.add(f.path);
        onFile?.(f);
      }
      return { files: manifest.files.length, bytes: total };
    };
    async function* ndjson(path) {
      // 与服务端 read.ts 的 ndjson 同一个读法：按字节找换行，没遇到换行的那一段攒到 maxLineBytes 就停（一行几十 MiB 的文件不整段进内存）
      const e = entryOf(path), want = verified.has(path) ? null : listed.get(path), h = want ? createHash("sha256") : null, max = LIM.maxLineBytes;
      let pending = [], pendingBytes = 0;
      const tooLong = () => lpzFail("too_large", `NDJSON 的一行超过 ${max} 字节`, path);
      const take = (tail) => {
        const line = pending.length ? Buffer.concat(tail ? [...pending, tail] : pending).toString("utf8") : (tail ?? Buffer.alloc(0)).toString("utf8");
        pending = []; pendingBytes = 0;
        return line;
      };
      for await (const chunk of bytesOf(e)) {
        h?.update(chunk);
        let from = 0;
        for (let nl = chunk.indexOf(0x0a, from); nl >= 0; nl = chunk.indexOf(0x0a, from)) {
          if (pendingBytes + (nl - from) > max) tooLong();
          const line = take(chunk.subarray(from, nl));
          from = nl + 1;
          if (line.trim()) yield parse(line, path);
        }
        if (from < chunk.length) {
          pendingBytes += chunk.length - from;
          if (pendingBytes > max) tooLong();
          pending.push(chunk.subarray(from));
        }
      }
      const last = take(null);
      if (last.trim()) yield parse(last, path);
      // 读到头才知道对不对：对不上就抛（lines() 整份读完才交出去，所以没核对过的行到不了调用方手里）
      if (h) { if (h.digest("hex") !== want.sha256) lpzFail("sha256_mismatch", "文件内容与清单里的 sha256 不符", path); verified.add(path); }
    }
    /**
     * 带表头的 NDJSON 整份读出来：{header, lines}。第一行的 kind 不是要的那种 ⇒ invalid_json。
     * 整份进内存，所以两道上限：解压后的字节数（`budget` = 这一页还剩多少可读，读了就扣）与行数（`maxLines`）；超了 ⇒ too_large / too_many_rows，不接着读。
     */
    const lines = async (path, kind, { maxLines = Infinity, budget = null } = {}) => {
      const size = entryOf(path).size, cap = Math.min(LPZ_LOAD_LIMITS.maxNdjsonBytes, budget ? budget.left : Infinity);
      if (size > cap) lpzFail("too_large", `这个数据文件解压后 ${size} 字节，超过了一次读进内存的上限（单个文件 ${LPZ_LOAD_LIMITS.maxNdjsonBytes} 字节，一页合计 ${LPZ_LOAD_LIMITS.maxPageNdjsonBytes} 字节）`, path);
      if (budget) budget.left -= size;
      let header = null;
      const out = [];
      for await (const v of ndjson(path)) {
        if (header === null) { header = v; continue; }
        if (out.length >= maxLines) lpzFail("too_many_rows", `这个数据文件的行数超过上限 ${maxLines}`, path);
        out.push(v);
      }
      if (!lpzIsObj(header) || header.kind !== kind) lpzFail("invalid_json", `NDJSON 的第一行不是 ${kind} 的表头`, path);
      return { header, lines: out };
    };
    /** 带 `format` 的 JSON 说明文件（page.json / version.json / workspace.json / folder.json）。 */
    const doc = (path) => {
      const v = parse(bytesSync(path).toString("utf8"), path);
      if (!lpzIsObj(v) || v.format !== LPZ_FORMAT) lpzFail("invalid_json", `${path} 的内容不符合 ${LPZ_FORMAT}`, path);
      return v;
    };
    return { file, size, manifest, manifestSha256, entries, has: (path) => byPath.has(path), entry: (path) => byPath.get(path) ?? null, stream, bytesSync, json: (path) => parse(bytesSync(path).toString("utf8"), path), doc, ndjson, lines, verify, ensure, close };
  } catch (e) { close(); throw e; }
};

// ── 归档 → 本地运行时的目录（docs/local-runtime.md 的那套约定）：`unpack` 把它写到磁盘上，`view` 原样放在内存里只读地出 ──
// 两条路用的是同一份换算，所以「unpack 之后 serve 看到的」与「view 看到的」是同一份数据（lpz-view.test.ts 逐表比）。
const LPZ_ROLES = ["owner", "editor", "viewer"];
const lpzKey = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : null);
/**
 * 归档里的一位作者 → 本地那一行上的身份。成员 / Agent 按用户 id；读者只有归档内的假名（`r000001`）与当时授权给作者的昵称 ——
 * 归档里没有的（头像、微信身份、设备）一律不补。认不出的作者种类按匿名读者处理（规格 §9：不认识的取值取最保守的那一种）。
 */
export const lpzLocalAuthor = (a, memberRole = null) => {
  const kind = lpzIsObj(a) ? a.kind : null, name = lpzIsObj(a) && typeof a.name === "string" && a.name ? a.name : null;
  // 成员一侧的作者：member / agent，以及以后新增的、带着 user_id 的种类（如 publisher）—— 读者以外、认得出是哪位成员的都算
  if (kind === "member" || kind === "agent" || (kind !== "reader" && lpzIsObj(a) && lpzKey(a.user_id))) return { by_user_id: `u_${lpzKey(a.user_id) ?? ""}`, visitor_id: null, reader_identity_id: null, by: { name, avatar: null, ...(LPZ_ROLES.includes(memberRole) ? { role: memberRole } : {}) } };
  const id = kind === "reader" ? lpzKey(a.id) : null;
  return { by_user_id: null, visitor_id: id ? `v_${id}` : null, reader_identity_id: id && a.identified === true ? `r_${id}` : null, by: { name, avatar: null } };
};
/** 归档里的一行写回 → `.space/data/<表>.rows.json` 的一行。状态只认 approved，其余（held 与以后新增的）都按 held：只有作者一侧看得到。原样的归档字段留在 `lpz` 里。 */
export const lpzLocalRow = (r) => ({
  id: r.id, created_at: typeof r.created_at === "string" ? r.created_at : "", status: r.status === "approved" ? "approved" : "held", row: r.row,
  ...lpzLocalAuthor(r.author, typeof r.member_role === "string" ? r.member_role : null),
  lpz: Object.fromEntries(["status", "version_id", "data_revision", "author", "member_role", "decided_at", "decided_by", "preview_write", "followed_up_at", "followed_up_by"].filter((k) => r[k] !== undefined).map((k) => [k, r[k]])),
});
/** 表的设置 → `_data/<表>.meta.json`。不认识的取值换成最保守的那一种，并记进 notes。 */
const lpzTableMeta = (t, notes) => {
  const d = t.def, P = LOCAL_PURE;
  const pick = (key, known, safe) => { if (known.includes(d[key])) return d[key]; notes.push(`表「${d.name}」的 ${key}=${JSON.stringify(d[key])?.slice(0, 40)} 这个程序不认识，按 ${safe} 处理`); return safe; };
  const form = lpzIsObj(d.form_schema) && Array.isArray(d.form_schema.fields) ? d.form_schema : null;
  const columns = [...t.columns, ...(form ? form.fields.filter((f) => lpzIsObj(f) && typeof f.key === "string" && !t.columns.includes(f.key)).map((f) => f.key) : [])];
  let expose = d.expose ?? null;
  if (P.parseExpose(expose, columns) instanceof Error) { notes.push(`表「${d.name}」的 expose 这个程序不认识，按 aggregate（读者只给汇总）处理`); expose = "aggregate"; }
  return {
    columns: t.columns, revision: lpzIsCount(d.revision) ? d.revision : 1, append_open: d.append_open === true, members_only: d.members_only === true,
    append_role: pick("append_role", ["member", "editor", "owner"], "owner"), append_review: pick("append_review", ["auto", "author"], "author"),
    reader_rows: pick("reader_rows", ["all", "own", "assigned"], "own"), expose, group_cols: Array.isArray(d.group_cols) ? d.group_cols : null,
    identity: pick("identity", ["off", "wechat", "wechat_optional"], "off"), identity_visibility: pick("identity_visibility", ["all", "author"], "author"),
    per_reader: pick("per_reader", ["off", "one", "latest", "vote"], "off"), vote_key: typeof d.vote_key === "string" ? d.vote_key : null,
    form, amount: lpzIsObj(d.amount) ? d.amount : null,
    // 下面几项本地运行时不模拟，原样留着（重新导入 / 对照用）；`view` 看到 assign_col / access_rules 会把这张表收紧到「只看自己的行」
    assign_col: d.assign_col ?? null, access_rules: d.access_rules ?? null, member_import: d.member_import ?? null, table_class: d.table_class ?? null, column_meta: d.column_meta ?? null,
  };
};
/** 归档里的一页整份读出来：page.json、各版的 version.json、每张表（底表 + 写回的行）、留言、读者上传的图的登记。 */
export const lpzLoadPage = async (ar, pageId) => {
  const P = LOCAL_PURE.LPZ_PATHS, L = LPZ_LOAD_LIMITS, budget = { left: L.maxPageNdjsonBytes };
  const page = ar.doc(P.page(pageId));
  const versions = [];
  for (const v of lpzArr(page.versions)) {
    if (!lpzIsObj(v) || !lpzIsStr(v.id, 64)) continue;
    const path = P.version(pageId, v.id);
    const doc = ar.has(path) ? ar.doc(path) : { id: v.id, status: v.status, files_included: false, files_skip_reason: "missing", files: [], manifest: null, tags: [] };
    versions.push({ ...doc, id: v.id, seq: Number.isSafeInteger(doc.seq) ? doc.seq : Number.isSafeInteger(v.seq) ? v.seq : 0 });
  }
  versions.sort((a, b) => a.seq - b.seq);
  // 登记了、但没法当表用的：名字不合线上的规则（本地运行时按同一条规则认表，也没法拿它拼文件名）、或数据文件不在归档里。不悄悄丢：记下来，view 与 unpack 都说。
  const tables = [], tablesSkipped = [];
  for (const def of lpzArr(page.tables)) {
    const shown = lpzIsObj(def) && typeof def.name === "string" ? def.name.slice(0, 80) : "（没有名字）";
    if (!lpzIsObj(def) || typeof def.name !== "string" || !SERVE_TABLE_NAME.test(def.name)) { tablesSkipped.push({ name: shown, reason: "bad_name" }); continue; }
    if (!ar.has(P.table(pageId, def.name))) { tablesSkipped.push({ name: shown, reason: "no_data" }); continue; }
    const base = await ar.lines(P.table(pageId, def.name), "table", { maxLines: L.maxTableRows, budget });
    const extra = ar.has(P.tableRows(pageId, def.name)) ? (await ar.lines(P.tableRows(pageId, def.name), "table_rows", { maxLines: L.maxReaderRows, budget })).lines : [];
    const columns = (Array.isArray(base.header.columns) ? base.header.columns : lpzArr(def.columns)).filter((c) => typeof c === "string");
    tables.push({ def, columns, rows: base.lines.filter(lpzIsObj), extra: extra.filter((r) => lpzIsObj(r) && lpzIsStr(r.id, 64) && lpzIsObj(r.row)) });
  }
  const feedback = ar.has(P.feedback(pageId)) ? (await ar.lines(P.feedback(pageId), "feedback", { maxLines: L.maxListLines, budget })).lines.filter(lpzIsObj) : [];
  const readerFiles = ar.has(P.readerFiles(pageId)) ? (await ar.lines(P.readerFiles(pageId), "reader_files", { maxLines: L.maxListLines, budget })).lines.filter(lpzIsObj) : [];
  // 清单里登记的、这一页没带进归档的东西（整版 / 整张表 / 几行写回 / 一项页面设置 …）：view 的侧栏与 unpack 的说明都从这里出
  const skipped = lpzArr(ar.manifest.skipped).filter((x) => lpzIsObj(x) && x.page_id === pageId);
  return { id: pageId, page, versions, tables, tablesSkipped, skipped, feedback, readerFiles };
};
/**
 * 打开一页时缺省看哪一版：当前生效版（带了文件的话）；它的文件不在归档里 ⇒ 带了文件的最新一个**发布过的**版本（status = published）。
 * 没发布过的草稿（preview_ready 等）不自动拿出来 —— 读者没见过它；要看就点名（view 的侧栏 / unpack --version）。都没有 ⇒ null。
 */
export const lpzDefaultVersion = (model) => {
  const cur = model.versions.find((v) => v.id === model.page.current_version_id) ?? null;
  if (cur && cur.files_included === true) return cur;
  const published = model.versions.filter((v) => v.files_included === true && v.status === "published");
  return published[published.length - 1] ?? null;
};
/** 拿出来的这一版不是这一页当前生效的那一版时，说清楚的那句话（是当前版 ⇒ null）。`shown` = null ⇒ 一版都没拿出来。 */
export const lpzVersionNotice = (model, shown) => {
  const cur = model.versions.find((v) => v.id === model.page.current_version_id) ?? null;
  if (shown && cur && shown.id === cur.id) return null;
  // 当前生效的那一版整版没进归档（版本契约嵌套太深、导出过程中被删 …：连登记都没有，只在清单的 skipped 里有一条）：不说成「没有生效版」
  const curId = typeof model.page.current_version_id === "string" && model.page.current_version_id ? model.page.current_version_id : null;
  const gone = !cur && curId ? lpzArr(model.skipped).find((x) => x.kind === "version" && x.version_id === curId) ?? {} : null;
  const curText = cur ? `这一页当前生效的是第 ${cur.seq} 版${cur.files_included === true ? "" : `，它的文件不在归档里（${typeof cur.files_skip_reason === "string" && cur.files_skip_reason ? cur.files_skip_reason.slice(0, 64) : "原因没有登记"}）`}`
    : gone ? `这一页当前生效的那一版整版不在归档里（${typeof gone.reason === "string" && gone.reason ? gone.reason.slice(0, 64) : "原因没有登记"}）` : "这一页没有生效版";
  if (!shown) {
    const drafts = model.versions.filter((v) => v.files_included === true).length;
    return `${curText}${drafts ? `；归档里带了文件的 ${drafts} 版都不是发布过的版本，没有自动拿出来 —— 要看就点名哪一版` : "；归档里没有带文件的版本"}`;
  }
  const status = typeof shown.status === "string" ? shown.status.slice(0, 32) : "?";
  return `${curText}；这里是第 ${shown.seq} 版（${status === "published" ? "发布过的旧版本" : `状态 ${status}：没有发布过，读者没见过这一版`}），不是当前生效的那一版`;
};
/** 版本文件登记的类型只当提示用：形状不对就按后缀认（归档可能是别人给的，不让它指定任意的响应头）。 */
const lpzMimeOf = (f) => (typeof f.mime === "string" && /^[a-z0-9][\w.+-]{0,63}\/[\w.+-]{1,96}(;\s*charset=[\w-]{1,32})?$/i.test(f.mime) ? f.mime : lpzWord(SERVE_MIME, extname(String(f.path)).slice(1).toLowerCase()) ?? "application/octet-stream");
/**
 * 一页（某一版）换算成本地运行时的目录：
 *   texts    相对路径 → 文本：`_data/<表>.json`（底表的行）、`_data/<表>.meta.json`（设置）、`.space/data/<表>.rows.json`（写回的行）、
 *            `.space/files/<表>/index.json`（读者上传的图的登记）、`.space/state.json`（页面数据的修订号）
 *   blobs    相对路径 → 归档里的条目：`.space/files/<表>/<图 id>.jpg` 与 `<图 id>.thumb.jpg`
 *   files    这一版带进归档的文件：{path, entry, size, mime, id}（path = 上传时的相对路径）
 *   manifest 这一版的页面契约（version.json 的 manifest）· notes 换算时做的保守处理
 */
export const lpzLocalLayout = (ar, model, versionId, { pretty = false } = {}) => {
  const P = LOCAL_PURE.LPZ_PATHS, J = (v) => (pretty ? `${JSON.stringify(v, null, 2)}\n` : JSON.stringify(v));
  const texts = new Map(), blobs = new Map(), notes = [], rowOf = new Map(), nameOfTable = new Map();
  for (const t of model.tables) {
    const n = t.def.name, local = t.extra.map(lpzLocalRow);
    nameOfTable.set(t.def.id, n);
    for (const r of local) rowOf.set(r.id, r);
    texts.set(`_data/${n}.json`, J(t.rows));
    texts.set(`_data/${n}.meta.json`, J(lpzTableMeta(t, notes)));
    if (local.length) texts.set(`${SERVE_STATE_DIR}/data/${n}.rows.json`, J(local));
  }
  const indexes = new Map();
  for (const f of model.readerFiles) {
    const table = nameOfTable.get(f.table_id);
    if (!table || f.included !== true || typeof f.id !== "string" || !/^\w{6,64}$/.test(f.id) || f.id === "__proto__" || !ar.has(P.readerFile(model.id, f.id))) continue;
    const row = rowOf.get(f.row_id);
    if (!indexes.has(table)) indexes.set(table, {});
    indexes.get(table)[f.id] = { field: String(f.field_key ?? ""), ext: "jpg", mime: "image/jpeg", bytes: ar.entry(P.readerFile(model.id, f.id)).size, width: lpzIsCount(f.width) ? f.width : 0, height: lpzIsCount(f.height) ? f.height : 0,
      created_at: typeof f.created_at === "string" ? f.created_at : "", by_user_id: row?.by_user_id ?? null, visitor_id: row?.visitor_id ?? null, row_id: typeof f.row_id === "string" ? f.row_id : null };
    blobs.set(`${SERVE_STATE_DIR}/files/${table}/${f.id}.jpg`, P.readerFile(model.id, f.id));
    if (ar.has(P.readerFile(model.id, f.id, true))) blobs.set(`${SERVE_STATE_DIR}/files/${table}/${f.id}.thumb.jpg`, P.readerFile(model.id, f.id, true));
  }
  for (const [table, index] of indexes) texts.set(`${SERVE_STATE_DIR}/files/${table}/index.json`, J(index));
  texts.set(`${SERVE_STATE_DIR}/state.json`, J({ data_revision: lpzIsCount(model.page.data_revision) ? model.page.data_revision : 0, tables: {}, me: {} }));
  const version = versionId ? model.versions.find((v) => v.id === versionId) ?? null : null;
  const files = [];
  if (version && version.files_included === true) for (const f of lpzArr(version.files)) {
    if (!lpzIsObj(f) || f.included !== true || typeof f.path !== "string" || f.path.length > 512 || !LOCAL_PURE.safeEntryPath(f.path)) continue;
    const entry = ar.entry(P.versionFile(model.id, version.id, f.path));
    if (entry) files.push({ path: f.path, entry: entry.path, size: entry.size, mime: lpzMimeOf(f), id: typeof f.id === "string" ? f.id : null });
  }
  return { texts, blobs, files, version, manifest: version && lpzIsObj(version.manifest) ? version.manifest : null, notes };
};

/**
 * 这一版里登记了、但字节没带进归档的文件：[{path, reason}]。整版都带了（files_included）也可能有几个文件被单独扣下 ——
 * 源站的存储里没有、路径进不了归档、附件的安全扫描还没做完 / 没通过（scan_pending / scan_blocked）。页面里指向它们的地方会打不开，所以两边都要说。
 */
export const lpzWithheld = (version) => (lpzIsObj(version) && version.files_included === true ? lpzArr(version.files) : [])
  .filter((f) => lpzIsObj(f) && f.included !== true && typeof f.path === "string" && f.path && f.path.length <= 512)
  .map((f) => ({ path: f.path, reason: typeof f.skip_reason === "string" && f.skip_reason ? f.skip_reason.slice(0, 64) : null }));
const LPZ_TABLE_SKIP = { bad_name: "名字不符合线上的规则（小写字母开头，只含小写字母、数字、下划线，最长 64 个字符）", no_data: "它的数据文件不在归档里" };
const lpzTableSkipNote = (t) => `表「${lpzShowName(t.name)}」没有带出来：${LPZ_TABLE_SKIP[t.reason] ?? t.reason}`;
const lpzWithheldNote = (version, tail) => {
  const w = lpzWithheld(version);
  return w.length ? `第 ${version.seq} 版有 ${w.length} 个文件不在归档里${tail}：${w.slice(0, 5).map((x) => `${x.path}（${lpzReason(x.reason)}）`).join("、")}${w.length > 5 ? " …" : ""}` : null;
};

// ── unpack：把归档里的一页写成 `serve` 能直接跑的目录 ────────────────────────────────────────────────
// ★ 归档可能是别人给的，解出来的目录会被人拿编辑器、git、命令行助手打开 —— 所以版本文件不是照单全写：
//   · 路径里有以点开头的一段的不写（`.git/config` 能让任何一次 `git status` 执行命令；`.envrc`、`.vscode/tasks.json`、`.claude/settings.json` 同理）。
//     `serve` 本来就不出点开头的路径、`push` 也不带它们，所以不写不影响页面。
//   · 命令行助手会自动读进去当指令的文件不写（CLAUDE.md、AGENTS.md …，任何一层目录里）。要看它的内容：`view` 里照常取得到。
//   · Windows 上写不出或另有含义的名字不写（冒号 = NTFS 的备用数据流、结尾的点 / 空格、CON / NUL 之类的设备名）。
//   · 本地运行时自己的位置（`.space/`、`_data/<表>.json` …）不许被版本文件占：先写自己的，再写版本文件，
//     而且**看磁盘不看名字** —— 落点已经有东西、或者落进了 `.space/` 这个目录本身（按 inode 认）就不写。
//     名字上的折叠（NFKC + 大小写）只用来提前多拦几种、把话说清楚；磁盘把哪些名字当成同一个，各家文件系统不一样（APFS 上 `.ſpace` 就是 `.space`）。
/** 文件系统眼里可能是「同一个名字」的近似：NFKC + 大小写全折叠（ſ→s、K→k、ß→ss、全角→半角）。只用来多拦，不用来放行。 */
export const lpzFold = (s) => s.normalize("NFKC").toUpperCase().toLowerCase().normalize("NFKC");
/** 命令行助手 / 编辑器会自动读进去当指令或配置的文件名（折叠后比；不求全，点开头的那些已经被上一条拦掉）。 */
// 只收「工具在工作目录里（任何一层）看到就自动读」的名字：Claude Code（CLAUDE.md / CLAUDE.local.md）、Codex 与一批跟进的工具（AGENTS.md / AGENTS.override.md / codex.md）、
// Amp 与 Zed（AGENT.md）、Gemini CLI、Qwen Code、Crush、Warp、Amazon Q（AmazonQ.md）、Replit（replit.md）、CodeBuddy、iFlow，以及 opencode 的项目配置。
// 不在这里的：.cursorrules / .windsurfrules / .clinerules / .github/copilot-instructions.md / .claude/skills/…/SKILL.md —— 都在点开头的路径里，上一条已经拦了；
// 不带点目录的 copilot-instructions.md、SKILL.md 没有工具会自动读，照常写出。
const LPZ_AGENT_FILES = new Set(["claude.md", "claude.local.md", "agents.md", "agents.override.md", "agent.md", "codex.md", "gemini.md", "qwen.md", "crush.md", "warp.md", "amazonq.md", "replit.md", "codebuddy.md", "iflow.md", "opencode.json", "opencode.jsonc"]);
/**
 * 名字里有「看不见、有的磁盘比较名字时干脆不看」的字符：零宽字符、方向控制符、变体选择符、标签字符、软连字符 …
 * HFS+ 比较名字时会忽略其中一批（U+200C–200F、U+202A–202E、U+206A–206F、U+FEFF）：`\u200c.git/config` 写下去就是 `.git/config`，
 * `CLAUDE.md\u200c` 就是 `CLAUDE.md` —— 点开头 / 指令文件那两条按字符串判，拦不住。哪些磁盘忽略哪些字符列不全，所以整类不写：
 * Unicode 的 Default_Ignorable_Code_Point，加上格式字符（Cf）与控制字符（Cc）。代价：名字里带零宽连接符 / 变体选择符的文件（个别 emoji 文件名）也不写。
 */
const LPZ_HIDDEN_CHARS = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/u;
/** 给人看的名字：看不见的字符写成 \u{…}（否则打印出来的 `.git` 与真的 `.git` 一模一样）。 */
export const lpzShowName = (name) => String(name).replace(new RegExp(LPZ_HIDDEN_CHARS.source, "gu"), (ch) => `\\u{${ch.codePointAt(0).toString(16)}}`);
/** 不写出来的一段名字：带看不见的字符的；Windows 上写不出或另有含义的（含 `git~1` 这样的 8.3 短名：NTFS 上它可能就是 `.git`）。 */
export const lpzOddName = (seg) => LPZ_HIDDEN_CHARS.test(seg) || /[<>:"|?*]/.test(seg) || /[. ]$/.test(seg) || /~\d/.test(seg) || /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(seg);
const LPZ_UNPACK_SKIP = {
  dot_path: "路径里有以点开头的一段（.git、.envrc、.vscode、.claude 之类：放进目录里，git、编辑器、命令行助手会自动读它、照它执行）",
  agent_file: "是命令行助手会自动读进去当指令的文件（CLAUDE.md、AGENTS.md 之类）；要看内容用 view",
  odd_name: "名字里有看不见的字符（零宽、方向控制、变体选择符：有的磁盘比较名字时不看它们，写下去可能就是 .git 或 CLAUDE.md），或在 Windows 上写不出、另有含义（冒号、结尾的点或空格、CON / NUL 之类的设备名、git~1 这样的短名）",
  table_shadow: "同名的数据表以表里的数据为准（线上这个地址出的也是表）",
  reserved: "落在本地运行时自己的位置上（.space/、_data 的另一种写法、与数据文件或 manifest.json 同名）",
  collision: "与另一个文件在磁盘上是同一个位置（只差大小写 / 写法，或一个是文件、一个是同名的目录）",
};
/**
 * 只往 root 里面写：相对路径要安全、落点（解析过符号链接）必须还在 root 里、新文件一律排它地建（那里已经有东西就不写）。
 *   place(rel) → { target } | { clash }   clash = 那里已经有这一趟写出来的东西，或落进了围起来的目录 —— 调用方决定跳过还是停
 *   done(target)                          记下刚写出来的文件（dev:inode）：同一趟里第二个名字落到同一个文件上认得出来，与名字怎么写无关
 *   fence(rel)                            把一个已经建好的目录围起来（按 inode）：之后任何落在它里面的 place() 都是 clash
 * 不带 --force 时目标目录开始是空的，所以「已经有东西」只可能是这一趟自己写的；带 --force 时原有的同名普通文件先删再建
 *（不顺着硬链接 / 符号链接写到别处），原有的符号链接、目录不动并拒写。
 */
const lpzSafeWriter = (rootDir, { force = false } = {}) => {
  mkdirSync(rootDir, { recursive: true });
  const root = realpathSync(rootDir), written = new Set(), fenced = new Set();
  const key = (st) => `${st.dev}:${st.ino}`;
  const refuse = (rel, why) => { throw Object.assign(new Error(`不写 ${rel}：${why}`), { code: "unsafe_path", path: rel }); };
  const place = (rel) => {
    if (!LOCAL_PURE.safeEntryPath(rel)) refuse(rel, "不是安全的相对路径");
    const target = join(root, ...rel.split("/")), back = relative(root, target);
    if (!back || back.startsWith("..") || isAbsolute(back) || back.split(sep).join("/") !== rel) refuse(rel, "落点不在目标目录里");
    const parent = dirname(target), inside = (real) => real === root || real.startsWith(root + sep);
    // 先看已经存在的那一段上级目录（建目录之前）：经符号链接出了 root ⇒ 拒；落在围起来的目录里 ⇒ 不写，连目录也不建
    let have = parent;
    while (!existsSync(have) && dirname(have) !== have) have = dirname(have);
    const realHave = realpathSync(have);
    if (!inside(realHave)) refuse(rel, "落点经过一个指向目录外面的符号链接");
    for (let d = realHave; ; d = dirname(d)) { if (fenced.has(key(statSync(d)))) return { clash: "落进了本地运行时自己的目录" }; if (d === root || dirname(d) === d) break; }
    try { mkdirSync(parent, { recursive: true }); }
    catch (e) { if (e?.code === "EEXIST" || e?.code === "ENOTDIR") return { clash: "路径中间的一段已经是一个文件" }; throw e; }
    if (!inside(realpathSync(parent))) refuse(rel, "落点经过一个指向目录外面的符号链接");
    let st = null;
    try { st = lstatSync(target); } catch { /* 还没有这个文件 */ }
    if (st) {
      if (written.has(key(st))) return { clash: "这一趟已经往同一个位置写过（磁盘把两个名字当成同一个）" };
      if (!force) return { clash: st.isDirectory() ? "那里已经有一个同名的目录" : "那里已经有东西" };
      if (!st.isFile()) refuse(rel, st.isSymbolicLink() ? "那里已经有一个符号链接" : "那里已经有一个同名的目录");
      unlinkSync(target);
    }
    return { target };
  };
  return { root, place, done: (target) => { written.add(key(lstatSync(target))); }, fence: (rel) => { fenced.add(key(statSync(join(root, ...rel.split("/"))))); } };
};
/**
 * 把一页（某一版 + 全部数据）写进 dir。回 { version, files, tables, readerRows, images, manifestPath, notes, skipped, versionNotice }。
 * 目录里的东西就是 docs/local-runtime.md 的约定：版本文件在包根，底表 `_data/<表>.json` + `.meta.json`，写回的行与读者上传的图在 `.space/`。
 * `skipped` = 没写出的版本文件，按原因计数（键见 LPZ_UNPACK_SKIP）；每个写出去的文件都对过清单里的 sha256（没整份 verify 过也一样）。
 */
export const lpzUnpackPage = async (ar, model, dir, { versionId = null, force = false } = {}) => {
  const version = versionId ? model.versions.find((v) => v.id === versionId) ?? null : lpzDefaultVersion(model);
  const layout = lpzLocalLayout(ar, model, version?.id ?? null, { pretty: true });
  const w = lpzSafeWriter(dir, { force }), notes = [...layout.notes];
  const mustPlace = (rel) => { const r = w.place(rel); if (r.clash) throw Object.assign(new Error(`不写 ${rel}：${r.clash}`), { code: "unsafe_path", path: rel }); return r.target; };
  const putText = (rel, text) => { const target = mustPlace(rel); writeFileSync(target, text, { flag: "wx" }); w.done(target); };
  const putEntry = async (target, entry) => { await ar.ensure(entry); await pipeline(ar.stream(entry), createWriteStream(target, { flags: "wx" })); w.done(target); };
  // ① 先写本地运行时自己的东西：表、设置、写回的行、读者上传的图、状态、页面契约
  const manifestRel = layout.manifest ? (layout.files.some((f) => f.path === PACKAGE_MANIFEST) ? `${SERVE_STATE_DIR}/${PACKAGE_MANIFEST}` : PACKAGE_MANIFEST) : null;
  for (const [rel, text] of layout.texts) putText(rel, text);
  for (const [rel, entry] of layout.blobs) await putEntry(mustPlace(rel), entry);
  putText(`${SERVE_STATE_DIR}/.gitignore`, "*\n");
  if (manifestRel) putText(manifestRel, `${JSON.stringify(layout.manifest, null, 2)}\n`);
  w.fence(SERVE_STATE_DIR);
  // ② 再写版本文件：该跳的跳过并记下
  const own = new Set([...layout.texts.keys(), ...layout.blobs.keys(), `${SERVE_STATE_DIR}/.gitignore`, ...(manifestRel ? [manifestRel] : []), PACKAGE_MANIFEST].map(lpzFold));
  const skipped = Object.fromEntries(Object.keys(LPZ_UNPACK_SKIP).map((k) => [k, 0])), examples = new Map(), taken = new Map(), dirsTaken = new Map();
  const skip = (why, path) => { skipped[why]++; if (!examples.has(why)) examples.set(why, []); if (examples.get(why).length < 5) examples.get(why).push(lpzShowName(path)); };
  let files = 0;
  for (const f of layout.files) {
    const segs = f.path.split("/"), fsegs = segs.map(lpzFold), folded = fsegs.join("/");
    // 先拦带看不见的字符的 / Windows 特殊的名字：后面两条（点开头、指令文件）是按字符串判的，名字里藏一个磁盘不看的字符就绕过去了
    if (segs.some(lpzOddName) || fsegs.some(lpzOddName)) { skip("odd_name", f.path); continue; }
    if (segs.some((x) => x.startsWith(".")) || fsegs.some((x) => x.startsWith("."))) { skip("dot_path", f.path); continue; }
    if (LPZ_AGENT_FILES.has(fsegs[fsegs.length - 1])) { skip("agent_file", f.path); continue; }
    if (layout.texts.has(f.path)) { skip("table_shadow", f.path); continue; }
    if ((fsegs[0] === "_data" && segs[0] !== "_data") || (own.has(folded) && f.path !== PACKAGE_MANIFEST)) { skip("reserved", f.path); continue; }
    // 两个版本文件折叠后同名，或者一个是另一个的上级目录：磁盘上放不下两个，留先来的
    const upper = fsegs.slice(0, -1).map((_, i) => fsegs.slice(0, i + 1).join("/"));
    if (taken.has(folded) || dirsTaken.has(folded) || upper.some((d) => taken.has(d))) { skip("collision", f.path); continue; }
    const r = w.place(f.path);
    if (r.clash) { skip(r.clash.includes("自己的目录") ? "reserved" : "collision", f.path); continue; }
    await putEntry(r.target, f.entry);
    taken.set(folded, f.path);
    for (const d of upper) dirsTaken.set(d, f.path);
    files++;
  }
  for (const [why, n] of Object.entries(skipped)) if (n) notes.push(`${n} 个版本文件没写出：${LPZ_UNPACK_SKIP[why]} —— ${examples.get(why).join("、")}${n > examples.get(why).length ? " …" : ""}`);
  const manifestPath = manifestRel ? join(resolve(dir), ...manifestRel.split("/")) : null; // 报给人看的路径按他给的目录写，不换成 realpath
  const versionNotice = lpzVersionNotice(model, version);
  if (versionNotice) notes.unshift(versionNotice);
  if (version && version.files_included !== true) notes.push(`第 ${version.seq} 版的文件不在归档里（${version.files_skip_reason ?? "原因没有登记"}）：只写了数据`);
  if (!version) notes.push("没有写版本文件：只写了数据");
  const tablesSkipped = model.tablesSkipped ?? [], archiveSkipped = lpzArr(model.skipped);
  for (const n of lpzPageSkipNotes(archiveSkipped)) notes.push(n);
  for (const t of tablesSkipped.slice(0, 20)) notes.push(lpzTableSkipNote(t));
  if (tablesSkipped.length > 20) notes.push(`另有 ${tablesSkipped.length - 20} 张表同样没有写出`);
  const withheld = lpzWithheld(version), withheldNote = lpzWithheldNote(version, "，没法写出（页面里指向它们的地方会打不开）");
  if (withheldNote) notes.push(withheldNote);
  return { version, withheld, tablesSkipped, archiveSkipped, files, tables: model.tables.length, readerRows: model.tables.reduce((n, t) => n + t.extra.length, 0), images: [...layout.blobs.keys()].filter((k) => !k.endsWith(".thumb.jpg")).length, manifestPath, notes, skipped, versionNotice };
};

// ── verify：核对之后给人看的那几行 ─────────────────────────────────────────────────────────────
const LPZ_SCOPE_WORD = { page: "一页", folder: "一个文件夹", workspace: "整个工作区" };
const LPZ_SKIP_WORD = { version_files: "版本文件", version_file: "版本文件", version: "版本", table: "数据表", reader_rows: "读者写回的行", reader_file: "读者上传的图", page: "页面", page_data: "这一页的数据",
  page_field: "页面设置", workspace_field: "工作区资料", feedback: "留言", feedback_thread: "留言" };
/**
 * 清单里登记的、这一页没带进归档的东西里，**解出来的目录因此少了什么**（unpack 的说明）：整张表、几行写回、读者上传的图、被写成空的页面设置、整页的数据。
 * 版本文件那几类不在这里（选中的那一版另有说明），留言不进目录。
 */
const lpzPageSkipNotes = (skipped) => {
  const out = [], n = (x) => (lpzIsCount(x.count) ? x.count : 1);
  for (const x of skipped.filter((x) => x.kind === "table")) out.push(`表「${lpzShowName(String(x.table ?? "?"))}」整张不在归档里：${lpzReason(x.reason)}`);
  for (const x of skipped.filter((x) => x.kind === "reader_rows")) out.push(`表「${lpzShowName(String(x.table ?? "?"))}」有 ${n(x)} 行读者写回不在归档里：${lpzReason(x.reason)}`);
  const files = skipped.filter((x) => x.kind === "reader_file");
  if (files.length) out.push(`${files.length} 张读者上传的图不在归档里：${[...new Set(files.map((x) => lpzReason(x.reason)))].slice(0, 3).join("、")}`);
  for (const x of skipped.filter((x) => x.kind === "page_field")) out.push(`页面设置 ${lpzShowName(String(x.path ?? "?"))} 在归档里是空的（线上有值）：${lpzReason(x.reason)}`);
  for (const x of skipped.filter((x) => x.kind === "page_data")) out.push(`这一页的数据不在归档里：${lpzReason(x.reason)}`);
  for (const x of skipped.filter((x) => x.kind === "version")) out.push(`有一版整版不在归档里：${lpzReason(x.reason)}`);
  return out.slice(0, 40);
};
const lpzSize = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(n ? 1 : 0, Math.ceil(n / 1024))} KB`);
/** manifest.skipped 按（哪一类 · 原因）归并：[{kind, reason, count, pages}]。 */
export const lpzSkippedSummary = (skipped) => {
  const by = new Map();
  for (const x of lpzArr(skipped)) {
    const k = `${x.kind}\0${x.reason}`;
    if (!by.has(k)) by.set(k, { kind: x.kind, reason: x.reason, count: 0, pages: new Set() });
    const g = by.get(k);
    g.count += lpzIsCount(x.count) ? x.count : 1;
    if (typeof x.page_id === "string") g.pages.add(x.page_id);
  }
  return [...by.values()].map((g) => ({ kind: g.kind, reason: g.reason, count: g.count, pages: [...g.pages] }));
};
/** 核对完的摘要（结构化）：范围、数量、每一页、归档自己说没带进来的东西。 */
export const lpzSummary = (ar, checked = null) => {
  const m = ar.manifest, P = LOCAL_PURE.LPZ_PATHS;
  const pages = m.pages.map((p) => {
    let page = null;
    try { page = ar.has(P.page(p.id)) ? ar.doc(P.page(p.id)) : null; } catch { page = null; }
    const versions = lpzArr(page?.versions).filter(lpzIsObj);
    const cur = versions.find((v) => v.id === page?.current_version_id) ?? null;
    return { id: p.id, title: (page?.title ?? p.title) || "", visibility: page?.visibility ?? null, self_only: page?.self_only === true || p.self_only === true, paths: lpzArr(page?.paths).filter((x) => typeof x === "string"), current_version_id: page?.current_version_id ?? null,
      current_seq: cur?.seq ?? null, versions: versions.length, versions_with_files: versions.filter((v) => v.files_included === true).length, tables: lpzArr(page?.tables).length,
      feedback_threads: lpzIsCount(page?.feedback?.threads) ? page.feedback.threads : 0, reader_files: lpzIsCount(page?.reader_files?.count) ? page.reader_files.count : 0 };
  });
  return { ok: true, file: ar.file, bytes: ar.size, format: m.format, created_at: m.created_at, generator: m.generator ?? null, source: m.source, scope: m.scope, counts: m.counts,
    entries: ar.entries.length, manifest_sha256: ar.manifestSha256, verified: checked, pages, skipped: lpzSkippedSummary(m.skipped) };
};
export const lpzSummaryText = (s) => {
  const c = s.counts, out = [];
  out.push(`✓ ${s.file}：${s.format}，${s.verified ? `${s.verified.files + 1} 个文件的大小与 sha256 全部核对通过（解压后 ${lpzSize(s.verified.bytes)}）` : "结构与清单核对通过（没有逐个文件核对 sha256）"}`);
  out.push(`  范围      ${LPZ_SCOPE_WORD[s.scope.kind] ?? s.scope.kind}「${s.scope.name}」（${s.scope.id}）· ${s.scope.versions === "current" ? "每页只带当前生效版" : "每一版都带"}`);
  out.push(`  导出      ${s.created_at} · 来自 ${s.source.base_url || "（没有登记）"}${s.source.region ? `（${s.source.region}）` : ""}`);
  out.push(`  内容      ${c.pages} 页 · ${c.versions} 版（文件 ${c.version_files} 个）· 数据表 ${c.tables} 张（底表 ${c.base_rows} 行、写回 ${c.reader_rows} 行）· 留言 ${c.feedback_threads} 条（${c.feedback_events} 句）· 读者上传的图 ${c.reader_files} 张`);
  out.push(`  归档      ${lpzSize(s.bytes)}，${s.entries} 个条目，manifest sha256 ${s.manifest_sha256.slice(0, 16)}…`);
  if (s.pages.length) {
    out.push("  页面");
    for (const p of s.pages.slice(0, 200)) out.push(`    ${p.id}  ${p.title || "（没有标题）"}${p.paths.length ? `  ${p.paths.slice(0, 3).join(" ")}` : ""}  · ${p.visibility ?? "?"}${p.self_only ? "（仅自己可见）" : ""} · ${p.current_seq !== null ? `当前第 ${p.current_seq} 版` : "没有生效版"} · 共 ${p.versions} 版${p.versions_with_files !== p.versions ? `（带文件 ${p.versions_with_files}）` : ""}${p.tables ? ` · 表 ${p.tables}` : ""}${p.feedback_threads ? ` · 留言 ${p.feedback_threads}` : ""}`);
    if (s.pages.length > 200) out.push(`    … 另有 ${s.pages.length - 200} 页`);
  }
  if (s.skipped.length) {
    out.push("  归档自己登记的「没带进来」（manifest.json 的 skipped；口令、令牌、读者的微信身份本来就不进归档）");
    for (const g of s.skipped) out.push(`    - ${lpzWord(LPZ_SKIP_WORD, g.kind) ?? g.kind} · ${g.reason} × ${g.count}${g.pages.length ? `（${g.pages.length} 页：${g.pages.slice(0, 3).join("、")}${g.pages.length > 3 ? " …" : ""}）` : ""}`);
  } else out.push("  归档没有登记任何「没带进来」的东西");
  return out.join("\n");
};

// ── view：不要账号、不联网，在本机只读地看一份归档（docs/lpz-view.md）──────────────────────────────────
// 一个只绑回环地址的小服务器，直接从归档里按条目读，不解到磁盘上：
//   · 查看器自己的页面（目录 / 每一页的外框与侧栏 / 表的行 / 留言）在 `http://localhost:<端口>`，全是服务端拼好的 HTML，只读；
//   · 每一页的每一版在**自己的源**上：`http://p<第几页>-v<第几版>-<这一次启动的随机串>.localhost:<端口>`（`*.localhost` 是保留的回环域名，不用改 hosts、不要管理员权限）。
//     随机串每次启动都换：上一份归档的页面留在浏览器里的东西（localStorage、缓存、想装的 Service Worker）落不到这一次的源上。Service Worker 脚本另外一律不给（403）。
//     页面里写 `/css/a.css`、`fetch('/_data/t.json')` 这种根路径，和线上内容域上一样落在这一版自己的文件上；页面之间、页面与查看器之间
//     互相读不到（不同的源，没有任何放行跨源的响应头）。那个源上跑的就是 `serve` 的同一个处理器（同一份 CSP、同一份本地 SDK），只是数据来自归档且只读。
//   · 浏览器解析不了 `*.localhost`（少数旧环境）时，外框页自动改成「每开一页起一个回环端口」；也可以直接 `--origin port`。
// ★ 只认自己发出去的地址：请求的 Host 不是「回环名 + 本端口」或某一页的那个名字 ⇒ 421（挡 DNS 重绑定：恶意网站把自己的域名解析到 127.0.0.1）。
const LPZ_VIS_WORD = { private: "私密（只有工作区成员打得开）", passcode: "口令（口令本身不在归档里）", public: "公开" };
const LPZ_REASON_WORD = { status_uploading: "没传完", status_review: "没过审", status_moderating: "还在审核", status_revoked: "已撤回", moderation_takedown: "事后被下架", page_suspended: "这一页被举报暂停中",
  missing: "源站的存储里已经没有它", moderation_blocked: "审核没过", plan_quota_hidden: "免费版超出当月可见条数", gone: "导出过程中被删了", unsafe_path: "路径进不了归档", duplicate_path: "路径重复", skipped: "没带",
  scan_pending: "附件的安全扫描还没做完", scan_blocked: "附件没通过安全扫描", page_gone: "导出过程中这一页被删了或看不到了", version_gone: "导出过程中这一版被删了",
  too_deep: "嵌套的层数超过了格式的上限（64 层），整个没写进归档", line_too_long: "写成一行超过了格式的上限（4 MiB），整个没写进归档", import_pending: "是一次没导完的导入留下的占位，不是内容",
  too_large: "这一页自己就超过了一份归档的上限（分份导出时哪一份都装不下），整个没写进归档",
  changed_during_export: "导出过程中状态变了" };
const lpzReason = (r) => (typeof r === "string" && r ? `${lpzWord(LPZ_REASON_WORD, r) ?? (r.startsWith("status_") ? `版本状态是 ${r.slice(7)}` : r.startsWith("file_") ? `文件状态是 ${r.slice(5)}` : "原因代号")}（${r}）` : "原因没有登记");
const lpzWord = (map, k) => (typeof k === "string" && Object.hasOwn(map, k) ? map[k] : undefined);
const lpzEsc = (v) => String(v ?? "").replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const lpzTime = (v) => (typeof v === "string" && v ? v.replace("T", " ").replace(/\.\d+Z$/, "Z").slice(0, 20) : "");
const LPZ_PING_PATH = "/_space/view-ping.gif";
const LPZ_PING_GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
/** 归档里的一位作者怎么称呼：成员用昵称；读者用当时授权给作者的昵称 + 归档内的假名。归档里没有的不补。 */
export const lpzAuthorLabel = (a) => {
  if (!lpzIsObj(a)) return "（没有登记）";
  const name = typeof a.name === "string" && a.name ? a.name : null;
  if (a.kind === "member") return `成员 ${name ?? "（没有昵称）"}`;
  if (a.kind === "agent") return `成员的 Agent${name ? `（${name}）` : ""}`;
  if (a.kind === "publisher") return `发布者${name ? ` ${name}` : ""}`;
  if (a.kind === "reader") return `${name ?? (a.identified === true ? "实名读者（没有昵称）" : "匿名读者")} · ${typeof a.id === "string" ? a.id : "?"}`;
  return a.kind === "system" ? "系统" : `${String(a.kind).slice(0, 24)}（这个程序不认识的作者种类）`;
};

/** 目录：工作区 / 文件夹的资料、每一页的摘要、每一版的源名（只给带了文件的版本发名字：归档里的顺序 + `suffix`，查看器每次启动给一个新的随机 suffix）。 */
export const lpzIndex = (ar, { suffix = "" } = {}) => {
  const P = LOCAL_PURE.LPZ_PATHS;
  const workspace = ar.has(P.workspace) ? ar.doc(P.workspace) : null, folderDoc = ar.has(P.folder) ? ar.doc(P.folder) : null;
  const folders = new Map();
  for (const f of [...lpzArr(workspace?.folders), ...(lpzIsObj(folderDoc?.folder) ? [folderDoc.folder] : [])]) if (lpzIsObj(f) && lpzIsStr(f.id, 64)) folders.set(f.id, f);
  const members = lpzArr(workspace?.members).filter((x) => lpzIsObj(x) && lpzIsStr(x.user_id, 64));
  const pages = [], byId = new Map(), labels = new Map();
  ar.manifest.pages.forEach((p, i) => {
    const page = ar.doc(P.page(p.id));
    const raw = lpzArr(page.versions).filter((v) => lpzIsObj(v) && lpzIsStr(v.id, 64));
    const seqOk = raw.every((v) => lpzIsCount(v.seq)) && new Set(raw.map((v) => v.seq)).size === raw.length;
    const entry = { n: i + 1, id: p.id, title: typeof page.title === "string" && page.title ? page.title : p.title, folderId: typeof page.folder_id === "string" ? page.folder_id : null,
      visibility: typeof page.visibility === "string" ? page.visibility : "", selfOnly: page.self_only === true || p.self_only === true, paths: lpzArr(page.paths).filter((x) => typeof x === "string"), currentVersionId: typeof page.current_version_id === "string" ? page.current_version_id : null,
      updatedAt: typeof page.updated_at === "string" ? page.updated_at : "", tables: lpzArr(page.tables).length, threads: lpzIsCount(page.feedback?.threads) ? page.feedback.threads : 0, versions: [] };
    raw.forEach((v, k) => {
      const ver = { id: v.id, seq: lpzIsCount(v.seq) ? v.seq : k + 1, status: typeof v.status === "string" ? v.status : "", files: v.files_included === true, label: null };
      if (ver.files) { ver.label = `${seqOk ? `p${i + 1}-v${ver.seq}` : `p${i + 1}-i${k + 1}`}${suffix}`; labels.set(ver.label, { page: entry, version: ver }); }
      entry.versions.push(ver);
    });
    entry.versions.sort((a, b) => a.seq - b.seq);
    pages.push(entry); byId.set(entry.id, entry);
  });
  return { workspace, folderDoc, folders, members, pages, byId, labels };
};

/**
 * 以谁的身份看一页（`--as` / `--role`）。只在归档里找：成员（workspace.json 的名单：用户 id、实名或昵称）、
 * 这一页的读者（假名 `r000001`，或唯一对得上的昵称）。找不到的名字不造人：没给 --role 就按匿名读者看，并在侧栏说一声。
 * 回 { viewer（传给本地运行时的身份）, granted（读者是不是授权过身份）, label, note }。
 */
export const lpzPersona = (index, model, { as = null, role = null } = {}) => {
  const anon = (note = null) => ({ viewer: role ? { role } : {}, granted: false, label: role ? `成员（${role}，不是归档里的某一位）` : "匿名读者", note });
  if (!as) return anon();
  const member = index.members.find((m) => m.user_id === as) ?? (() => { const hit = index.members.filter((m) => m.display_name === as || m.name === as); return hit.length === 1 ? hit[0] : null; })();
  if (member && lpzKey(member.user_id)) {
    const r = role ?? (LPZ_ROLES.includes(member.role) ? member.role : "viewer"), name = member.display_name || member.name || null;
    return { viewer: { id: member.user_id, name, role: r, ...(typeof member.title === "string" && member.title ? { title: member.title } : {}) }, granted: false, label: `成员 ${name ?? member.user_id}（${r}）`, note: null };
  }
  const readers = new Map();
  const see = (a) => { if (lpzIsObj(a) && a.kind === "reader" && lpzKey(a.id)) { const old = readers.get(a.id); readers.set(a.id, { id: a.id, name: (typeof a.name === "string" && a.name) || old?.name || null, identified: a.identified === true || !!old?.identified }); } };
  for (const t of model.tables) for (const r of t.extra) see(r.author);
  for (const t of model.feedback) { see(t.author); for (const e of lpzArr(t.events)) see(e?.author); }
  const reader = readers.get(as) ?? (() => { const hit = [...readers.values()].filter((r) => r.name === as); return hit.length === 1 ? hit[0] : null; })();
  if (reader) return { viewer: { id: reader.id, name: reader.name, ...(role ? { role } : {}) }, granted: reader.identified, label: `${role ? `成员（${role}）` : "读者"} ${reader.name ?? ""} · ${reader.id}`.replace(/\s+/g, " "), note: null };
  if (role) return { viewer: { ...(lpzKey(as) ? { id: as } : {}), name: as, role }, granted: false, label: `成员 ${as}（${role}）`, note: index.members.length ? `归档的成员名单里没有「${as}」：按一位 ${role} 看，没有哪一行算是他写的` : null };
  return anon(`这一页的归档里没有叫「${as}」的成员或读者：按匿名读者看`);
};

/** 一页（某一版）在内存里的只读目录：给 createServeHandler 的 `archive.fs`。文本是换算好的，图片到用的时候才从归档里读。 */
const lpzVirtualFs = (ar, root, layout, state) => {
  const abs = (rel) => join(root, ...rel.split("/"));
  const texts = new Map([...layout.texts].map(([rel, text]) => [abs(rel), text])), blobs = new Map([...layout.blobs].map(([rel, entry]) => [abs(rel), entry]));
  texts.set(abs(`${SERVE_STATE_DIR}/state.json`), JSON.stringify(state));
  const dirs = new Map([[root, new Set()]]);
  for (const p of [...texts.keys(), ...blobs.keys()]) for (let child = p, dir = dirname(p); child !== root; child = dir, dir = dirname(dir)) { if (!dirs.has(dir)) dirs.set(dir, new Set()); dirs.get(dir).add(basename(child)); }
  const err = (code, p) => Object.assign(new Error(`${code}: ${p}（归档是只读的）`), { code });
  const stat = (p) => { const file = texts.has(p) || blobs.has(p); if (!file && !dirs.has(p)) throw err("ENOENT", p); return { isFile: () => file, isDirectory: () => !file, isSymbolicLink: () => false }; };
  return {
    existsSync: (p) => texts.has(p) || blobs.has(p) || dirs.has(p),
    readFileSync: (p, enc) => {
      const b = texts.has(p) ? Buffer.from(texts.get(p), "utf8") : blobs.has(p) ? ar.bytesSync(blobs.get(p)) : null;
      if (!b) throw err("ENOENT", p);
      return enc ? b.toString(enc) : b;
    },
    statSync: (p) => stat(p),
    lstatSync: (p) => stat(p), // 内存目录里没有链接：与 statSync 同一个答案（serve 读状态文件前先 lstat，看是不是普通文件）
    readdirSync: (p) => { if (!dirs.has(p)) throw err("ENOENT", p); return [...dirs.get(p)]; },
    writeFileSync: (p) => { throw err("EROFS", p); },
    mkdirSync: (p) => { throw err("EROFS", p); },
  };
};

const LPZ_VIEW_CSS = `:root{color-scheme:light dark}*{box-sizing:border-box}body{font:15px/1.6 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;margin:0;color:#1f2328;background:#fff}
a{color:#0b57d0;text-decoration:none}a:hover{text-decoration:underline}h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:24px 0 8px}small,.dim{color:#667085}code{font:13px ui-monospace,Menlo,Consolas,monospace;background:#f2f4f7;padding:1px 4px;border-radius:4px}
main{max-width:1080px;margin:0 auto;padding:20px 16px 48px}.bar{display:flex;gap:12px;align-items:center;padding:8px 16px;border-bottom:1px solid #e4e7ec;background:#f9fafb;flex-wrap:wrap}.bar b{font-size:15px}.bar .grow{flex:1}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #eaecf0;vertical-align:top;overflow-wrap:anywhere}th{font-weight:600;color:#475467;white-space:nowrap}
.tag{display:inline-block;font-size:12px;padding:0 6px;border-radius:9px;background:#eef2f6;color:#475467;margin-right:4px}.tag.on{background:#dcfae6;color:#085d3a}.tag.warn{background:#fef0c7;color:#93370d}
input[type=search]{font:inherit;padding:6px 10px;border:1px solid #d0d5dd;border-radius:6px;min-width:260px}button{font:inherit;padding:6px 12px;border:1px solid #d0d5dd;border-radius:6px;background:#fff;cursor:pointer}
.shell{display:flex;height:calc(100vh - 45px)}.shell .view{flex:1;min-width:0;display:flex;flex-direction:column}.shell iframe{flex:1;width:100%;border:0;background:#fff}.shell aside{width:380px;max-width:42vw;overflow:auto;border-left:1px solid #e4e7ec;padding:4px 14px 32px;font-size:14px}
.note{background:#fffaeb;border:1px solid #fedf89;border-radius:6px;padding:8px 12px;margin:8px 12px;font-size:14px}details{border-bottom:1px solid #eaecf0;padding:8px 0}summary{cursor:pointer;font-weight:600}dl{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;margin:8px 0}dt{color:#667085;white-space:nowrap}dd{margin:0;overflow-wrap:anywhere}
.thread{border:1px solid #eaecf0;border-radius:6px;padding:8px 10px;margin:8px 0}.thread.here{border-color:#84adff}.thread p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere}.pin{display:inline-block;min-width:20px;text-align:center;border-radius:10px;background:#0b57d0;color:#fff;font-size:12px;padding:0 6px;margin-right:6px}
.thumb{max-width:96px;max-height:96px;border-radius:4px;vertical-align:top}ul{padding-left:18px;margin:6px 0}
@media (max-width:820px){.shell{flex-direction:column;height:auto}.shell iframe{height:70vh;flex:none}.shell aside{width:auto;max-width:none;border-left:0;border-top:1px solid #e4e7ec}}
@media (prefers-color-scheme:dark){body{background:#101418;color:#e6e8eb}.bar{background:#161b22;border-color:#30363d}a{color:#7cacf8}code{background:#21262d}th{color:#9aa4b2}th,td,details,.thread,.shell aside{border-color:#30363d}.tag{background:#21262d;color:#c9d1d9}.note{background:#2d2208;border-color:#6b4a0b}input[type=search],button{background:#161b22;color:inherit;border-color:#30363d}}`;
const LPZ_SHELL_JS = `(function(){var f=document.getElementById('frame');if(!f||!f.getAttribute('data-probe'))return;var i=new Image(),done=0;
function bad(){if(done)return;done=1;location.replace(f.getAttribute('data-fallback'));}
i.onload=function(){done=1;};i.onerror=bad;setTimeout(bad,4000);i.src=f.getAttribute('data-probe')+'?t='+Date.now();})();`;

/**
 * 查看器。`listen({port})` 之后 `url` 是目录页的地址。可 import 测试：`handle(req, res)` 是主端口的请求处理器。
 *   as / role   以谁的身份看每一页的正文（lpzPersona）；侧栏永远是归档主人的视角（归档里有什么就列什么）
 *   offline     deck / PDF 引擎只从本机缓存出，查看器进程一个对外请求都不发
 *   origin      "host"（缺省：每一版一个 `*.localhost` 名字，同一个端口）| "port"（每开一页起一个回环端口）
 */
export const createLpzViewer = (file, { as = null, role = null, offline = false, cacheDir, fetchAsset, log = () => {}, origin: originMode = "host" } = {}) => {
  const ar = openLpzFile(file);
  // 这一次启动的随机串，进每一版的源名：同一个浏览器里上一次（上一份归档）的源与这一次的不是同一个
  const run = randomBytes(4).toString("hex");
  let index;
  try { index = lpzIndex(ar, { suffix: `-${run}` }); } catch (e) { ar.close(); throw e; }
  const P = LOCAL_PURE, m = ar.manifest;
  const state = { port: null, servers: [], pagePorts: new Map(), createServer: null, portWarned: false };
  const LOOP = new Set(["localhost", "127.0.0.1", "[::1]"]);
  // 外框页的源（放进每一版正文的 frame-ancestors）。CSP 的源表达式写不了 IPv6 字面量 —— 用 [::1] 打开目录页的，转到 localhost 那个名字上。
  const mainOrigins = () => `http://localhost:${state.port} http://127.0.0.1:${state.port}`;
  const lru = (map, key, max, drop) => { const v = map.get(key); if (v !== undefined) { map.delete(key); map.set(key, v); } while (map.size > max) { const [k, old] = map.entries().next().value; map.delete(k); drop?.(old); } return v; };
  const models = new Map();
  const modelOf = (pageId) => { let p = lru(models, pageId, 8); if (!p) { p = lpzLoadPage(ar, pageId); models.set(pageId, p); p.catch(() => models.delete(pageId)); } return p; };
  const hostOf = (req) => {
    const x = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(String(req.headers.host || "").toLowerCase());
    return x && typeof req.url === "string" && req.url.startsWith("/") ? { name: x[1], port: x[2] === undefined ? 80 : Number(x[2]) } : null;
  };
  const plain = (res, status, text, headers = {}) => { res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin", ...headers }); res.end(`${text}\n`); };
  // 与 `serve` 的 Host 闸同一个状态码（421）：不是发给这个查看器的请求，不读、不答内容。
  const deny = (res) => plain(res, 421, "这个地址不是这个查看器发出的（Host 不对）。请用启动时打印的那个地址打开。");

  // ── 每一版自己的源：`serve` 的同一个处理器，数据来自归档、只读 ──
  const handlers = new Map();
  const handlerOf = (label) => {
    let h = lru(handlers, label, 16);
    if (h) return h;
    h = (async () => {
      const { page: pi, version: vi } = index.labels.get(label);
      const model = await modelOf(pi.id), layout = lpzLocalLayout(ar, model, vi.id), who = lpzPersona(index, model, { as, role });
      const root = join(`${resolve(file)}#view`, pi.id, vi.id); // 磁盘上不存在的目录（挂在归档文件「下面」）：处理器只经下面这个只读的 fs 碰它
      const key = serveViewer(root, who.viewer).key;
      const fs = lpzVirtualFs(ar, root, layout, { data_revision: lpzIsCount(model.page.data_revision) ? model.page.data_revision : 0, tables: {}, me: { [key]: who.granted } });
      // 这一版能当文件出的：被同名的表顶掉的包内文件（`_data/<表>.json` / `.meta.json`）不算 —— 表只从按身份投影的读口出，
      // 兜底匹配（大小写不同 / 只有文件名对得上）也够不着它们；`unpack` 同样不写这些文件。
      const served = layout.files.filter((f) => !layout.texts.has(f.path));
      const byPath = new Map(served.map((f) => [f.path, f]));
      const entry = typeof layout.manifest?.entry === "string" && layout.manifest.entry ? layout.manifest.entry : byPath.has("index.html") ? "index.html" : null;
      const statics = { entry, find: (rel) => byPath.get(rel) ?? P.fallbackArtifact(served, rel), read: (f) => ar.bytesSync(f.entry, P.SDK_INJECT_MAX), open: (f, range) => ar.stream(f.entry, range), ensure: (f) => ar.ensure(f.entry) };
      return createServeHandler(root, { manifest: layout.manifest ?? {}, viewer: who.viewer, offline, cacheDir, fetchAsset, log: (x) => log(`[${label}] ${x}`), archive: { fs, statics, frameAncestors: mainOrigins() },
        allowHosts: [`${label}.localhost`] }); // Host 闸：回环地址之外，只多认发给这一版的这一个名字（外面那道闸还要对端口）
    })();
    handlers.set(label, h);
    h.catch(() => handlers.delete(label));
    return h;
  };
  const pageRequest = async (label, req, res) => {
    if (req.url.split("?")[0] === LPZ_PING_PATH) { res.writeHead(200, { "Content-Type": "image/gif", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "cross-origin" }); return res.end(LPZ_PING_GIF); }
    // 这一版的文件与数据只给它自己这个源：别的源（别的页面、任何网站）嵌不进来，也读不到
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    // Service Worker 脚本一律不给（浏览器注册 / 更新时带 `Service-Worker: script`）：装上的 SW 会留在浏览器里，接管这个源以后的每一次请求。
    // 线上允许版本目录内的 SW（撤得回来）；这里是别人给的归档在本机的源上跑，没有「撤回」这回事，所以不给。
    if (String(req.headers["service-worker"] || "").toLowerCase() === "script") return plain(res, 403, "归档查看器不提供 Service Worker 脚本（页面照常显示，只是装不了 Service Worker）。");
    try { return await (await handlerOf(label))(req, res); }
    catch (e) { log(`! [${label}] ${e?.stack || e}`); if (!res.headersSent) return plain(res, 500, `这一页打不开：${e?.message || e}`); res.destroy(); return undefined; }
  };
  /**
   * `--origin port`：这一版专用的回环端口（开到第 24 个时关掉最久没用的）。
   *   · 端口每次随机挑（20000–59999 里试，都不行再让系统给）：同一份浏览器资料里，上一次留在某个端口上的东西不容易落到这一次的页面上。
   *   · Host 只认 `127.0.0.1:<这个端口>`，不认 `localhost` 这个名字：cookie 不分端口，页面的 cookie 就只落在 127.0.0.1 名下，
   *     碰不到 `localhost` 名下的（查看器自己的外框页、多数本机开发服务都在那个名字上）。
   */
  const pagePort = async (label) => {
    const have = lru(state.pagePorts, label, 24, (old) => old.then((x) => x.server.close(), () => {}));
    if (have) return (await have).port;
    const p = new Promise((ok, no) => {
      const server = state.createServer((req, res) => { const h = hostOf(req); if (!h || h.port !== server.address()?.port || h.name !== "127.0.0.1") return deny(res); return pageRequest(label, req, res); });
      let tries = 0;
      const attempt = () => {
        const want = tries++ < 20 ? 20000 + (randomBytes(2).readUInt16BE(0) % 40000) : 0;
        const failed = (e) => (e?.code === "EADDRINUSE" && want !== 0 ? attempt() : no(e));
        server.once("error", failed);
        server.listen(want, "127.0.0.1", () => { server.removeListener("error", failed); ok({ server, port: server.address().port }); });
      };
      attempt();
    });
    state.pagePorts.set(label, p);
    p.catch(() => state.pagePorts.delete(label));
    return (await p).port;
  };
  /** 用上了「每页一个端口」（不管是 --origin port 还是外框页探不通 `*.localhost` 自动改的）：说一次它比缺省的方式弱在哪。 */
  const warnPortMode = (auto) => {
    if (state.portWarned) return;
    state.portWarned = true;
    log(`! ${auto ? "浏览器解析不了 *.localhost，已自动改用" : "正在用"}「每页一个回环端口」（http://127.0.0.1:<端口>/）。页面之间读不到彼此的数据和 localStorage，但 cookie 不分端口：`
      + "归档里的页面能读写 127.0.0.1 名下的 cookie，也能带着它们向这台机器上别的 127.0.0.1 服务发请求。看不放心的归档时用浏览器的无痕窗口或单独的浏览器资料。");
  };

  // ── 查看器自己的页面 ──
  const html = (res, status, { title, body, extra = "", script = null }) => {
    const nonce = randomBytes(16).toString("base64url");
    const text = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${lpzEsc(title)}</title><style nonce="${nonce}">${LPZ_VIEW_CSS}</style></head><body>${body}${script ? `<script nonce="${nonce}">${script}</script>` : ""}</body></html>`;
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src 'self'${extra ? ` ${extra}` : ""}; frame-src ${extra || "'none'"}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'` });
    res.end(text);
  };
  const scopeLine = () => `${LPZ_SCOPE_WORD[m.scope.kind] ?? m.scope.kind}「${m.scope.name}」 · 导出于 ${lpzTime(m.created_at)}${m.source.base_url ? ` · 来自 ${m.source.base_url}` : ""} · ${m.scope.versions === "current" ? "每页只带当前生效版" : "每一版都带"}`;
  const bar = (inner) => `<div class="bar">${inner}<span class="grow"></span><small>只读 · 归档 ${lpzEsc(basename(file))}</small></div>`;
  /** 「仅自己可见」的页：线上只有作者本人（和导出归档的负责人）看得到，别的成员也看不到 —— 目录和每一页的顶栏都标出来。 */
  const selfTag = (p) => (p.selfOnly ? `<span class="tag" title="线上只有这一页的作者本人看得到，工作区里别的成员也看不到">仅自己可见</span>` : "");
  const visTag = (v) => `<span class="tag${v === "public" ? " on" : ""}">${lpzEsc(lpzWord(LPZ_VIS_WORD, v) ? LPZ_VIS_WORD[v].split("（")[0] : `${v || "?"}（按私密看待）`)}</span>`;
  const pageHref = (pi, v = null) => `/p/${encodeURIComponent(pi.id)}${v ? `?v=${encodeURIComponent(v.id)}` : ""}`;
  /** 看哪一版：点了名的那一版；没点名 ⇒ 当前生效版（带文件），否则带文件的最新一个发布过的版本，再否则当前生效版本身（只有登记）。没发布过的草稿不自动拿出来（同 lpzDefaultVersion）。 */
  const pickVersion = (pi, id) => {
    const named = id ? pi.versions.find((v) => v.id === id) : null;
    if (named) return named;
    const cur = pi.versions.find((v) => v.id === pi.currentVersionId) ?? null;
    return cur?.files ? cur : [...pi.versions].reverse().find((v) => v.files && v.status === "published") ?? cur;
  };

  const renderIndex = (q) => {
    const needle = q.trim().toLowerCase();
    const shown = index.pages.filter((p) => !needle || p.title.toLowerCase().includes(needle) || p.id.toLowerCase() === needle || p.paths.some((x) => x.toLowerCase().includes(needle)));
    const row = (p) => {
      const cur = p.versions.find((v) => v.id === p.currentVersionId) ?? null, withFiles = p.versions.filter((v) => v.files).length;
      return `<tr><td><a href="${pageHref(p)}">${lpzEsc(p.title || "（没有标题）")}</a>${p.paths.length ? `<br><small>${p.paths.slice(0, 4).map((x) => `<code>${lpzEsc(x)}</code>`).join(" ")}</small>` : ""}</td><td>${visTag(p.visibility)}${selfTag(p)}</td>`
        + `<td>${cur ? `第 ${cur.seq} 版` : `<span class="dim">没有生效版</span>`}</td><td>${p.versions.length} 版${withFiles !== p.versions.length ? `<br><small>${withFiles} 版带了文件</small>` : ""}</td><td>${p.tables ? `${p.tables} 张表` : ""}${p.threads ? `${p.tables ? " · " : ""}${p.threads} 条留言` : ""}</td><td><small>${lpzEsc(lpzTime(p.updatedAt))}</small></td></tr>`;
    };
    const tableOf = (ps) => `<table><thead><tr><th>页面</th><th>导出时的可见性</th><th>当前版</th><th>版本</th><th>数据</th><th>最近变动</th></tr></thead><tbody>${ps.map(row).join("")}</tbody></table>`;
    const groups = [];
    for (const f of index.folders.values()) { const ps = shown.filter((p) => p.folderId === f.id); if (ps.length || !needle) groups.push(`<h2>文件夹：${lpzEsc(f.name || "（没有名字）")} ${visTag(f.visibility)}<small> ${lpzArr(f.paths).slice(0, 3).map((x) => `<code>${lpzEsc(x)}</code>`).join(" ")}</small></h2>${f.intro ? `<p class="dim">${lpzEsc(f.intro)}</p>` : ""}${ps.length ? tableOf(ps) : `<p class="dim">这个文件夹里没有带进归档的页面。</p>`}`); }
    const loose = shown.filter((p) => !p.folderId || !index.folders.has(p.folderId));
    if (loose.length) groups.push(`${index.folders.size ? "<h2>不在文件夹里的页面</h2>" : ""}${tableOf(loose)}`);
    const skipped = lpzSkippedSummary(m.skipped), c = m.counts;
    return { title: `${m.scope.name} · 活页归档`, body: bar(`<b>${lpzEsc(index.workspace?.workspace?.name ?? index.folderDoc?.folder?.name ?? m.scope.name)}</b>`)
      + `<main><h1>${lpzEsc(m.scope.name)}</h1><p class="dim">${lpzEsc(scopeLine())}</p><p class="dim">${c.pages} 页 · ${c.versions} 版 · 数据表 ${c.tables} 张（底表 ${c.base_rows} 行、写回 ${c.reader_rows} 行）· 留言 ${c.feedback_threads} 条 · 读者上传的图 ${c.reader_files} 张</p>`
      + `<form method="get" action="/"><input type="search" name="q" value="${lpzEsc(q)}" placeholder="按标题或路径找一页" autofocus> <button>找</button>${needle ? ` <a href="/">全部 ${index.pages.length} 页</a>` : ""}</form>`
      + (shown.length ? groups.join("") : `<p>没有标题或路径里带「${lpzEsc(q)}」的页面。</p>`)
      + (skipped.length ? `<h2>归档自己登记的「没带进来」</h2><ul>${skipped.map((g) => `<li>${lpzEsc(lpzWord(LPZ_SKIP_WORD, g.kind) ?? g.kind)} × ${g.count}：${lpzEsc(lpzReason(g.reason))}</li>`).join("")}</ul>` : "")
      + `<p class="dim">口令、令牌、读者的微信身份不在归档里。这个查看器只读归档，不联网、不改归档。</p></main>` };
  };

  const anchorText = (a) => {
    if (!lpzIsObj(a)) return "";
    const out = [];
    if (typeof a.page === "number") out.push(`逐页图的第 ${a.page} 页`);
    if (typeof a.sectionId === "string" && a.sectionId) out.push(`章节 ${a.sectionId.slice(0, 60)}`);
    if (typeof a.textSnapshot === "string" && a.textSnapshot.trim()) out.push(`「${a.textSnapshot.trim().slice(0, 80)}」那一块`);
    else if (typeof a.blockId === "string" && a.blockId) out.push(`位置 ${a.blockId.slice(0, 60)}`);
    return out.join(" · ");
  };
  const EVENT_WORD = { comment: "留言", reply: "回复", status: "改了状态", delete: "删除" };
  const threadHtml = (t, pi, vi, n) => {
    const ver = pi.versions.find((v) => v.id === t.version_id), where = anchorText(t.anchor);
    const events = lpzArr(t.events).filter(lpzIsObj).map((e) => `<p><small>${lpzEsc(lpzAuthorLabel(e.author))} · ${lpzEsc(lpzWord(EVENT_WORD, e.type) ?? String(e.type).slice(0, 24))} · ${lpzEsc(lpzTime(e.ts))}</small><br>${typeof e.body === "string" ? lpzEsc(e.body) : `<span class="dim">（${e.body_omitted ? `这一句没有带进归档：${lpzEsc(lpzReason(e.body_omitted))}` : "没有正文"}）</span>`}</p>`).join("");
    return `<div class="thread${vi && t.version_id === vi.id ? " here" : ""}"><div>${where ? `<span class="pin">${n}</span>` : ""}<span class="tag">${t.channel === "page_comment" ? "页面留言" : t.channel === "feedback" ? "私下反馈" : lpzEsc(String(t.channel).slice(0, 24))}</span><span class="tag${t.status === "open" ? " warn" : ""}">${lpzEsc(String(t.status).slice(0, 24))}</span>${t.pinned_at ? `<span class="tag">置顶</span>` : ""}`
      + `<small>${lpzEsc(lpzAuthorLabel(t.author))} · ${lpzEsc(lpzTime(t.created_at))} · ${ver ? `留在第 ${ver.seq} 版` : "留在一个不在归档里的版本"}</small></div>${where ? `<div><small>位置：${lpzEsc(where)}</small></div>` : ""}${events || `<p class="dim">（没有内容）</p>`}</div>`;
  };
  const SETTING_WORD = [["append_open", (v) => (v === true ? "收读者写回" : "不收写回")], ["members_only", (v) => (v === true ? "只收成员的" : null)], ["append_review", (v) => (v === "author" ? "先审后显" : null)], ["reader_rows", (v) => (v === "own" ? "读者只看自己的行" : v === "assigned" ? "按专属链接分配" : v === "all" ? null : `reader_rows=${v}`)],
    ["identity", (v) => (v && v !== "off" ? `读者身份 ${v}` : null)], ["per_reader", (v) => (v && v !== "off" ? `每人 ${v}` : null)], ["expose", (v) => (v === "aggregate" ? "读者只给汇总" : lpzIsObj(v) ? "读者只给部分列" : null)], ["access_rules", (v) => (v ? "按人判权规则" : null)]];
  const tableSummary = (t, pi) => {
    const d = t.def, held = t.extra.filter((r) => r.status !== "approved").length, gone = t.extra.filter((r) => typeof r.row._withdrawn_at === "string").length;
    const fields = lpzIsObj(d.form_schema) ? lpzArr(d.form_schema.fields).filter(lpzIsObj) : [];
    return `<details><summary>${lpzEsc(d.name)} <small>底表 ${t.rows.length} 行 · 写回 ${t.extra.length} 行${held ? `（${held} 行待审 / 被拦）` : ""}${gone ? `（${gone} 行已撤回）` : ""}</small></summary>`
      + `<p>${SETTING_WORD.map(([k, f]) => f(d[k])).filter(Boolean).map((w) => `<span class="tag">${lpzEsc(w)}</span>`).join("")}</p><p><small>列：${t.columns.map((c) => `<code>${lpzEsc(c)}</code>`).join(" ") || "（没有声明）"}</small></p>`
      + (fields.length ? `<p><small>表单${typeof d.form_schema.title === "string" ? `「${lpzEsc(d.form_schema.title)}」` : ""}：</small></p><ul>${fields.map((f) => `<li>${lpzEsc(f.label ?? f.key)} <small><code>${lpzEsc(f.key)}</code> · ${lpzEsc(f.type ?? "text")}${f.required ? " · 必填" : ""}${Array.isArray(f.options) ? ` · ${f.options.length} 个选项` : ""}</small></li>`).join("")}</ul>` : "")
      + `<p><a href="/p/${encodeURIComponent(pi.id)}/t/${d.name}">看底表的行</a>${t.extra.length ? ` · <a href="/p/${encodeURIComponent(pi.id)}/t/${d.name}?part=rows">看写回的行</a>` : ""}</p></details>`;
  };
  const versionList = (pi, model, vi) => `<ul>${[...pi.versions].reverse().map((v) => {
    const doc = model.versions.find((x) => x.id === v.id), tags = lpzArr(doc?.tags).filter((t) => lpzIsObj(t) && typeof t.name === "string").map((t) => `<span class="tag">${lpzEsc(t.name)}</span>`).join("");
    const what = `第 ${v.seq} 版${v.id === pi.currentVersionId ? "（当前生效）" : ""}`, meta = `<small> ${lpzEsc(v.status)}${doc?.published_at ? ` · ${lpzEsc(lpzTime(doc.published_at))}` : doc?.created_at ? ` · ${lpzEsc(lpzTime(doc.created_at))}` : ""}</small> ${tags}${typeof doc?.note === "string" && doc.note ? `<br><small>${lpzEsc(doc.note)}</small>` : ""}`;
    return `<li>${v.files ? (vi && v.id === vi.id ? `<b>${what}</b>` : `<a href="${pageHref(pi, v)}">${what}</a>`) : `<span class="dim">${what}</span>`}${meta}${v.files ? "" : `<br><small>文件不在归档里：${lpzEsc(lpzReason(doc?.files_skip_reason))}</small>`}</li>`;
  }).join("")}${lpzArr(model.skipped).filter((x) => x.kind === "version" && !pi.versions.some((v) => v.id === x.version_id)).slice(0, 50)
    .map((x) => `<li><span class="dim">有一版整版不在归档里${x.version_id === pi.currentVersionId ? "（线上当前生效的就是它）" : ""}</span><br><small>${lpzEsc(lpzReason(x.reason))}</small></li>`).join("")}</ul>`;
  const renderShell = async (pi, url) => {
    const model = await modelOf(pi.id), page = model.page, vi = pickVersion(pi, url.searchParams.get("v"));
    const doc = vi ? model.versions.find((x) => x.id === vi.id) : null, who = lpzPersona(index, model, { as, role });
    const mf = lpzIsObj(doc?.manifest) ? doc.manifest : {}, entry = typeof mf.entry === "string" ? mf.entry : "";
    const usePort = vi?.label && (originMode === "port" || url.searchParams.get("origin") === "port");
    if (usePort) warnPortMode(originMode !== "port");
    const frameOrigin = vi?.label ? (usePort ? `http://127.0.0.1:${await pagePort(vi.label)}` : `http://${vi.label}.localhost:${state.port}`) : null;
    const entryPath = /\.pdf$/i.test(entry) || !entry ? "/" : `/${entry.split("/").map(encodeURIComponent).join("/")}`;
    const notes = [];
    // 正在看的不是这一页当前生效的那一版（它的文件没带进来、或点了别的版本）：放在最上面说清楚，尤其是没发布过的草稿
    const offCurrent = vi && vi.files && vi.id !== pi.currentVersionId ? lpzVersionNotice(model, doc) : null;
    if (offCurrent) notes.push(offCurrent);
    const withheldNote = vi && vi.files ? lpzWithheldNote(doc, "，页面里指向它们的地方会打不开") : null;
    if (withheldNote) notes.push(withheldNote);
    if (who.note) notes.push(who.note);
    if (pi.selfOnly) notes.push("线上这一页是「仅自己可见」的：只有作者本人看得到，工作区里别的成员也看不到。把这份归档交给别人之前留意这一页。");
    if (page.visibility === "private" && !who.viewer.role) notes.push("线上这一页是私密的：只有工作区成员打得开。要看成员看到的样子，启动时加 --role owner|editor|viewer。");
    if (lpzIsObj(mf.fill) || typeof mf.fill === "string") notes.push("线上会在出页面时把数据表里的值填进正文里标了 data-fill 的位置；这里看到的是填之前的原文（页面自己用脚本读数据的部分不受影响）。");
    if (/\.(md|markdown)$/i.test(entry)) notes.push("这一版的入口是 Markdown：线上按排好的版式显示，这里是原文。");
    if (model.tables.some((t) => t.def.reader_rows === "assigned" || t.def.access_rules)) notes.push("有的表在线上按专属链接或按人判权规则决定谁看哪几行；这些凭据不在归档里，所以这里除负责人 / 协作者外只给自己交的行。");
    let view;
    if (!vi) view = `<div class="note">${lpzEsc(lpzVersionNotice(model, null))}。${pi.versions.some((v) => v.files) ? "右边的版本列表里点一版看。" : ""}</div>`;
    else if (!frameOrigin) view = `<div class="note">第 ${vi.seq} 版只有登记、文件不在归档里：${lpzEsc(lpzReason(doc?.files_skip_reason))}。右边换一个带了文件的版本。</div>`;
    else if (/\.(pptx?|key)$/i.test(entry)) view = `<div class="note">这一版的入口是演示文稿文件：线上看到的逐页图是平台转换出来的，不在归档里。<a href="${lpzEsc(`${frameOrigin}${entryPath}?space_dl=${encodeURIComponent(entry.split("/").pop())}`)}">下载原文件</a></div>`;
    else view = `<iframe id="frame" title="${lpzEsc(pi.title)}" src="${lpzEsc(frameOrigin + entryPath)}" referrerpolicy="no-referrer" allow="fullscreen; clipboard-write" allowfullscreen${usePort ? "" : ` data-probe="${lpzEsc(frameOrigin + LPZ_PING_PATH)}" data-fallback="${lpzEsc(`${pageHref(pi, vi)}${pageHref(pi, vi).includes("?") ? "&" : "?"}origin=port`)}"`}></iframe>`;
    const threads = model.feedback, here = vi ? threads.filter((t) => t.version_id === vi.id).length : 0;
    const seqOf = (vid) => (typeof vid === "string" ? pi.versions.find((v) => v.id === vid)?.seq ?? null : null);
    const skipped = m.skipped.filter((x) => x.page_id === pi.id), folder = pi.folderId ? index.folders.get(pi.folderId) : null, card = lpzIsObj(page.share_card) ? page.share_card : null;
    const flags = [["indexable", "允许搜索引擎收录"], ["internal", "不随文件夹链接分享"], ["self_only", "仅自己可见（只有作者本人看得到）"], ["allow_copy", "允许复制"], ["suspended", "被举报暂停中"], ["reader_subscribe_off", "关了读者订阅"]].filter(([k]) => page[k] === true).map(([, w]) => `<span class="tag">${w}</span>`).join("");
    const side = `<details open><summary>这一页</summary><dl><dt>标题</dt><dd>${lpzEsc(pi.title)}</dd><dt>id</dt><dd><code>${lpzEsc(pi.id)}</code></dd><dt>可见性</dt><dd>${lpzEsc(lpzWord(LPZ_VIS_WORD, page.visibility) ?? `${page.visibility}（这个程序不认识，按私密看待）`)}<br><small>导出那一刻的设置</small></dd>`
      + (pi.paths.length ? `<dt>地址</dt><dd>${pi.paths.map((x) => `<code>${lpzEsc(x)}</code>`).join(" ")}</dd>` : "") + (folder ? `<dt>文件夹</dt><dd>${lpzEsc(folder.name)}</dd>` : "")
      + `<dt>建于</dt><dd>${lpzEsc(lpzTime(page.created_at))}</dd><dt>最近变动</dt><dd>${lpzEsc(lpzTime(page.updated_at))}</dd>${flags ? `<dt>设置</dt><dd>${flags}</dd>` : ""}`
      + (card && (card.title || card.desc || card.description) ? `<dt>分享卡</dt><dd>${lpzEsc(card.title ?? "")}${card.desc || card.description ? `<br><small>${lpzEsc(card.desc ?? card.description)}</small>` : ""}</dd>` : "")
      + `<dt>正文身份</dt><dd>${lpzEsc(who.label)}<br><small>换人：启动时加 --as 名字或读者编号、--role owner|editor|viewer。这一栏不分身份，归档里有什么列什么。</small></dd></dl></details>`
      + `<details${pi.versions.length > 1 ? " open" : ""}><summary>版本 <small>${pi.versions.length} 版${vi ? ` · 正在看第 ${vi.seq} 版` : ""}</small></summary>${versionList(pi, model, vi)}</details>`
      + `<details${threads.length ? " open" : ""}><summary>留言与反馈 <small>${threads.length} 条${here ? `，${here} 条留在这一版` : ""}</small></summary>${threads.slice(0, 30).map((t, i) => threadHtml(t, pi, vi, i + 1)).join("") || `<p class="dim">没有留言。</p>`}${threads.length > 30 ? `<p><a href="/p/${encodeURIComponent(pi.id)}/feedback">全部 ${threads.length} 条</a></p>` : ""}</details>`
      + `<details${model.tables.length ? " open" : ""}><summary>数据表 <small>${model.tables.length} 张</small></summary>${model.tables.map((t) => tableSummary(t, pi)).join("") || `<p class="dim">这一页没有数据表。</p>`}${(model.tablesSkipped ?? []).length ? `<ul>${model.tablesSkipped.slice(0, 20).map((t) => `<li class="dim">${lpzEsc(lpzTableSkipNote(t))}</li>`).join("")}</ul>` : ""}</details>`
      + (skipped.length ? `<details open><summary>没带进归档的 <small>${skipped.length} 项</small></summary><ul>${skipped.slice(0, 50).map((x) => `<li>${lpzEsc(lpzWord(LPZ_SKIP_WORD, x.kind) ?? x.kind)}${seqOf(x.version_id) ? `（第 ${seqOf(x.version_id)} 版）` : ""}${x.table ? ` ${lpzEsc(x.table)}` : ""}${x.path ? ` <code>${lpzEsc(x.path)}</code>` : ""}${lpzIsCount(x.count) ? ` × ${x.count}` : ""}：${lpzEsc(lpzReason(x.reason))}${x.kind === "page_field" ? " —— 这一项在归档里是空的，线上有值" : ""}</li>`).join("")}</ul></details>` : "");
    return { title: `${pi.title} · 活页归档`, extra: frameOrigin ?? "", script: frameOrigin && !usePort ? LPZ_SHELL_JS : null,
      body: bar(`<a href="/">← 目录</a><b>${lpzEsc(pi.title || "（没有标题）")}</b>${visTag(page.visibility)}${selfTag(pi)}${vi ? `<span class="tag${vi.id === pi.currentVersionId ? "" : " warn"}">第 ${vi.seq} 版${vi.id === pi.currentVersionId ? " · 当前生效" : " · 不是当前生效版"}</span>${vi.status && vi.status !== "published" ? `<span class="tag warn">没有发布过（${lpzEsc(vi.status.slice(0, 24))}）</span>` : ""}` : ""}${frameOrigin ? `<a href="${lpzEsc(frameOrigin + entryPath)}" target="_blank" rel="noopener">单独打开正文</a>` : ""}`)
        + `<div class="shell"><div class="view">${notes.map((n) => `<div class="note">${lpzEsc(n)}</div>`).join("")}${view}</div><aside>${side}</aside></div>` };
  };
  const renderFeedback = async (pi) => {
    const model = await modelOf(pi.id);
    return { title: `留言 · ${pi.title}`, body: bar(`<a href="${pageHref(pi)}">← ${lpzEsc(pi.title)}</a><b>留言与反馈</b>`) + `<main><p class="dim">${model.feedback.length} 条，按开始的时间排。</p>${model.feedback.map((t, i) => threadHtml(t, pi, null, i + 1)).join("") || "<p>没有留言。</p>"}</main>` };
  };
  const renderTable = async (pi, name, url) => {
    const model = await modelOf(pi.id), t = model.tables.find((x) => x.def.name === name);
    if (!t) return null;
    const rowsPart = url.searchParams.get("part") === "rows", all = rowsPart ? t.extra : t.rows, size = 200;
    const at = Math.min(Math.max(0, Math.floor(Number(url.searchParams.get("o")) || 0)), Math.max(0, all.length - 1)), slice = all.slice(at, at + size);
    const images = new Set(P.imageFieldsOf(lpzIsObj(t.def.form_schema) ? t.def.form_schema : null).map((f) => f.key)), have = new Map(model.readerFiles.filter((f) => typeof f.id === "string").map((f) => [f.id, f]));
    const cell = (c, v) => {
      if (rowsPart && images.has(c) && v) return P.imageIdsOf(v).map((id) => (have.get(id)?.included === true && /^\w{6,64}$/.test(id) ? `<a href="/p/${encodeURIComponent(pi.id)}/f/${id}"><img class="thumb" loading="lazy" alt="读者上传的图" src="/p/${encodeURIComponent(pi.id)}/f/${id}?s=t"></a>` : `<small>图 ${lpzEsc(id)} 不在归档里${have.get(id) ? `：${lpzEsc(lpzReason(have.get(id).skip_reason))}` : ""}</small>`)).join(" ");
      return v === null || v === undefined ? "" : lpzEsc(String(v).slice(0, 2000));
    };
    const cols = t.columns.length ? t.columns : [...new Set(slice.flatMap((r) => Object.keys(rowsPart ? r.row : r).filter((k) => !k.startsWith("_"))))];
    const head = rowsPart ? `<th>时间</th><th>谁</th><th>状态</th>${cols.map((c) => `<th>${lpzEsc(c)}</th>`).join("")}` : `<th>#</th>${cols.map((c) => `<th>${lpzEsc(c)}</th>`).join("")}`;
    const body = slice.map((r, i) => (rowsPart
      ? `<tr><td><small>${lpzEsc(lpzTime(r.created_at))}</small></td><td>${lpzEsc(lpzAuthorLabel(r.author))}</td><td><span class="tag${r.status === "approved" ? " on" : " warn"}">${lpzEsc(String(r.status).slice(0, 24))}</span>${typeof r.row._withdrawn_at === "string" ? `<span class="tag">已撤回</span>` : ""}${typeof r.row._edited_at === "string" ? `<span class="tag">被改过</span>` : ""}</td>${cols.map((c) => `<td>${cell(c, r.row[c])}</td>`).join("")}</tr>`
      : `<tr><td><small>${at + i}</small></td>${cols.map((c) => `<td>${cell(c, r[c])}</td>`).join("")}</tr>`)).join("");
    const link = (part, o, text) => `<a href="/p/${encodeURIComponent(pi.id)}/t/${name}?${part ? "part=rows&" : ""}o=${o}">${text}</a>`;
    const pager = all.length > size ? `<p>${at > 0 ? link(rowsPart, Math.max(0, at - size), "← 前 200 行") : ""} 第 ${at + 1}–${at + slice.length} 行 / 共 ${all.length} 行 ${at + size < all.length ? link(rowsPart, at + size, "后 200 行 →") : ""}</p>` : "";
    return { title: `${name} · ${pi.title}`, body: bar(`<a href="${pageHref(pi)}">← ${lpzEsc(pi.title)}</a><b>表 ${lpzEsc(name)}</b>`)
      + `<main><p>${rowsPart ? `<a href="/p/${encodeURIComponent(pi.id)}/t/${name}">底表（${t.rows.length} 行）</a> · <b>写回的行（${t.extra.length} 行）</b>` : `<b>底表（${t.rows.length} 行）</b>${t.extra.length ? ` · <a href="/p/${encodeURIComponent(pi.id)}/t/${name}?part=rows">写回的行（${t.extra.length} 行）</a>` : ""}`} <small>修订号 ${lpzEsc(t.def.revision)} · 归档里的全部行，不分身份</small></p>${pager}<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>${slice.length ? "" : `<p class="dim">没有行。</p>`}${pager}</main>` };
  };

  const app = async (req, res) => {
    const method = req.method || "GET";
    if (method !== "GET" && method !== "HEAD") return plain(res, 405, "这个查看器是只读的：只接受 GET。", { Allow: "GET, HEAD" });
    let url, path;
    try { url = new URL(req.url, "http://localhost"); path = decodeURIComponent(url.pathname); } catch { return plain(res, 400, "bad path"); }
    if (path === "/") return html(res, 200, renderIndex(url.searchParams.get("q") ?? ""));
    const hit = /^\/p\/([^/]{1,64})(?:\/(.*))?$/.exec(path), pi = hit ? index.byId.get(hit[1]) : null;
    if (pi) {
      const rest = hit[2] ?? "";
      if (rest === "") return html(res, 200, await renderShell(pi, url));
      if (rest === "feedback") return html(res, 200, await renderFeedback(pi));
      const t = /^t\/([a-z][a-z0-9_]{0,63})$/.exec(rest), page = t ? await renderTable(pi, t[1], url) : null;
      if (page) return html(res, 200, page);
      const f = /^f\/(\w{6,64})$/.exec(rest);
      if (f) {
        const model = await modelOf(pi.id), rec = model.readerFiles.find((x) => x.id === f[1] && x.included === true);
        const full = P.LPZ_PATHS.readerFile(pi.id, f[1]), thumb = P.LPZ_PATHS.readerFile(pi.id, f[1], true);
        const entry = rec ? ar.entry(url.searchParams.get("s") === "t" && ar.has(thumb) ? thumb : full) : null;
        if (!entry) return plain(res, 404, "这张图不在归档里");
        try { await ar.ensure(entry.path); } catch (e) { log(`! ${entry.path}：${e?.message || e}`); return plain(res, 502, "这张图的内容与归档清单里的 sha256 不符，不出"); }
        res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": String(entry.size), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin", "Content-Security-Policy": "default-src 'none'; sandbox" });
        if (method === "HEAD") return res.end();
        return pipeline(ar.stream(entry.path), res).catch(() => { res.destroy(); });
      }
    }
    return html(res, 404, { title: "没有这一页", body: bar(`<a href="/">← 目录</a>`) + `<main><p>归档里没有这个地址。</p></main>` });
  };
  const handle = (req, res) => {
    const h = hostOf(req);
    if (!h || state.port === null || h.port !== state.port) return deny(res);
    const label = LOOP.has(h.name) ? null : /^([a-z0-9-]{1,40})\.localhost$/.exec(h.name)?.[1];
    if (!LOOP.has(h.name) && !(label && index.labels.has(label))) return deny(res);
    if (h.name === "[::1]") { res.writeHead(307, { Location: `http://localhost:${state.port}${req.url}`, "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin" }); return res.end(); }
    return (label ? pageRequest(label, req, res) : app(req, res)).catch((e) => { log(`! ${e?.stack || e}`); if (!res.headersSent) plain(res, 500, `查看器出错：${e?.message || e}`); else res.destroy(); });
  };
  /**
   * 绑回环地址起服务：127.0.0.1，本机有 IPv6 回环就同一个端口也绑 ::1（浏览器把 `localhost` / `*.localhost` 解析成哪一个都连得上）。
   * ★ ::1 上的这个端口已经被别的程序占着 ⇒ 不能用这个端口：浏览器可能先连 ::1，用户看到的就是那个程序而不是查看器。
   *   `port` = 0 时换一个再试；点了名的端口直接报「被占用」。本机没有 IPv6 回环（绑不上的是别的错）⇒ 只绑 IPv4。
   */
  const listen = async ({ port = 0 } = {}) => {
    const { createServer } = await import("node:http");
    state.createServer = createServer;
    const bind = (server, p, host) => new Promise((ok, no) => { server.once("error", no); server.listen(p, host, () => { server.removeListener("error", no); ok(); }); });
    for (let attempt = 0; ; attempt++) {
      const main = createServer(handle), v6 = createServer(handle);
      await bind(main, port, "127.0.0.1");
      const got = main.address().port;
      let taken = false;
      try { await bind(v6, got, "::1"); } catch (e) { taken = e?.code === "EADDRINUSE"; }
      if (!taken) { state.port = got; state.servers.push(main); if (v6.listening) state.servers.push(v6); break; }
      await new Promise((ok) => main.close(() => ok()));
      if (port !== 0 || attempt >= 20) throw Object.assign(new Error(`端口 ${got} 在 IPv6 回环地址（::1）上已经被别的程序占用`), { code: "EADDRINUSE" });
    }
    return { port: state.port, url: `http://localhost:${state.port}/` };
  };
  const close = async () => {
    const all = [...state.servers, ...(await Promise.all([...state.pagePorts.values()].map((p) => p.then((x) => x.server, () => null)))).filter(Boolean)];
    state.servers = []; state.pagePorts.clear();
    await Promise.all(all.map((s) => new Promise((ok) => { s.closeAllConnections?.(); s.close(() => ok()); })));
    ar.close();
  };
  /** 一版的正文地址（`origin` = "host" 时不起新端口）。给测试与启动时打印用。 */
  const originOf = async (label, mode = originMode) => (mode === "port" ? `http://127.0.0.1:${await pagePort(label)}` : `http://${label}.localhost:${state.port}`);
  return { ar, index, run, handle, listen, close, originOf, get port() { return state.port; } };
};

// ── app：独立的应用控制面。保持单文件分发；不复用页面 api() 的自动写请求重试。──────────
class AppCliError extends Error { constructor(code) { super(code); this.code = code; } }
const appFail = (code) => { throw new AppCliError(code); };
const APP_CLI_USAGE = [
  "app capabilities | list",
  "app create --name NAME",
  "app validate --manifest FILE",
  "app environment --app ID | save --app ID --manifest FILE --revision N",
  "app prepare --app ID --revision N --request-id ULID",
  "app releases --app ID | release --app ID --release ID",
  "app upload --app ID --release ID --manifest FILE --root DIRECTORY",
  "app submit | cancel-release --app ID --release ID",
  "app deploy --app ID --release ID --generation N --request-id ULID",
  "app deployments --app ID | deployment | cancel-deployment --app ID --deployment ID",
  "app admission --app ID",
  "app stop --app ID --revision N --request-id ULID",
  "app resume --app ID --revision N --request-id ULID",
  "app diagnostics --app ID [--request-id ULID]",
  "app usage --app ID",
  "app archive --app ID --out NEW_FILE [--portable]",
  "app restore --app ID --archive FILE --request-id ULID",
  "所有命令：SPACE_TOKEN/--token，SPACE_BASE/--base；--environment 默认 preview。输出 JSON 原始状态，任务提交不等于发布成功。",
];
function appLocalBytes(path, max, root) {
  let fd;
  try {
    // Opening a FIFO must not block before fstat can reject non-regular input.
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > max) return appFail("app_local_file_limit");
    if (root) {
      const actual = realpathSync(path), rel = relative(root, actual), linked = statSync(actual);
      if (rel === ".." || rel.startsWith("../") || rel.startsWith("..\\") || linked.dev !== info.dev || linked.ino !== info.ino) return appFail("app_file_outside_root");
    }
    const parts = []; let size = 0;
    while (true) {
      const chunk = Buffer.alloc(Math.min(65536, max + 1 - size)), count = readSync(fd, chunk, 0, chunk.length, null);
      if (!count) break;
      size += count; if (size > max) return appFail("app_local_file_limit"); parts.push(chunk.subarray(0, count));
    }
    return Buffer.concat(parts);
  } catch (error) { if (error instanceof AppCliError) throw error; return appFail("app_local_file_unavailable"); }
  finally { if (fd !== undefined) closeSync(fd); }
}
async function appResponseBytes(response, max) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader(); let size = 0; const parts = [];
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength; if (size > max) return appFail("app_response_limit"); parts.push(value);
    }
    return Buffer.concat(parts);
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
export async function runAppPlatformCli(argv, env = process.env) {
  const action = argv[0];
  if (!action || action === "help") return { usage: APP_CLI_USAGE };
  const flags = {}, actions = {
    admission: ["app"], stop: ["app", "revision", "request-id"], resume: ["app", "revision", "request-id"],
    usage: ["app"], diagnostics: ["app"], capabilities: [], list: [], create: ["name"], validate: ["manifest"], environment: ["app"], save: ["app", "manifest", "revision"],
    prepare: ["app", "revision", "request-id"], releases: ["app"], release: ["app", "release"],
    upload: ["app", "release", "manifest", "root"], submit: ["app", "release"], "cancel-release": ["app", "release"],
    deploy: ["app", "release", "generation", "request-id"], deployments: ["app"], deployment: ["app", "deployment"],
    "cancel-deployment": ["app", "deployment"], archive: ["app", "out", "portable"], restore: ["app", "archive", "request-id"],
  };
  if (!Object.hasOwn(actions, action)) return appFail("app_command_invalid");
  const allowed = new Set([...actions[action], ...(action === "diagnostics" ? ["request-id"] : []), "base", "token", "environment"]);
  for (let i = 1; i < argv.length; i++) {
    const flag = argv[i].startsWith("--") ? argv[i].slice(2) : "";
    if (!allowed.has(flag) || Object.hasOwn(flags, flag)) return appFail("app_option_invalid");
    if (flag === "portable") flags[flag] = true;
    else { const value = argv[++i]; if (!value || value.startsWith("--")) return appFail("app_option_invalid"); flags[flag] = value; }
  }
  for (const required of actions[action]) if (required !== "portable" && !flags[required]) return appFail("app_option_missing");
  const loopback = u => ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname);
  let base;
  try { base = new URL(flags.base || env.SPACE_BASE || "https://space.24haowan.com"); } catch { return appFail("app_base_invalid"); }
  if (base.username || base.password || base.pathname !== "/" || base.search || base.hash
    || !(base.protocol === "https:" || base.protocol === "http:" && loopback(base))) return appFail("app_base_invalid");
  const token = flags.token || env.SPACE_TOKEN;
  if (typeof token !== "string" || !token || token.length > 4096 || /[\r\n]/.test(token)) return appFail("app_token_required");
  const environment = flags.environment || "preview";
  if (!["preview", "production"].includes(environment) || ["archive", "restore", "diagnostics", "admission", "stop", "resume", "usage"].includes(action) && environment !== "preview") return appFail("app_environment_invalid");
  const identifier = name => { const value = flags[name]; if (!/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(value)) return appFail("app_id_invalid"); return value; };
  const integer = name => { const v = flags[name]; if (!/^(0|[1-9][0-9]*)$/.test(v) || Number(v) > 2147483646) return appFail("app_revision_invalid"); return Number(v); };
  const parse = bytes => { try { return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)); } catch { return appFail("app_json_invalid"); } };
  const root = "/api/app-platform", scope = flags.app ? `${root}/apps/${identifier("app")}/environments/${environment}` : "";
  // A transport failure may follow a committed mutation. Never silently replay it or invent a new ID.
  const request = async (path, body, method = body === undefined ? "GET" : "POST", max = 2 * 1024 * 1024, extraHeaders = {}) => {
    try {
      const response = await fetch(base.origin + path, { method, redirect: "error", signal: AbortSignal.timeout(["archive", "restore"].includes(action) ? 125000 : 30000),
        headers: { authorization: `Bearer ${token}`, "x-space-cli": String(CLI_VERSION), ...extraHeaders, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body) });
      const bytes = await appResponseBytes(response, response.ok ? max : 65536);
      if (!response.ok) {
        let code; try { code = parse(bytes)?.error?.code; } catch { /* Keep arbitrary HTML/provider errors out of diagnostics. */ }
        return appFail(typeof code === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : `app_http_${response.status}`);
      }
      if (Number(response.headers.get("x-space-cli-min") || 0) > CLI_VERSION) return appFail("app_cli_upgrade_required");
      return bytes;
    } catch (error) { if (error instanceof AppCliError) throw error; return appFail("app_network_unknown"); }
  };
  const json = async (...args) => parse(await request(...args));
  const manifest = () => parse(appLocalBytes(flags.manifest, 262144));
  switch (action) {
    case "capabilities": return json(`${root}/capabilities`);
    case "list": return json(`${root}/apps`);
    case "create": return json(`${root}/apps`, { name: flags.name });
    case "validate": return json(`${root}/validate`, manifest());
    case "environment": return json(scope);
    case "usage": return json(`${scope}/usage`);
    case "admission": return json(`${scope}/admission`);
    case "stop": case "resume": return json(`${scope}/admission`, { request_id: identifier("request-id"), expected_revision: integer("revision"), state: action === "stop" ? "stopped" : "running" });
    case "diagnostics": return json(`${scope}/diagnostics${flags["request-id"] ? `?request_id=${identifier("request-id")}` : ""}`);
    case "save": return json(scope, { expected_revision: integer("revision"), manifest: manifest() }, "PUT");
    case "prepare": return json(`${scope}/releases`, { expected_revision: integer("revision"), request_id: identifier("request-id") });
    case "releases": return json(`${scope}/releases`);
    case "release": return json(`${scope}/releases/${identifier("release")}`);
    case "submit": case "cancel-release": return json(`${scope}/releases/${identifier("release")}/${action === "submit" ? "submit" : "cancel"}`, undefined, "POST");
    case "deploy": return json(`${scope}/deployments`, { release_id: identifier("release"), request_id: identifier("request-id"), expected_generation: integer("generation") });
    case "deployments": return json(`${scope}/deployments`);
    case "deployment": return json(`${scope}/deployments/${identifier("deployment")}`);
    case "cancel-deployment": return json(`${scope}/deployments/${identifier("deployment")}/cancel`, undefined, "POST");
    case "archive": {
      if (existsSync(flags.out)) return appFail("app_output_exists");
      const bytes = await request(`${scope}/${flags.portable ? "archive-bundle" : "archive"}`, undefined, "GET", flags.portable ? 16 * 1024 * 1024 : 32 * 1024 * 1024);
      const archive = parse(bytes);
      if (archive?.format !== (flags.portable ? "space-app-portable/v1" : "space-app-archive/v1")) return appFail("app_response_invalid");
      try { writeFileSync(flags.out, bytes, { flag: "wx", mode: 0o600 }); } catch { return appFail("app_output_unavailable"); }
      return { saved: true, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), offline_archive_available: false };
    }
    case "restore": {
      const bytes = appLocalBytes(flags.archive, 32 * 1024 * 1024), archive = parse(bytes);
      if (archive?.format !== "space-app-archive/v1") return appFail("app_online_archive_required");
      return json(`${scope}/archive-restore`, bytes, "POST", 2 * 1024 * 1024, { "idempotency-key": identifier("request-id") });
    }
    case "upload": {
      const releaseId = identifier("release"), local = manifest();
      const checked = await json(`${root}/validate`, local), saved = await json(`${scope}/releases/${releaseId}`);
      if (!checked.manifest_valid || checked.manifest_sha256 !== saved.release?.manifest_sha256 || saved.release.state !== "awaiting_upload"
        || local.environment !== environment || !Array.isArray(local.files) || !local.files.length || local.files.length > 2000) return appFail("app_release_manifest_mismatch");
      let directory; try { directory = realpathSync(flags.root); if (!statSync(directory).isDirectory()) throw Error(); } catch { return appFail("app_root_invalid"); }
      let total = 0;
      const fileBytes = file => {
        if (typeof file.path !== "string" || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/.test(file.path)
          || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > 50 * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(file.sha256)) return appFail("app_file_invalid");
        let path; try { path = realpathSync(join(directory, file.path)); } catch { return appFail("app_local_file_unavailable"); }
        const rel = relative(directory, path);
        if (rel === ".." || rel.startsWith("../") || rel.startsWith("..\\") || resolve(directory, rel) !== path) return appFail("app_file_outside_root");
        const bytes = appLocalBytes(path, 50 * 1024 * 1024, directory);
        if (bytes.length !== file.size || createHash("sha256").update(bytes).digest("hex") !== file.sha256) return appFail("app_file_mismatch");
        return bytes;
      };
      // Verify the entire local package before requesting any upload capability.
      for (const file of local.files) { total += file.size; if (total > 200 * 1024 * 1024) return appFail("app_local_file_limit"); fileBytes(file); }
      let uploaded = 0, existing = 0;
      for (let start = 0; start < local.files.length; start += 32) {
        const indices = local.files.slice(start, start + 32).map((_, i) => start + i);
        const result = await json(`${scope}/releases/${releaseId}/upload-grants`, { file_indices: indices });
        if (result.release_id !== releaseId || !Array.isArray(result.uploads) || result.uploads.length !== indices.length) return appFail("app_upload_grant_invalid");
        for (let i = 0; i < indices.length; i++) {
          const grant = result.uploads[i], file = local.files[indices[i]];
          if (!grant || grant.file_index !== indices[i] || grant.path !== file.path || grant.size !== file.size || grant.sha256 !== file.sha256
            || grant.method !== "POST" || grant.redirect !== "error" || !(Date.parse(grant.expires_at) > Date.now())
            || !grant.fields || typeof grant.fields !== "object" || Array.isArray(grant.fields)
            || Object.keys(grant.fields).length > 32 || grant.fields["x-oss-forbid-overwrite"] !== "true") return appFail("app_upload_grant_invalid");
          let destination; try { destination = new URL(grant.url); } catch { return appFail("app_upload_grant_invalid"); }
          if (destination.username || destination.password || destination.search || destination.hash || destination.pathname !== "/"
            || !(destination.protocol === "https:" && /^[a-z0-9-]+\.oss-cn-[a-z0-9]+\.aliyuncs\.com$/.test(destination.hostname) && !destination.port
              || loopback(base) && loopback(destination) && destination.protocol === "http:")) return appFail("app_upload_grant_invalid");
          const form = new FormData();
          for (const [key, value] of Object.entries(grant.fields)) {
            if (typeof value !== "string" || value.length > 16384 || key.length > 128 || key === "file") return appFail("app_upload_grant_invalid");
            form.append(key, value);
          }
          form.append("file", new Blob([fileBytes(file)], { type: "application/octet-stream" }), "file");
          try {
            const response = await fetch(destination, { method: "POST", body: form, redirect: "error", signal: AbortSignal.timeout(60000) });
            await response.body?.cancel();
            if (response.status === 409) existing++;
            else if (response.status === 200 || response.status === 201 || response.status === 204) uploaded++;
            else return appFail("app_upload_rejected");
          } catch (error) { if (error instanceof AppCliError) throw error; return appFail("app_upload_unknown"); }
        }
      }
      // Even a 2xx upload is not content verification; only the server's sealer can attest that.
      return { release_id: releaseId, uploaded, already_present_unverified: existing, artifacts_verified: false, deployable: false };
    }
  }
}

// 两边都按真实路径比：Node 加载主模块前会 realpath，`import.meta.url` 是 `/private/tmp/space.mjs`，
// 而 argv[1] 仍是用户敲的 `/tmp/space.mjs`（macOS 上 /tmp 是符号链接）—— 直接比对不上，push / 用法全都静默退出 0。
const realUrl = (p) => { try { return pathToFileURL(realpathSync(p)).href; } catch { return pathToFileURL(p).href; } };
const isMain = !!process.argv[1] && realUrl(process.argv[1]) === realUrl(fileURLToPath(import.meta.url));
const args = isMain ? process.argv.slice(2) : [];
const cmd = args[0];
if (isMain && cmd === "app") {
  const output = (stream, value) => new Promise((resolve, reject) => stream.write(JSON.stringify(value) + "\n", error => error ? reject(error) : resolve()));
  try { await output(process.stdout, await runAppPlatformCli(args.slice(1))); }
  catch (error) { await output(process.stderr, { error: { code: error instanceof AppCliError ? error.code : "app_cli_failed" } }); process.exitCode = 2; }
  process.exit(process.exitCode || 0);
}
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return dflt;
  const v = args[i + 1];
  return v === undefined || v.startsWith("--") ? true : v;
};
const has = (name) => args.includes(`--${name}`);
// 版本标签：`--tag 2026-10-29 [--tag-title "这一期的标题"] [--tag-note "一句说明"]`。打了标签的页面，读者看到最新一期、能翻往期。
const tagArg = () => {
  const name = opt("tag");
  if (name === undefined) return {};
  if (name === true) die("--tag 后面要跟标签名（如 2026-10-29）");
  const title = opt("tag-title"), note = opt("tag-note");
  return { tag: title || note ? { name, ...(title && title !== true ? { title } : {}), ...(note && note !== true ? { note } : {}) } : name };
};
const BASE = (opt("base", process.env.SPACE_BASE || "https://space.24haowan.com")).replace(/\/$/, "");
const TOKEN = opt("token", process.env.SPACE_TOKEN);
const die = (m) => { console.error(`✗ ${m}`); process.exit(1); };
if (isMain && (!cmd || !["push", "publish", "share", "downloads", "pull", "export", "import", "verify", "view", "unpack", "data", "serve", "quick", "watch"].includes(cmd))) die("用法：space-cli.mjs push|publish|downloads|share|pull|export|import|verify|view|unpack|data|serve|quick|watch|app …（见文件头）");
if (isMain && !TOKEN && !["serve", "quick", "verify", "view", "unpack"].includes(cmd)) die("缺 --token 或 SPACE_TOKEN");

const unknownWrite = (mcpTable = false) => die(mcpTable
  ? "mcp_table_unknown：未确认写入结果。先重新读取并核对修订号与数据，勿直接重试。"
  : "write_unknown：未确认写入结果。先核对页面版本、分享链接、下载配置或表数据，勿直接重试。");
// v15（看板专版 A1）：`raw` = 请求体直接是这些字节（文件直传建表），不包 JSON。
// soft = 这些状态码不退出，原样回 { _error, _status }（push 的 409 conflict 要自己说清楚怎么办）。
const api = async (path, body, method = body === undefined ? "GET" : "POST", raw, rawHeaders, { preview = false, mcpTable = false, soft = [] } = {}) => {
  // 不能从断线判定服务端是否已提交。只有读取和下载配置预览可以自动重发。
  const retry = method === "GET" || preview;
  let r;
  for (let attempt = 1; ; attempt++) {
    try { r = await fetch(`${BASE}${path}`, { method, redirect: retry ? "follow" : "error", headers: { authorization: `Bearer ${TOKEN}`, "x-space-cli": String(CLI_VERSION), ...(raw ? { "content-type": "application/octet-stream", ...(rawHeaders || {}) } : body === undefined ? {} : { "content-type": "application/json" }) }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }); break; }
    catch (e) {
      if (!retry) unknownWrite(mcpTable);
      if (attempt >= 3) die(`${path} 网络失败（3 次）：${e.message}${e.cause ? ` (${e.cause.code || e.cause.message})` : ""}`);
      await new Promise((res) => setTimeout(res, 800 * attempt));
    }
  }
  if (!retry && r.status >= 500) unknownWrite(mcpTable);
  const min = Number(r.headers.get("x-space-cli-min") || 0);
  const latest = Number(r.headers.get("x-space-cli-latest") || 0);
  if (min > CLI_VERSION) die(`上传助手版本过旧（v${CLI_VERSION} < 服务端最低 v${min}），先更新：curl -sSO ${BASE}/cli/space.mjs`);
  if (latest > CLI_VERSION && !versionWarned) { versionWarned = true; console.error(`⚠ 上传助手有新版 v${latest}（当前 v${CLI_VERSION}）：curl -sSO ${BASE}/cli/space.mjs 更新`); }
  const j = await r.json().catch(() => null);
  if (!retry && r.ok && (!j || typeof j !== "object" || Array.isArray(j) || !Object.keys(j).length)) unknownWrite(mcpTable);
  if (!r.ok && soft.includes(r.status)) return { _error: j?.error || {}, _status: r.status };
  if (!r.ok) {
    const e = j?.error || {};
    console.error(`✗ ${e.code || r.status}: ${e.message || ""}${e.fix ? `\n  修法：${e.fix}` : ""}`);
    for (const i of e.issues || []) console.error(`  - [${i.code}] ${i.file || ""}${i.line ? `:${i.line}` : ""} ${i.message}${i.fix ? ` → ${i.fix}` : ""}`);
    process.exit(2);
  }
  return j ?? {};
};

/** 2026-12-06：整表替换回执里的体检提示与「上一版」（服务端只提示不拦；导错了用 REST restore 或 MCP set_data restore=true 回退）。 */
const dataReplaceNote = (r) => (r.warnings?.length ? `\n⚠ 请确认这次替换：\n${r.warnings.map((w) => `  - ${w.message}${w.fix ? `（${w.fix}）` : ""}`).join("\n")}` : "")
  + (r.previous ? `\n  上一版（revision ${r.previous.revision} · ${r.previous.row_count} 行）还留着，导错了可回退：POST /api/proposals/<id>/data/${r.table}/restore?revision=${r.revision}` : "");

// 只接收整表 JSON。MCP 的查询结果也可能恰好包含相同行数，但筛选、投影或聚合不能当底表。
const pushMcpTable = async (file, proposal, table, rev) => {
  const reject = reason => die(`mcp_table_invalid：${reason}。请用 get_data 或 get_page(action=data) 重新取完整 JSON，大表用 data pull --json。`);
  const revision = Number(rev);
  if (!file || file.startsWith("--") || typeof table !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(table)
    || typeof rev !== "string" || !/^[1-9]\d*$/.test(rev) || !Number.isSafeInteger(revision)) {
    die("mcp_table_args：data push-mcp <result.json> --proposal <id> --table <name> --revision <原修订号>");
  }
  let input;
  try { input = JSON.parse(readFileSync(file, "utf8")); }
  catch { reject("无法读取 JSON 文件"); }
  const result = input?.result ?? input;
  const data = result?.structuredContent ?? result;
  if (input?.error || result?.error || result?.isError || !data || typeof data !== "object" || data.error || data.isError) reject("不能导入错误回执");
  if (data.proposal_id !== proposal || data.table !== table || data.revision !== revision) reject("页面、表或修订号与回执不符");
  const { columns, rows, row_count, data_revision } = data;
  if (!Number.isSafeInteger(data_revision) || data_revision < 0) reject("缺少有效的页面数据修订号 data_revision");
  if (data.truncated || "rows_returned" in data || "total" in data || "csv" in data || !Array.isArray(rows) || rows.length !== row_count)
    reject("收到样本、查询、CSV 或不完整数据");
  if (!Array.isArray(columns) || !columns.length || columns.some(c => typeof c !== "string") || new Set(columns).size !== columns.length
    || rows.some(row => !row || typeof row !== "object" || Array.isArray(row) || Object.keys(row).length !== columns.length
      || columns.some(c => !Object.hasOwn(row, c)))) reject("行和列不匹配");

  const base = `/api/proposals/${encodeURIComponent(proposal)}/data`;
  const list = await api(base);
  if (list.data_revision !== data_revision) reject("页面数据已变化，请核对是否重建过同名表");
  const current = list.tables?.find(t => t.table === table);
  if (list.proposal_id !== proposal || !current || current.revision !== revision || current.row_count !== row_count
    || JSON.stringify(current.columns) !== JSON.stringify(columns)) reject("当前表已变化或表结构不匹配");
  // 只送回底表值。读者提交、写回开关、成员权限和其他回执字段都不参与写入。
  const saved = await api(`${base}/${table}`, { revision, columns, rows, snapshot_data_revision: data_revision }, "PUT", undefined, undefined, { mcpTable: true });
  if (saved.table !== table || saved.revision !== revision + 1 || saved.row_count !== row_count)
    die("mcp_table_unknown：写入回执与预期不符，请重新读取核对，勿直接重试。");
  console.log(`✓ 表 ${table} 已更新，revision ${saved.revision} · ${saved.row_count} 行${dataReplaceNote(saved)}`);
};

/**
 * 包里的符号链接能不能当一个普通文件带上：只有「指向包里另一个会上传的普通文件」可以（上传的是它的内容）。其余回原因 ——
 * 跟着走就把包外的东西（`l -> ~/.ssh`）、`.space/` 里的本地状态、或只该按身份出的表文件当成页面文件了。
 */
const walkLinkProblem = (realRoot, abs) => {
  let real, st;
  try { real = realpathSync(abs); st = statSync(real); } catch { return { dir: false, why: "指向的东西不存在" }; }
  const rel = relative(realRoot, real);
  if (!rel || rel.split(/[\\/]/)[0] === ".." || /^(?:[\\/]|[a-zA-Z]:)/.test(rel)) return { dir: st.isDirectory(), why: `指向包外的 ${real}` };
  if (st.isDirectory()) return { dir: true, why: "指向一个目录" };
  const segs = rel.split(/[\\/]/);
  if (segs.some((x) => x.startsWith(".") || x === "node_modules")) return { dir: false, why: `指向不上传的 ${segs.join("/")}` };
  if (segs.length === 2 && segs[0].toLowerCase() === "_data" && /^[a-z][a-z0-9_]{0,63}\.json$/i.test(segs[1])) return { dir: false, why: `指向表文件 ${segs.join("/")}（表只按读者身份出，不当普通文件）` };
  return st.isFile() ? null : { dir: false, why: "指向的不是普通文件" };
};
/**
 * 包里会上传的文件。符号链接不跟着走：指向包里普通文件的当文件带上，其余的不带、记进 `links`（push / quick 据此拒绝，serve 不出它）。
 * `dirs` 收走过的每个目录与它当时的 mtime（serve 的兜底查找拿它判断这份清单还新不新）。
 */
const walk = (root, { links, dirs } = {}) => {
  const st = statSync(root);
  if (st.isFile()) return [{ abs: root, rel: basename(root) }];
  const out = [];
  let realRoot = null;
  const rec = (dir) => {
    if (dirs) dirs.push([dir, statSync(dir).mtimeMs]);
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith(".") || ent.name === "node_modules") continue;
      // 没有扩展名的（LICENSE、README）与 .map 平台不收；跳过而不是让整个 push 被 ext_not_allowed 打死
      const skipped = !extname(ent.name) || /\.map$/i.test(ent.name);
      if (ent.isFile() && skipped) continue;
      const abs = join(dir, ent.name);
      const rel = relative(root, abs).split("\\").join("/");
      if (ent.isSymbolicLink()) {
        const bad = walkLinkProblem(realRoot ??= realpathSync(root), abs);
        if (!bad) { if (!skipped) out.push({ abs, rel }); }
        else if (bad.dir || !skipped) links?.push({ rel, why: bad.why });
        continue;
      }
      if (ent.isDirectory()) rec(abs);
      else out.push({ abs, rel });
    }
  };
  rec(root);
  return out;
};
/** push / quick 用的 walk：包里有带不上去的符号链接就停下说清楚，不悄悄漏掉、更不跟着链接把包外的文件传上去。 */
const walkForUpload = (target) => {
  const links = [];
  const out = walk(target, { links });
  if (links.length) {
    die(`symlink_not_uploaded：包里有 ${links.length} 个符号链接不能上传 —— ${links.slice(0, 5).map((l) => `${l.rel}（${l.why}）`).join("；")}${links.length > 5 ? " …" : ""}。`
      + "线上的包里只有普通文件：把它换成真文件（复制进来）或删掉再发；指向包里另一个普通文件的链接会按文件内容上传。");
  }
  return out;
};

const MIME = { pdf: "application/pdf", html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", glb: "model/gltf-binary", gltf: "model/gltf+json", fbx: "application/octet-stream", bin: "application/octet-stream", wasm: "application/wasm", bcmap: "application/octet-stream", pfb: "application/octet-stream", webmanifest: "application/manifest+json", jsx: "text/javascript; charset=utf-8", ico: "image/x-icon", csv: "text/csv; charset=utf-8", xml: "application/xml", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg" };
const mimeOf = (p) => MIME[extname(p).slice(1).toLowerCase()] || "application/octet-stream";

// ── quick：不登录发一份。POST /quick（JSON 形态）→ /u/<票> 的五个写口（与上传网页同一套）→ share。不要 token。
//    规则与网页、/mcp/quick 同一套（常量在 src/upload/guest.ts）：每来源每小时 3 份、分享后 7 天失效、读者 50 台；撞到就只给一个出口：认领链接。
const anon = async (path, init = {}) => {
  let r;
  for (let attempt = 1; ; attempt++) {
    try { r = await fetch(path.startsWith("http") ? path : `${BASE}${path}`, { ...init, headers: { accept: "application/json", "x-space-cli": String(CLI_VERSION), "user-agent": `space-cli/${CLI_VERSION}`, ...(init.headers || {}) } }); break; }
    catch (e) { if (attempt >= 3) die(`${path} 网络失败（3 次）：${e.message}${e.cause ? ` (${e.cause.code || e.cause.message})` : ""}`); await new Promise((res) => setTimeout(res, 800 * attempt)); }
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = j.error || {};
    console.error(`✗ ${e.code || r.status}: ${e.message || ""}${e.fix ? `\n  修法：${e.fix}` : ""}`);
    for (const i of e.issues || []) console.error(`  - [${i.code}] ${i.file || ""}${i.line ? `:${i.line}` : ""} ${i.message}${i.fix ? ` → ${i.fix}` : ""}`);
    if (e.code === "guest_rate_limited" || e.code === "guest_capacity") console.error(`  撞到了不登录发布的次数上限。要继续发 → 登录接入：${BASE}/start`);
    process.exit(2);
  }
  return j;
};
const QUICK_ENTRY_RE = /\.(html?|md|pdf|pptx|png|jpe?g|webp)$/i, QUICK_ASSET_RE = /\.(css|js|mjs|json|svg|txt|csv)$/i;
const quickKeepLine = (claimUrl) => `不登录发的 · 7 天后失效 · 读者 50 台上限 —— 要保留 / 要更多读者 → 登录保留（链接不变）：${claimUrl}`;
const printQuickStatus = (s) => {
  console.log(`✓ 「${s.title}」状态：${s.status} · 读者 ${s.readers} / ${s.reader_cap} 台 · 还有 ${s.days_left} 天失效${s.reader_cap_reached ? " · 已到上限" : ""}`);
  if (s.share_url) console.log(`分享：${s.share_url}`);
  else if (s.preview_url) console.log(`预览：${s.preview_url}\n→ 看过预览、确认后：node space.mjs quick ${s.manage_url} --share`);
  else console.log("→ 还在审核；稍后再查同一条命令");
  console.log(`管理：${s.manage_url}`);
  console.log(quickKeepLine(s.claim_url));
};
if (isMain && cmd === "quick") {
  const target = args[1];
  if (!target || target.startsWith("--")) die("quick 需要一个文件 / 目录路径，或一条 /quick/m/… 管理链接");
  if (/\/quick\/m\//.test(target)) {
    // 第二种形态：查状态 / 补分享。
    const manage = target.startsWith("http") ? target : `${BASE}${target}`;
    const s = has("share") ? await (async () => { await anon(`${manage}/share`, { method: "POST" }); return anon(manage); })() : await anon(manage);
    printQuickStatus(s);
    process.exit(0);
  }
  if (!existsSync(target)) die(`找不到 ${target}`);
  const raw = walkForUpload(target).map((f) => ({ rel: f.rel, buf: readFileSync(f.abs) }));
  if (!raw.length) die("没有文件");
  if (raw.length > 50) die(`不登录发布每次最多 50 个文件（现在 ${raw.length} 个）；更多文件请登录后用 push`);
  const total = raw.reduce((n, f) => n + f.buf.length, 0);
  if (total > 20 * 1048576) die(`不登录发布每次最多 20 MB（现在 ${(total / 1048576).toFixed(1)} MB）；更大的包请登录后用 push`);
  for (const f of raw) {
    if (!f.buf.length) die(`空文件：${f.rel}`);
    if (!QUICK_ENTRY_RE.test(f.rel) && !QUICK_ASSET_RE.test(f.rel)) die(`不登录发布不收这种文件：${f.rel}（只收 HTML / Markdown / PDF / PPTX / 图片，以及 HTML 小包里的 css / js / json / svg / txt / csv）`);
  }
  const only = (re) => { const m = raw.filter((f) => re.test(f.rel)); return m.length === 1 ? m[0].rel : undefined; };
  const entry = (raw.length === 1 ? raw[0].rel : undefined) || raw.find((f) => f.rel === "index.html")?.rel || only(/\.html?$/i) || only(/\.md$/i) || only(/\.pdf$/i) || only(/\.pptx$/i);
  if (!entry || !QUICK_ENTRY_RE.test(entry)) die("推断不出入口（单个文件、目录里有 index.html、或目录里只有一份 HTML / MD / PDF / PPTX）");
  let title = opt("title");
  if (!title || title === true) {
    const head = raw.find((f) => f.rel === entry).buf.toString("utf8").slice(0, 8000);
    const strip = (s) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (/\.md$/i.test(entry)) title = /^#\s+(.+?)\s*$/m.exec(head)?.[1];
    else if (/\.html?$/i.test(entry)) title = strip(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? "") || strip(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(head)?.[1] ?? "") || undefined;
    title = (title || "").trim().slice(0, 120) || basename(entry).replace(/\.[^.]+$/, "");
  }
  console.log(`→ ${raw.length} 个文件，${(total / 1048576).toFixed(1)} MB，入口 ${entry}，标题「${title}」`);
  const started = await anon("/quick", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `title=${encodeURIComponent(title)}` });
  const base = new URL(started.uploadUrl).pathname; // /u/<票>
  const declared = await anon(`${base}/files`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ files: raw.map((f) => ({ path: f.rel, size: f.buf.length, sha256: createHash("sha256").update(f.buf).digest("hex") })) }) });
  const PART = Number(declared.partBytes) || 4 * 1024 * 1024;
  for (const f of raw) {
    const st = await anon(`${base}/start`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: f.rel }) });
    const parts = [];
    for (let n = 1, off = 0; off < f.buf.length; n++, off += PART) {
      const chunk = f.buf.subarray(off, Math.min(off + PART, f.buf.length));
      const r = await anon(`${base}/part?path=${encodeURIComponent(f.rel)}&upload=${encodeURIComponent(st.uploadId)}&n=${n}`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: chunk });
      parts.push({ number: n, etag: r.etag });
    }
    await anon(`${base}/complete`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: f.rel, uploadId: st.uploadId, parts }) });
    console.log(`→ ${f.rel} 已传（${(f.buf.length / 1024).toFixed(0)} KB）`);
  }
  const fin = await anon(`${base}/finalize`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entry }) });
  const manageUrl = `${BASE}${fin.manageUrl}`;
  console.log(`✓ 已上传，状态：${fin.status}`);
  if (fin.previewUrl) console.log(`预览：${fin.previewUrl}`);
  if (fin.status === "published" && !has("no-share")) {
    const s = await anon(`${fin.manageUrl}/share`, { method: "POST" });
    console.log(`分享（发到微信）：${s.share_url}\n失效：${s.expires_at}`);
  } else if (fin.status === "published") console.log(`→ 已过审但未分享（--no-share）；确认后：node space.mjs quick ${manageUrl} --share`);
  else console.log(`→ 还在审核（${fin.status}）；稍后：node space.mjs quick ${manageUrl}${fin.retryRequired ? "（审核服务暂时不可用，打开管理链接点「重试审核」）" : " --share"}`);
  console.log(`管理：${manageUrl}`);
  console.log(quickKeepLine(manageUrl));
  process.exit(0);
}

if (isMain && cmd === "push") {
  const target = args[1];
  if (!target || target.startsWith("--")) die("push 需要一个目录、PDF 或 PPTX 路径");
  const proposal = opt("proposal");
  if (!proposal || proposal === true) die("缺 --proposal <id>");
  const configFiles = new Set([opt("manifest"), opt("downloads")].filter((p) => typeof p === "string").map((p) => resolve(p)));
  // 没传 --manifest ⇒ 包根的 manifest.json（认得出是活页 manifest 时）就是这一版的 manifest，且不作为文件上传。
  let pkgManifest = null;
  const mOpt = opt("manifest");
  if ((!mOpt || mOpt === true) && existsSync(target) && statSync(target).isDirectory() && existsSync(join(target, PACKAGE_MANIFEST))) {
    const mAbs = join(target, PACKAGE_MANIFEST);
    let parsed = null;
    try { parsed = JSON.parse(readFileSync(mAbs, "utf8")); } catch (e) { die(`包根 ${PACKAGE_MANIFEST} 不是合法 JSON：${e.message}（要当普通文件传就改个名字）`); }
    pkgManifest = asPackageManifest(parsed);
    if (pkgManifest) { configFiles.add(resolve(mAbs)); console.log(`→ 使用包根 ${PACKAGE_MANIFEST} 作 manifest（不上传这个文件）${pkgManifest.images ? `，images: ${JSON.stringify(pkgManifest.images)}` : ""}`); }
    else console.log(`→ 包根 ${PACKAGE_MANIFEST} 看着不是活页 manifest（像 PWA 清单），当普通文件上传；要指定 manifest 用 --manifest`);
  }
  let raw = walkForUpload(target).filter((f) => !configFiles.has(resolve(f.abs))).map((f) => ({ rel: f.rel, abs: f.abs, buf: readFileSync(f.abs) }));
  // 讲稿剥离（每次 push 都做）：包里不留 `data-speaker-notes`，讲稿进 manifest.notes[]。
  // 必须在算 sha256 之前做 —— 上传的字节就是剥过的那份。
  const notesByFile = new Map();
  raw = raw.map((f) => {
    if (!/\.html?$/i.test(f.rel)) return f;
    const r = extractSpeakerNotes(f.buf.toString("utf8"));
    if (!r.notes.length) return f;                       // 没有讲稿 ⇒ 字节一个不动（sha256 不变）
    notesByFile.set(f.rel, r.notes);
    return { ...f, buf: Buffer.from(r.html) };
  });
  const files = raw.map((f) => ({ path: f.rel, size: f.buf.length, sha256: createHash("sha256").update(f.buf).digest("hex"), mime: mimeOf(f.rel), buf: f.buf }));
  if (!files.length) die("没有文件");
  let manifest;
  const mPath = opt("manifest");
  if (mPath && mPath !== true) manifest = JSON.parse(readFileSync(mPath, "utf8"));
  else {
    // 入口推断：单个 PDF / PPTX 文件；目录里的 index.html；否则目录里唯一的 PDF 或 PPTX（PPTX 可作入口，后台转逐页图）
    const only = (re) => { const m = files.filter((f) => re.test(f.path)); return m.length === 1 ? m[0].path : undefined; };
    const entry = (typeof pkgManifest?.entry === "string" ? pkgManifest.entry : undefined) || (files.length === 1 && /\.(pdf|pptx|md)$/i.test(files[0].path) ? files[0].path : undefined) || files.find((f) => f.path === "index.html")?.path || only(/\.pdf$/i) || only(/\.pptx$/i) || only(/\.md$/i);
    if (!entry) die("推断不出入口（单个 PDF / PPTX / Markdown、目录里有 index.html、或目录里只有一份 PDF / PPTX / MD）；用 --manifest 指定");
    let title = typeof pkgManifest?.title === "string" ? pkgManifest.title : opt("title");
    if (!title || title === true) {
      // 标题从**入口内容**里取，目录名只是最后的兜底。
      // 以前这里一上来就是 `basename(target)`，于是客户在微信里收到的卡片标题是
      // `upload_3999` / `_push_0918` / `_report.pdf` 这种。
      // 作者给的 `--title` 仍然最高；服务端那边 `proposal.title` 也排在 manifest.title 前面，
      // 两道都兜不住时才会看到目录名。
      const head = (() => {
        try { return (files.find((f) => f.path === entry)?.buf ?? readFileSync(files.length === 1 ? target : join(target, entry))).toString("utf8").slice(0, 8000); }
        catch { return ""; }
      })();
      if (/\.md$/i.test(entry)) title = /^#\s+(.+?)\s*$/m.exec(head)?.[1];
      else if (/\.html?$/i.test(entry)) {
        const strip = (s) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
        // <title> 优先：作者写在那儿的就是给浏览器标签页和分享卡看的。其次首个 <h1>。
        title = strip(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? "") || strip(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(head)?.[1] ?? "") || undefined;
      }
      title = (title || "").trim().slice(0, 200) || basename(target);
      if (title === basename(target)) console.log(`→ 没能从 ${entry} 里读到标题，暂用目录名「${title}」作包标题；卡片标题会优先用方案自己的名字，要指定就加 --title "…"`);
      else console.log(`→ 包标题取自 ${entry}：「${title}」`);
    }
    // No extension-based selection: server inherits explicit previous settings or starts empty.
    // 包根 manifest 缺 entry / title 时只补缺的那两项，别的键（images / share / reader …）原样带上。
    manifest = pkgManifest ? { ...pkgManifest, title, entry } : { title, entry };
  }
  const downloadPath = opt("downloads");
  if (downloadPath === true) die("--downloads 需要下载配置 JSON 文件路径");
  if (downloadPath) manifest.downloads = JSON.parse(readFileSync(downloadPath, "utf8"));
  // 讲稿挂进 manifest：只取**入口那份**的。别的 HTML 里的照样剥掉（不能泄露），
  // 但**说出来**而不是静默丢 —— 一份包只有一条 notes[]，讲的人只看得到入口那份的。
  if (notesByFile.size) {
    const entryNotes = notesByFile.get(manifest.entry);
    if (manifest.notes && manifest.notes.length) {
      console.log(`→ manifest 自带 notes[] ${manifest.notes.length} 条，以它为准（包里剥出的 ${entryNotes ? entryNotes.length : 0} 条不叠加）`);
    } else if (entryNotes) {
      manifest.notes = entryNotes;
      console.log(`→ 讲解提示 ${entryNotes.length} 条已从包里剥出，进 manifest（客户侧拿不到）`);
    }
    for (const [rel, n] of notesByFile) {
      if (rel === manifest.entry) continue;
      console.warn(`  ! ${rel} 里的 ${n.length} 条讲解提示已剥掉但**没有进 manifest** —— 一份方案只有入口那份的讲稿会显示给讲解人`);
    }
  }
  console.log(`→ ${files.length} 个文件，${(files.reduce((a, f) => a + f.size, 0) / 1048576).toFixed(1)} MB，入口 ${manifest.entry}`);
  // reuse：与本页面已发布版本内容相同的文件由服务端在桶内复制，不再重传（只回变了的文件的 PUT 地址）。旧服务端忽略这个字段。
  // 底稿（v20）：目录上次 pull / push 的是这一页的哪一版 ⇒ 作 base_version；--force = 不比，照以前直接发。
  const baseDir = statSync(target).isDirectory() ? target : null;
  const baseState = baseDir ? readBaseState(baseDir) : null;
  let baseVersion = baseState && baseState.proposal === proposal && !has("force") ? baseState.version_id : undefined;
  if (baseVersion) console.log(`→ 以第 ${baseState.seq ?? "?"} 版为底（${BASE_STATE_FILE} 记的上次 pull / push）；线上已有更新的版本就不发（--force 不比）`);
  else if (baseState && baseState.proposal !== proposal) console.log(`→ ${BASE_STATE_FILE} 记的是另一页（${baseState.proposal}），这次不比对线上版本`);
  const sessBody = { proposal_id: proposal, files: files.map(({ path, size, sha256, mime }) => ({ path, size, sha256, mime })), note: opt("note") === true ? undefined : opt("note"), reuse: true };
  let sess = await api("/api/uploads", { ...sessBody, base_version: baseVersion }, "POST", undefined, undefined, { soft: [409] });
  // 最新一版就是这个目录上一次没传完的那一版（断网 / 转换超时）⇒ 是自己，以它为底再来一次。
  if (sess._status === 409 && sess._error?.code === "conflict" && baseState?.pending && sess._error.detail?.latest?.id === baseState.pending) {
    sess = await api("/api/uploads", { ...sessBody, base_version: baseState.pending }, "POST", undefined, undefined, { soft: [409] });
  }
  if (sess._status === 409) {
    const e = sess._error || {};
    const latest = e.detail?.latest;
    if (e.code !== "conflict" || !latest) { console.error(`✗ ${e.code || 409}: ${e.message || ""}${e.fix ? `\n  修法：${e.fix}` : ""}`); process.exit(2); }
    const STATUS = { published: "已上线", review: "人工复核中", moderating: "审核中", converting: "转换中", validating: "校验中", uploading: "正在上传", preview_ready: "待发布" };
    console.error(`✗ conflict：这一页在这个目录上次 pull / push（第 ${baseState?.seq ?? "?"} 版）之后，有人发了新版本 —— 最新是第 ${latest.n} 版（${STATUS[latest.status] ?? latest.status}，version_id: ${latest.id}）。`
      + `\n  照这个目录发会把那一版的改动盖掉，这次什么都没发。`
      + `\n  修法：先把最新一版取回到一个空目录：node space-cli.mjs pull --proposal ${proposal} --out <新目录>${latest.status === "published" ? "" : ` --version ${latest.id}`}`
      + `\n        把你的改动在那份上重做一遍，再从那个目录 push。`
      + `\n  确认就是要用这个目录盖掉最新一版：同一条命令加 --force`);
    process.exit(3);
  }
  if (!sess.version_id || !Array.isArray(sess.uploads)) unknownWrite();
  // 记下「这一版还在路上」：传到一半断了，下次 push 认得出最新那一版是自己（只在已经有底稿时记 —— 没底稿的目录照以前不比）。
  if (baseDir && baseState && baseState.proposal === proposal) writeBaseState(baseDir, { ...baseState, pending: sess.version_id });
  const delivery = await api(`/api/uploads/${sess.version_id}/downloads-preview`, { manifest }, "POST", undefined, undefined, { preview: true });
  console.log(`→ 下载材料：${delivery.config.enabled ? "开启" : "关闭"}${delivery.inherited ? "（沿用当前版配置）" : ""}`);
  const selected = [delivery.config.source, ...delivery.config.attachments].filter(Boolean);
  if (!selected.length) console.log("  未选择下载材料；可用 --downloads <配置.json> 或在后台配置。");
  for (const item of selected) console.log(`  ${item === delivery.config.source ? "正文" : "附件"} · ${item.label} → ${item.path}${item.showFilename ? "（展示原文件名）" : ""}`);
  for (const [k, label] of Object.entries({ added: "新增", removed: "移除", replaced: "文件已替换", missing: "缺失", metadata: "展示信息调整" })) {
    for (const path of delivery.diff[k]) console.log(`  ${label}：${path}`);
  }
  if (delivery.diff.reordered) console.log("  材料顺序已调整");
  if (delivery.diff.enabledChanged) console.log("  下载开关已调整");
  if (delivery.issues.length) die(delivery.issues.map((i) => `${i.file}: ${i.message}`).join("\n"));
  const reusedN = Array.isArray(sess.reused) ? sess.reused.length : 0;
  console.log(`→ 版本 ${sess.version_id}（第 ${sess.seq} 版），直传 ${sess.uploads.length} 个文件${reusedN ? `（${reusedN} 个与已发布版本相同，服务端直接复用）` : ""}…`);
  const byPath = new Map(files.map((f) => [f.path, f]));
  let done = 0;
  const queue = [...sess.uploads];
  const worker = async () => {
    for (let u = queue.shift(); u; u = queue.shift()) {
      const f = byPath.get(u.path);
      // 直传对象存储：网络抖动（fetch failed / 5xx）重试 3 次，指数退避；4xx 不重试
      let r = null, lastErr = "";
      for (let attempt = 1; attempt <= 3; attempt++) {
        try { r = await fetch(u.putUrl, { method: "PUT", headers: { "content-type": u.mime }, body: f.buf }); } catch (e) { lastErr = `${e.message}${e.cause ? ` (${e.cause.code || e.cause.message})` : ""}`; r = null; }
        if (r && (r.ok || (r.status >= 400 && r.status < 500))) break;
        if (r) lastErr = `${r.status}`;
        await new Promise((res) => setTimeout(res, 800 * attempt));
      }
      if (!r) die(`PUT ${u.path} 网络失败（3 次）：${lastErr}`);
      if (!r.ok) die(`PUT ${u.path} 失败 ${r.status}: ${(await r.text()).slice(0, 200)}`);
      done += 1;
      if (done % 20 === 0 || done === sess.uploads.length) console.log(`  ${done}/${sess.uploads.length}`);
    }
  };
  // 并发 12（原 6）：跨境（美国 → 深圳）单连接只有几十 KB/s，总吞吐随连接数近线性增长（实测 6 → 12 约 2.5 倍）。
  await Promise.all(Array.from({ length: Math.min(12, sess.uploads.length) }, worker));
  let fin = await api(`/api/uploads/${sess.version_id}/finalize`, { manifest, hold: has("hold"), quiet: has("quiet") || undefined, download_basis: delivery.basis, ...tagArg() });
  if (fin.version_id !== sess.version_id || !fin.status) unknownWrite();
  if (fin.status === "converting") {
    // PDF / PPTX 入口：后台转逐页图（通常 1–3 分钟），完成后自动审核。这里轮询到落定为止（最多 10 分钟）。
    process.stdout.write("→ 校验通过，正在转换为逐页图");
    // 转换完成后紧接着是审核（moderating，通常几秒到一分钟）：再多等最多 2 分钟，别把过渡态当结论打印出来。
    const t0 = Date.now();
    let tConv = 0;
    while (Date.now() - t0 < 10 * 60_000 && (fin.status === "converting" || (fin.status === "moderating" && tConv && Date.now() - tConv < 2 * 60_000))) {
      await new Promise((r) => setTimeout(r, 10_000));
      process.stdout.write(".");
      const v = await api(`/api/versions/${sess.version_id}`);
      fin = { ...fin, status: v.version.status, issues: v.issues, pages: v.version.pages };
      if (fin.status !== "converting" && !tConv) tConv = Date.now();
    }
    console.log("");
    if (fin.status === "converting") die("转换超过 10 分钟仍未完成：稍后 `GET /api/versions/<id>` 再查；PDF 入口可再 push 一次改走直接展示");
    if (fin.status === "draft") { console.error("✗ 转换失败："); for (const i of fin.issues || []) console.error(`  - [${i.code}] ${i.message}${i.fix ? ` → ${i.fix}` : ""}`); process.exit(2); }
    if (fin.status === "review") { console.log("  命中内容规则，进入人工复核（复核通过自动生效；在那之前客户仍看旧版）："); for (const i of fin.issues || []) console.log(`  - [${i.code}] ${i.message}`); }
    if (fin.status === "moderating") console.log("  内容审核尚未完成（审核服务可能暂时不可用）：稍后再 push 一次即可，文件不用重传");
    if (fin.pages) console.log(`  ${fin.pages.count} 页页图${fin.pages.fontSubstitutions?.length ? `（字体被替换：${fin.pages.fontSubstitutions.join("、")}）` : ""}`);
  }
  // 「预览」那一行：这条链接会被人顺手转出去，所以它必须自带「能不能免登录打开、能打开多久」。
  //   `preview_expires_at` 有值 = 带票那条（免登录十分钟，private 也打得开）；为 null = 预览台关着时的
  //   退路 `/p/<id>?v=`，那条只有登录的工作区成员打得开，转出去就是一页 403。
  const previewLine = fin.preview_expires_at
    ? `\n  预览（十分钟内有效、免登录，可直接转给对方）：${fin.preview_url}`
    : `\n  预览（只有登录的工作区成员打得开，别直接转出去）：${fin.preview_url}`;
  // JEHB 空白自检：服务端判这一版打开是空白 ⇒ 先没上线（held 那条提示就是原因）。
  const blankHeld = fin.blank?.held ? fin.blank : null;
  // 页面只有工作区成员打得开时 --hold 不暂存，过审直接成为当前版本（不提醒任何人）。服务端回 hold_skipped，照实说。
  const holdSkipped = has("hold") && !!fin.hold_skipped;
  const held = has("hold") && !holdSkipped;
  const holdSkippedLine = holdSkipped ? "\n  注意：这一页现在只有工作区成员能打开，没有要挡的读者，所以 --hold 没有暂存 —— 这一版过审就直接成为当前版本（这次不提醒任何人）。之后再对外分享，读者看到的就是这一版。" : "";
  if (fin.status === "published" && blankHeld && !held) {
    console.log(`⛔ 打开会是空白，已先不发布：客户链接仍是之前的版本。\n  原因：[${blankHeld.code}] ${blankHeld.file}${blankHeld.line ? `:${blankHeld.line}` : ""} ${blankHeld.message}\n  修法：${blankHeld.fix}\n  确认没问题仍要发布：node space-cli.mjs publish --version ${fin.version_id}${previewLine}${fin.manage_url ? `\n  管理：${fin.manage_url}` : ""}\n  version_id: ${fin.version_id}`);
  } else if (fin.status === "published") {
    console.log(held
      ? `✓ 已过审（--hold）：客户链接仍指向旧版。确认后切换：node space-cli.mjs publish --version ${fin.version_id}${previewLine}${fin.manage_url ? `\n  管理：${fin.manage_url}` : ""}`
      : `✓ 已生效（过审自动发布）${fin.active_links ? `，${fin.active_links} 条客户链接已指向本版` : "；固定链接可在管理台或通过 MCP set_visibility 设置访问权限"}${holdSkippedLine}${previewLine}${fin.manage_url ? `\n  管理：${fin.manage_url}` : ""}\n  version_id: ${fin.version_id}`);
  } else {
    console.log(`✓ 校验通过，状态 ${fin.status}${holdSkippedLine}${previewLine}${fin.manage_url ? `\n  管理：${fin.manage_url}` : ""}\n  version_id: ${fin.version_id}`);
  }
  // 发布回执里的提示（不影响发布）：例如正文里有 data-space="form" 但这一页还没 set_form—— 读者点了没反应，得说出来。
  const notesLeft = [...(fin.blank && !blankHeld ? [fin.blank] : []), ...(Array.isArray(fin.compat_notes) ? fin.compat_notes : [])];
  if (notesLeft.length) {
    console.log("  提示（不影响发布）：");
    for (const n of notesLeft) console.log(`  - [${n.code}] ${n.file}${n.line ? `:${n.line}` : ""} ${n.message} → ${n.fix}`);
  }
  // 「数据别打进页面包」（服务端 publish/data-in-package.ts）：包里有大数据文件、或这一页发版太密时的一句提示，不影响发布。
  if (typeof fin.data_in_package_hint === "string" && fin.data_in_package_hint) console.log(`  ${fin.data_in_package_hint}`);
  // 这一版就是这个目录的新底稿（失败的 draft 走不到这里：上面已经退出）。
  if (baseDir) writeBaseState(baseDir, { proposal, version_id: fin.version_id, seq: sess.seq });
} else if (isMain && cmd === "downloads") {
  const version = opt("version");
  if (!version || version === true) die("缺 --version <id>");
  const configPath = opt("config");
  if (configPath === true) die("--config 需要下载配置 JSON 文件路径");
  if (configPath) {
    const revision = opt("revision");
    if (revision === undefined || revision === true || !/^\d+$/.test(String(revision))) die("先用 downloads --version 查看配置，再带 --revision <返回的修订号> 保存，避免覆盖其他修改");
    const r = await api(`/api/versions/${version}/downloads`, { config: JSON.parse(readFileSync(configPath, "utf8")), revision: Number(revision) });
    if (!Number.isSafeInteger(r.revision)) unknownWrite();
    console.log(`✓ 下载材料已保存（revision ${r.revision}）\n${r.manage_url}`);
  } else console.log(JSON.stringify(await api(`/api/versions/${version}/downloads`), null, 2));
} else if (isMain && cmd === "pull") {
  // 原样取回：字节与上传时一致、逐个比 sha256；不走 /v/（会注入 SDK）也不走 /d/（只放行下载设置里的文件）。
  const proposal = opt("proposal"); const out = opt("out"); let vid = opt("version");
  if (!proposal || proposal === true) die("缺 --proposal <id>");
  if (!out || out === true) die("缺 --out <目录>（取回的文件写到这里；必须不存在或是空目录）");
  if (vid === true) die("--version 需要版本 id");
  let current = null;
  if (!vid) {
    const p = ((await api("/api/proposals")).proposals || []).find((x) => x.id === proposal);
    if (!p) die(`找不到方案 ${proposal}（或它不在这把令牌所在的工作区）`);
    if (!p.currentVersionId) die(`方案 ${proposal} 还没有生效版本；用 --version <id> 指定要取的那一版`);
    vid = current = p.currentVersionId;
  }
  const v = await api(`/api/versions/${vid}`);
  if (v.version.proposalId !== proposal) die(`版本 ${vid} 不属于方案 ${proposal}`);
  const dir = resolve(out);
  if (existsSync(dir) && readdirSync(dir).length) die(`${out} 不是空目录 —— 为免覆盖本地改动，换一个目录或先清空`);
  const mOut = resolve(opt("manifest-out") && opt("manifest-out") !== true ? opt("manifest-out") : join(dir, "manifest.json"));
  const files = v.artifacts.filter((a) => a.status === "ok");
  if (files.some((a) => resolve(dir, a.path) === mOut)) die("包里本身就有同名的 manifest.json；用 --manifest-out <包外路径> 另存");
  for (const a of files) {
    if (!a.path || a.path.includes("\\") || a.path.split("/").some((x) => !x || x === "." || x === "..")) die(`服务端返回了不安全的路径：${a.path}`);
    const r = await fetch(`${BASE}/api/versions/${vid}/files/${a.path.split("/").map(encodeURIComponent).join("/")}`, { headers: { authorization: `Bearer ${TOKEN}`, "x-space-cli": String(CLI_VERSION) } }).catch((e) => die(`${a.path} 网络失败：${e.message}`));
    if (!r.ok) { const e = (await r.json().catch(() => ({}))).error || {}; die(`${a.path} 取回失败 ${e.code || r.status}${e.message ? `：${e.message}` : ""}`); }
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length !== a.size) die(`${a.path} 大小不符（${buf.length} ≠ ${a.size}）`);
    if (a.sha256 && createHash("sha256").update(buf).digest("hex") !== a.sha256) die(`${a.path} sha256 与平台记录不符 —— 没写盘，重试一次`);
    mkdirSync(dirname(join(dir, a.path)), { recursive: true });
    writeFileSync(join(dir, a.path), buf);
  }
  // 下载设置有自己的修订号与接口（downloads 命令），不跟 manifest 走：push 时省略 = 沿用当前版。
  const { downloadRevision: _rev, downloads, ...manifest } = v.version.manifest || {};
  mkdirSync(dirname(mOut), { recursive: true });
  writeFileSync(mOut, JSON.stringify(manifest, null, 2) + "\n");
  writeBaseState(dir, { proposal, version_id: vid, seq: v.version.seq });
  const dl = downloads && ((downloads.attachments || []).length || downloads.source) ? `\n  下载设置不写进 manifest，上传时沿用当前版；查看：node space-cli.mjs downloads --version ${vid}` : "";
  console.log(`✓ 取回第 ${v.version.seq} 版${current ? "（当前生效版）" : ""}：${files.length} 个文件 → ${out}\n  manifest → ${relative(process.cwd(), mOut) || mOut}${dl}\n  改完再传：node space-cli.mjs push ${out} --proposal ${proposal} --manifest ${relative(process.cwd(), mOut) || mOut} --hold\n  version_id: ${vid}`);
} else if (isMain && cmd === "export") {
  // 导出归档 .lpz：服务端边打包边下发，这里边收边写盘（先写 <out>.part），收完逐个文件核对 sha256，全对才改名成 <out>。
  // 整个工作区（--workspace）一份归档装不下（服务端回 archive_too_large）⇒ 改成「分份」要（docs/lpz-format.md §13）：
  // parts=1 要第一份，之后带上一份 manifest.scope.part.next 作 after 接着要，写成 <名字>.part01.lpz、<名字>.part02.lpz …
  // 每一份都是一份完整合规的归档。装得下的工作区走的还是原来那一个请求，写成 <out>。中途断了：已经写好的几份留着，按提示加 --after <id> 接着导。
  const proposal = opt("proposal"), folder = opt("folder"), workspace = has("workspace"); const out = opt("out"); const versions = opt("versions");
  if (proposal === true) die("--proposal 需要页面 id");
  if (folder === true) die("--folder 需要文件夹 id");
  if ([proposal, folder, workspace].filter(Boolean).length !== 1) die("导出范围要三选一：--proposal <id> | --folder <id> | --workspace");
  if (versions !== undefined && versions !== "all" && versions !== "current") die("--versions 只能是 all（缺省，每一版都带）或 current（每页只带当前生效版）");
  const dry = has("dry-run");
  if (!dry && (!out || out === true)) die("缺 --out <file.lpz>（归档写到这里；已存在的文件不覆盖）");
  const after = opt("after");
  if (after !== undefined && (after === true || !workspace)) die("--after <页面 id> 只与 --workspace 一起用：分份导出断了之后，从这一页之后接着导（值是上一份的 next，断的时候会提示）");
  // 游标是一个页面 id：只收字母、数字、_、-（与服务端收的一样）。归档里来的 next 也过这一条，才拿去用、才打印进「接着导」的那条命令里。
  const isCursor = (v) => typeof v === "string" && /^[0-9A-Za-z_-]{1,64}$/.test(v);
  if (after !== undefined && !isCursor(after)) die("--after 要填一个页面 id（上一份归档 manifest.json 里的 scope.part.next）");
  // 名额满了（archive_at_capacity）时最多等多久（秒）：--capacity-wait > 环境变量 SPACE_EXPORT_CAPACITY_WAIT_S > 60 分钟。0 = 不等，当场停。
  const capRaw = opt("capacity-wait", process.env.SPACE_EXPORT_CAPACITY_WAIT_S || undefined);
  if (capRaw !== undefined && (capRaw === true || !/^\d{1,6}$/.test(String(capRaw)))) die("--capacity-wait（或环境变量 SPACE_EXPORT_CAPACITY_WAIT_S）要填秒数：服务端同时在导的归档到了上限时最多等这么久，0 = 不等（缺省 3600）");
  const capBudgetMs = (capRaw === undefined ? EXPORT_CAPACITY_WAIT_S : Math.min(86_400, Number(capRaw))) * 1000;
  const q = new URLSearchParams(proposal ? { proposal } : folder ? { folder } : { workspace: "1" });
  if (versions) q.set("versions", versions);
  const mb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.ceil(n / 1024))} KB`);
  const skippedNote = (skipped) => {
    if (!skipped?.length) return "";
    const by = new Map();
    for (const x of skipped) by.set(`${x.kind} · ${x.reason}`, (by.get(`${x.kind} · ${x.reason}`) || 0) + (x.count ?? 1));
    return `\n  没带进归档（只留了登记，原因见 manifest.json 的 skipped）：\n${[...by].map(([k, n]) => `    - ${k} × ${n}`).join("\n")}`;
  };
  if (dry) {
    if (after) q.set("after", after);
    const p = await api(`/api/export?${q}&plan=1`);
    const split = p.part ? `\n  这个工作区一份归档装不下，要分几份导出：上面是${p.part.after ? ` ${p.part.after} 之后的那一份` : "第一份"}；${p.part.next ? `它之后还有 ${p.part.pages_left} 页，至少还要 ${p.part.parts_left_min} 份` : "它是最后一份"}（--out name.lpz 会写成 name.part01.lpz、name.part02.lpz …）` : "";
    console.log(`· 会导出「${p.scope.name}」（${p.scope.kind}，versions=${p.scope.versions}）：${p.estimate.pages} 页 / ${p.estimate.versions} 版 / ${p.estimate.versionFiles} 个版本文件 / ${p.estimate.tables} 张表 / ${p.estimate.readerFiles} 张读者上传的图，约 ${mb(p.estimate.bytes)}${split}${skippedNote(p.skipped)}\n  什么都没下载；去掉 --dry-run 并加 --out <file.lpz> 开始导出`);
    process.exit(0);
  }
  const file = resolve(out), tmp = `${file}.part`;
  if (existsSync(file)) die(`${out} 已存在 —— 换一个文件名，或先把它挪走`);
  const stem = file.toLowerCase().endsWith(".lpz") ? file.slice(0, -4) : file;
  const partFile = (n) => `${stem}.part${String(n).padStart(2, "0")}.lpz`;
  const shown = (f) => relative(process.cwd(), f) || f;
  mkdirSync(dirname(file), { recursive: true });
  // 第几份：接着导（--after）时编号接在目录里已有的 <名字>.partNN.lpz 后面；已有的几份的清单也读进来（只读 manifest.json，不重新核对）：
  // 这一次的要与它们是同一套（读者假名的代号相同），收尾时也要把它们的页数算进去。
  let index = 0;
  /** 上一次（或前几次）已经写好的几份：{ target, manifest }。读不了的不算（收尾时会说核对不了）。 */
  const earlier = [];
  let earlierUnread = 0;
  if (after) {
    const mine = new RegExp(`^${basename(stem).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.part(\\d+)\\.lpz$`, "i");
    for (const f of readdirSync(dirname(file)).sort()) {
      const m = mine.exec(f);
      if (!m) continue;
      index = Math.max(index, Number(m[1]));
      const target = join(dirname(file), f);
      try { const ar = openLpzFile(target); try { if (ar.manifest.scope.part) earlier.push({ target, manifest: ar.manifest }); else earlierUnread++; } finally { ar.close(); } } catch { earlierUnread++; }
    }
  }
  let cursor = after || null;
  /** 分份：--after 一上来就是；整个工作区先按一份要，服务端说一份装不下（archive_too_large）再换成分份。 */
  let parting = !!after;
  const written = [];
  const resume = () => (written.length || after ? `\n  已经写好的几份留着。接着导：同一条命令加 --after ${cursor}` : "");
  /** 这一套的读者假名的代号（manifest.scope.part.readers）：每一份都得是同一个，不然同一位读者在两份里是两个假名，合不成一套。 */
  let readers = earlier.length ? earlier.at(-1).manifest.scope.part.readers ?? null : undefined;
  const tooLargePages = (manifests) => manifests.flatMap((m) => m.skipped.filter((x) => x.kind === "page" && x.reason === "too_large").map((x) => x.page_id));
  const tooLargeNote = (ids) => (ids.length ? `⚠ 有 ${ids.length} 页自己就超过了一份归档的上限，哪一份里都没有（manifest.json skipped 里的 page · too_large）：${ids.slice(0, 20).join("、")}${ids.length > 20 ? " …" : ""}\n  这些页要单独导出：space-cli.mjs export --proposal <id> --versions current --out <file.lpz>（只带当前版；去掉 --versions current 试试能不能每一版都带）` : "");
  const drop = () => { try { rmSync(tmp, { force: true }); } catch { /* 留着也不碍事 */ } };
  // 一份下到一半断了（连不上、流断了、收下来的没过核对）：删掉半截文件，等一等，从同一处（同一个游标）再要一次。
  // 服务端在滚动更新、缩容的时候，正在给这一份的那个进程会被收走 —— 再要一次就落到别的进程上。同一份最多要 3 次。
  const TRIES = 3;
  let broken = 0;
  const again = async (why) => {
    drop();
    if (++broken >= TRIES) return false;
    const wait = broken === 1 ? 1 : 3;
    console.error(`· ${why}：这一份没有留下文件，${wait} 秒后从同一处再要一次（第 ${broken + 1} / ${TRIES} 次）`);
    await new Promise((res) => setTimeout(res, wait * 1000));
    return true;
  };
  // 要一份。429 分三种：
  //   · 一分钟里要得太多（archive_rate_limited）/ 这个工作区正有一份在导（archive_busy）⇒ 按服务端 Retry-After 说的秒数等了再要，最多等 8 回。
  //   · 服务端同时在导的归档到了上限（archive_at_capacity，detail.scope 是 process 还是 instance 都一样）⇒ **排队等名额**，不算进那 8 回：
  //     这不是这一次请求有什么不对，是别的导出还在下载（一份最长 60 分钟），等 8 回（约 4 分钟）就停的话，分份导出导到一半会因为
  //     下一份拿不到名额而断掉。每回按 Retry-After 加一点随机量等（exportCapacityWaitMs），等到名额、或者这一份总共等满 capBudgetMs 为止。
  //     等的时候隔几回说一句，让人（和 Agent）看得出是在排队、不是卡死。服务端不替一次分份导出把名额从头占到尾 —— 每一份各拿各的。
  //   · 这个工作区今天导出的归档到了每日额度（archive_daily_limit）⇒ **不等、不重试**：要等到下一个 UTC 0 点，Retry-After 是几个小时，
  //     隔一会儿再问只会得到同一个回答。原样交回去，由下面照服务端的话说清并以退出码 2 停下（已经写好的几份留着，明天加 --after 接着导）。
  // `soft`：连不上时不直接退出，回 null（错误放在 soft.error 上）：收尾时那一次核对要不到就算了；要一份归档时由调用方决定再试不再试。
  const span = (ms) => (ms < 120_000 ? `${Math.max(1, Math.round(ms / 1000))} 秒` : `${Math.round(ms / 60_000)} 分钟`);
  const ask = async (query, { soft = null } = {}) => {
    let others = 0, queued = 0, waitedMs = 0;
    for (;;) {
      const r = await fetch(`${BASE}/api/export?${query}`, { headers: { authorization: `Bearer ${TOKEN}`, "x-space-cli": String(CLI_VERSION) } }).catch((e) => (soft ? (soft.error = e, null) : die(`导出失败（网络）：${e.message}${resume()}`)));
      if (!r) return null;
      if (r.status !== 429) {
        if (queued && r.ok) console.error(`· 等到名额了（等了 ${span(waitedMs)}）`);
        return r;
      }
      // 只看一眼是哪一种：用副本读，原响应的正文留给调用方。
      const e = (await r.clone().json().catch(() => ({}))).error || {};
      if (e.code === "archive_daily_limit") return r;
      if (e.code !== "archive_at_capacity") {
        if (++others > 8) return r;
        const wait = Math.min(120, Math.max(1, Number(r.headers.get("retry-after")) || 30));
        console.error(`· 服务端让等一等（${e.code || 429}）：${wait} 秒后接着要`);
        await new Promise((res) => setTimeout(res, wait * 1000));
        continue;
      }
      const left = capBudgetMs - waitedMs;
      if (left <= 0) {
        const how = written.length || after ? `已经写好的几份留着，一份都不用重导。过一会儿接着导：同一条命令加 --after ${cursor}` : "这一次什么都没有写下。过一会儿重跑同一条命令";
        console.error(`✗ archive_at_capacity: ${capBudgetMs ? `排队等了 ${span(waitedMs)}，还是没有等到导出的名额` : "服务端同时在导的归档到了上限，没有等（--capacity-wait 0）"}${e.message ? `（${String(e.message).slice(0, 200)}）` : ""}\n  ${how}\n  想多等一会儿：加 --capacity-wait <秒>（这一次最多等 ${span(capBudgetMs)}；缺省 ${EXPORT_CAPACITY_WAIT_S} 秒）`);
        process.exit(2);
      }
      // 最后一回只等到预算用完为止，再问最后一次。
      const wait = Math.min(left, exportCapacityWaitMs(r.headers.get("retry-after")));
      if (!queued) console.error(`· 服务端同时在导的归档到了上限（archive_at_capacity）：排队等名额，约每 ${span(exportCapacityWaitMs(r.headers.get("retry-after"), 0))}问一次，最多等 ${span(capBudgetMs)}（--capacity-wait <秒> 可改）`);
      else if (queued % 4 === 0) console.error(`· 还在排队等导出的名额：已经等了 ${span(waitedMs)}（最多等 ${span(capBudgetMs)}）`);
      queued++;
      await new Promise((res) => setTimeout(res, wait));
      waitedMs += wait;
    }
  };
  for (;;) {
    const query = new URLSearchParams(q);
    if (parting) query.set("parts", "1");
    if (cursor) query.set("after", cursor);
    const net = {};
    const r = await ask(query, { soft: net });
    if (!r) {
      if (await again(`连不上（${net.error?.message || "网络"}）`)) continue;
      die(`导出失败（网络）：${net.error?.message || ""}。试了 ${TRIES} 次${resume()}`);
    }
    if (!r.ok) {
      const e = (await r.json().catch(() => ({}))).error || {};
      if (workspace && !parting && e.code === "archive_too_large") {
        // 要写的是 <名字>.part01.lpz …：第一份的名字已经被占着就现在停，不等把第一份下完才发现。
        if (existsSync(partFile(1))) die(`整个工作区一份归档装不下，要分几份导出，但 ${shown(partFile(1))} 已存在 —— 换一个 --out 名字，或先把它挪走（上一次导到一半的：加 --after <id> 接着导）`);
        console.log(`· 整个工作区一份归档装不下（${e.message || "archive_too_large"}）：改成分几份导出`);
        parting = true;
        continue;
      }
      if (e.code === "not_enabled") die("导出归档还没有对这个工作区开放（not_enabled）。什么都没有导出；需要的话联系活页开通。");
      if (r.status === 404 && !e.code) die("这个站点还没有导出归档的接口（服务端版本较旧）。");
      // 网关说后面的进程不在了（正在换）：与下到一半断了是同一回事，再要一次。
      if (r.status >= 502 && r.status <= 504 && !e.code && await again(`服务端暂时不可用（${r.status}）`)) continue;
      console.error(`✗ ${e.code || r.status}: ${e.message || ""}${e.fix ? `\n  修法：${e.fix}` : ""}${resume()}`);
      process.exit(2);
    }
    // 断在哪一头：先报错的那一头说了算（pipeline 会把同一个错再传给另一头，所以只记第一个）。
    const body = Readable.fromWeb(r.body), sink = createWriteStream(tmp);
    let brokeAt = null;
    body.once("error", () => { brokeAt ??= "network"; });
    sink.once("error", () => { brokeAt ??= "disk"; });
    try { await pipeline(body, sink); }
    catch (e) {
      // 写不了本地文件（盘满了、--out 那里没有写权限、那个名字被占着 …）：再向服务端要几次也是一样的结果，当场停，不再要。
      if (brokeAt === "disk") {
        drop();
        die(`下载断了，这一份没有留下文件：${e.message}。这是写本地文件 ${shown(tmp)} 时出的错（不是网络）：腾出空间、或换一个写得了的 --out 再跑${resume()}`);
      }
      if (await again(`下载断了（${e.message}）`)) continue;
      // 分份时断在半路的一种原因：这一份里有一页写出来比估的大、越过了一份归档的上限。服务端会记下那一页：再要时这一份在它之前收住，
      // 它排第一个还装不下才跳过它并登记成 page · too_large —— 所以连着断几次之后再跑一遍多半就过去了。
      die(`下载断了 ${TRIES} 次，这一份没有留下文件：${e.message}。过一会儿重跑一次${parting ? "；如果是这一份里有一页写出来超过了一份归档的上限，服务端已经记下那一页，重跑时会绕过它，真装不下的导完会列出来（那一页要单独导出：export --proposal <id> --versions current）" : "；总是断就换小一点的范围（--proposal / --folder / --versions current）"}${resume()}`);
    }
    let manifest;
    try { manifest = await verifyLpzFile(tmp); }
    catch (e) {
      if (await again(`收下来的归档没通过核对（${e.message}）`)) continue;
      die(`归档没通过核对（试了 ${TRIES} 次），这一份没有留下文件：${e.message}。重跑一次${resume()}`);
    }
    broken = 0;
    const c = manifest.counts;
    const part = parting && manifest.scope.part ? manifest.scope.part : null;
    // 归档里来的游标先过一遍形状，才拿去比、拿去用、打印进提示里。
    if (part && !((part.after == null || isCursor(part.after)) && (part.next == null || isCursor(part.next)))) { drop(); die(`服务端回的这一份里，游标（manifest.scope.part 的 after / next）不是页面 id 的样子：没有留下文件。${resume()}`); }
    // 一份就是全部：一页 / 一个文件夹 / 一份装得下的整个工作区；或分份要的第一份就到头了（后面没有页）。
    if (!part || (!after && !written.length && (part.after ?? null) === null && part.next == null)) {
      if (parting && !part) { drop(); die(`服务端回的不是分份的归档（没有 scope.part）：多半是服务端版本较旧，不认识分份。${resume()}`); }
      renameSync(tmp, file);
      console.log(`✓ 已导出「${manifest.scope.name}」→ ${out}（${mb(statSync(file).size)}，${manifest.files.length + 1} 个文件，sha256 全部核对通过）\n  ${c.pages} 页 / ${c.versions} 版 / ${c.version_files} 个版本文件 / ${c.tables} 张表（底表 ${c.base_rows} 行、读者写回 ${c.reader_rows} 行）/ 留言 ${c.feedback_threads} 条 / 读者上传的图 ${c.reader_files} 张${skippedNote(manifest.skipped)}\n  口令、令牌、读者的微信身份不在归档里；它就是一个 zip，改后缀可以直接解开看`);
      // 分份要的、一份就到头的：超限而没带的页照样要说（不带 parts 的导出里没有这一种）。
      if (part && tooLargePages([manifest]).length) console.log(tooLargeNote(tooLargePages([manifest])));
      break;
    }
    // 这一份必须正好接在游标之后，而且往前走了：不然宁可停下，也不写一套对不上的文件。
    if ((part.after ?? null) !== cursor || (part.next != null && cursor !== null && !(part.next > cursor))) { drop(); die(`服务端回的这一份接不上上一份（要的是 ${cursor ?? "第一份"} 之后，回的是 ${part.after ?? "第一份"} 之后、到 ${part.next ?? "末尾"}）。${resume()}`); }
    // 读者假名的代号每一份都要相同：不同 = 服务端算假名的密钥在两份之间换了（实例换了 SESSION_SECRET），同一位读者在前后两份里是两个假名，
    // 这几份合不成一套（比较、导入都会把一个人当成两个人）。停在这里，不把对不上的一份写下来。
    if (readers !== undefined && (part.readers ?? null) !== readers) {
      drop();
      die(`这一份里读者的假名与前面几份不是同一套（manifest.scope.part.readers 不同：服务端的密钥在两份之间换过）。这一份没有留下文件；前面几份各自仍然是完整的归档，但与后面的合不成一套。\n  重新导一整套：换一个 --out 名字（或挪走已有的几份），不带 --after 再跑一遍`);
    }
    readers = part.readers ?? null;
    // --after 之后已经没有页、而且前面没有哪一份等着它接（不是从某一份的 next 接下来的）：没有新的一份可写。
    // 接得上的（这一次已经写了几份，或 --after 正是已有那几份里最后一份的 next）哪怕是空的也留着：一套要有 next = null 的那一份才算完整。
    const chained = written.length > 0 || earlier.some((x) => x.manifest.scope.part.next === cursor);
    if (!c.pages && !manifest.skipped.length && part.next == null && !chained) { drop(); break; }
    const target = partFile(++index);
    if (existsSync(target)) { drop(); die(`${shown(target)} 已存在 —— 先把它挪走${resume()}`); }
    renameSync(tmp, target);
    written.push({ target, manifest });
    console.log(`✓ 第 ${index} 份 → ${shown(target)}（${mb(statSync(target).size)}，${manifest.files.length + 1} 个文件，sha256 全部核对通过）：${c.pages} 页 / ${c.versions} 版 / ${c.version_files} 个版本文件 / ${c.tables} 张表 / 留言 ${c.feedback_threads} 条${part.next == null ? (c.pages || manifest.skipped.length ? "；这是最后一份" : "；后面已经没有页了，这一份是空的，只为给这一套收尾（next = null）") : ""}${skippedNote(manifest.skipped)}`);
    if (part.next == null) break;
    cursor = part.next;
  }
  if (written.length) {
    const sum = (k) => written.reduce((n, w) => n + w.manifest.counts[k], 0);
    const all = [...earlier, ...written].map((w) => w.manifest);
    const big = tooLargePages(all);
    console.log(`✓ 整个工作区「${written[0].manifest.scope.name}」一份归档装不下，${after ? "这次接着" : ""}导出了 ${written.length} 份（${sum("pages")} 页 / ${sum("versions")} 版 / ${sum("version_files")} 个版本文件）：\n${written.map((w) => `    ${shown(w.target)}`).join("\n")}\n  每一份都是一份完整的归档（verify / view / unpack 各自能用）；全部导进同一个工作区才是整个工作区：space-cli.mjs import ${after ? "<全部的 partNN.lpz>" : written.map((w) => shown(w.target)).join(" ")}\n  口令、令牌、读者的微信身份不在归档里；它们就是 zip，改后缀可以直接解开看`);
    if (big.length) console.log(tooLargeNote(big));
    // 收尾：这一套里的页数与源站此刻的页数对一遍。游标只往后走 —— 导出期间从回收站恢复的、或 id 比游标小的页（比如导入进来的旧 id）
    // 哪一份里都没有，也不在 skipped 里；数对不上就说出来（多要一次预估，不下载）。
    if (written.at(-1).manifest.scope.part.next == null) {
      const check = new URLSearchParams(q);
      check.set("parts", "1"); check.set("plan", "1");
      const pr = await ask(check, { soft: {} });
      const plan = pr?.ok ? await pr.json().catch(() => null) : null;
      if (plan?.part && plan.estimate && Array.isArray(plan.skipped) && !earlierUnread && all.some((m) => (m.scope.part.after ?? null) === null)) {
        const now = plan.estimate.pages + plan.skipped.filter((x) => x.kind === "page" && x.reason === "too_large").length + plan.part.pages_left;
        const got = all.reduce((n, m) => n + m.pages.length, 0) + big.length;
        if (now > got) console.log(`⚠ 源站此刻有 ${now} 页，这一套里有 ${got} 页（含上面超限没带的）：少了 ${now - got} 页。导出期间新建在游标之前的页（从回收站恢复的、导入进来的旧 id）哪一份里都没有。\n  要一套不缺页的：等工作区不再变动时换一个 --out 名字重新导一遍；或把缺的页按页导出（--proposal <id>）`);
      } else console.log("· 没能与源站此刻的页数对一遍（预估没要到，或前面几份的清单读不全）：这一套缺不缺页没有核对");
    }
  } else if (after) console.log(`· ${after} 之后没有页了：没有新的一份`);
} else if (isMain && cmd === "import") {
  // 导入归档 .lpz：先在本地把归档逐个文件核对一遍（坏的不上传），再把文件原样传给 POST /api/import；服务端自己还会再核一遍。
  // 可以一次给几份，或给一个目录（= 里面的每一个 .lpz）：分份导出的整个工作区（<名字>.part01.lpz …）就这样一条命令导完。
  // 一份一份地传（每一份是一次普通的导入）；429（一分钟里传得太多 / 这个工作区正有一份在导）⇒ 按服务端 Retry-After 说的秒数等了再传。
  const srcs = [];
  for (let i = 1; i < args.length && !args[i].startsWith("--"); i++) srcs.push(args[i]);
  if (!srcs.length) die("用法：space-cli.mjs import <file.lpz | 目录> [更多 .lpz …] [--dry-run] [--overwrite] [--private] [--json]");
  const shown = (f) => relative(process.cwd(), f) || f;
  const files = [];
  for (const src of srcs) {
    const f = resolve(src);
    const st = existsSync(f) ? statSync(f) : null;
    if (st?.isDirectory()) {
      const inside = readdirSync(f).filter((n) => n.toLowerCase().endsWith(".lpz")).sort().map((n) => join(f, n));
      if (!inside.length) die(`${src} 里没有 .lpz 文件`);
      files.push(...inside);
    } else if (st?.isFile()) files.push(f);
    else die(`找不到归档文件：${src}`);
  }
  // 先在本地把每一份逐个文件核对一遍：有一份坏的，就一份都不传。
  const items = [];
  for (const f of files) {
    try { items.push({ file: f, manifest: await verifyLpzFile(f) }); }
    catch (e) { die(`${files.length > 1 ? `${shown(f)}：` : ""}这份归档没通过核对，没有上传：${e.message}。在源站重新导出一份`); }
  }
  const many = items.length > 1;
  // 分份的归档按游标排（第一份在前，被复制的页先于复制它的页到）；别的保持给的先后。
  const partKey = (x) => (x.manifest.scope.part ? x.manifest.scope.part.after ?? "" : "");
  items.sort((a, b) => (partKey(a) < partKey(b) ? -1 : partKey(a) > partKey(b) ? 1 : 0));
  const parts = items.map((x) => x.manifest.scope.part).filter(Boolean);
  // 同一条命令里的几份分份归档得是同一套：读者假名的代号（scope.part.readers）不同 = 源站算假名的密钥在两份之间换过（或者混进了另一次导出的）。
  // 那样同一位读者在两份里是两个假名，导进来会落成两位读者。停下，一份都不传；确实要导，就一套一条命令分开导。
  if (new Set(parts.map((p) => (typeof p.readers === "string" ? p.readers : ""))).size > 1) {
    die(`给的这几份分份归档不是同一套：读者假名的代号（manifest.json 的 scope.part.readers）不一样 —— 源站的密钥在导出中途换过，或混进了另一次导出的归档。\n  什么都没有上传。同一位读者在两套里是两个假名，一起导会落成两位读者；在源站重新导一整套，或确认之后一套一条命令分开导`);
  }
  if (parts.length) {
    const afters = new Set(parts.map((p) => p.after ?? null));
    const gaps = [...(afters.has(null) ? [] : ["缺第一份"]), ...parts.filter((p) => p.next != null && !afters.has(p.next)).map((p) => `缺 ${String(p.next).slice(0, 64)} 之后的那一份`)];
    if (gaps.length) console.error(`⚠ 给的这几份不是分份导出的完整一套（${gaps.join("；")}）：给了的照常导入；剩下的几份补导进来之前，这个工作区还不是源站的整个工作区`);
  }
  const dry = has("dry-run");
  const q = new URLSearchParams();
  if (dry) q.set("dry_run", "1");
  if (has("overwrite")) q.set("overwrite", "1");
  if (has("private")) q.set("private", "1");
  const reports = [];
  for (const [nth, item] of items.entries()) {
    const file = item.file;
    const before = nth ? `前面 ${nth} 份已经${dry ? "试跑" : "导入"}完；` : "";
    let r;
    for (let attempt = 1; ; attempt++) {
      r = await fetch(`${BASE}/api/import${[...q].length ? `?${q}` : ""}`, {
        method: "POST", redirect: "error", body: await openAsBlob(file),
        headers: { authorization: `Bearer ${TOKEN}`, "x-space-cli": String(CLI_VERSION), "content-type": "application/vnd.livepage.archive+zip" },
      }).catch((e) => die(`导入断了（网络）：${e.message}。${before}${dry ? "" : "已经导进去的部分留着；"}把${many ? `${shown(file)} 起的这几份` : "同一份归档"}再导一遍${dry ? "" : "，会接着导完"}`));
      // 429 = 这一份什么都没有导入：等服务端说的秒数再传同一份（最多等 8 回）。
      if (r.status !== 429 || attempt > 8) break;
      const e = (await r.json().catch(() => ({}))).error || {};
      const wait = Math.min(120, Math.max(1, Number(r.headers.get("retry-after")) || 30));
      console.error(`· 服务端让等一等（${String(e.code || 429).slice(0, 64)}）：${wait} 秒后接着传`);
      await new Promise((res) => setTimeout(res, wait * 1000));
    }
    const j = await r.json().catch(() => null);
    // 报告里的标题、名字、地址、id 都是归档里来的字：打印成一行之前把控制字符（ESC、回车换行）、零宽与双向控制符换成空格、过长的截断，
    // 归档改不了终端上显示的东西。--json 打的是数据本身：这些字符写成 \uXXXX，仍是合法的 JSON、值不变。
    // eslint-disable-next-line no-control-regex
    const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
    const pr = (s, max = 200) => { const x = String(s ?? "").replace(UNPRINTABLE, " "); return x.length > max ? `${x.slice(0, max)}…` : x; };
    if (!r.ok || !j || !Array.isArray(j.pages)) {
      const e = j?.error || {};
      if (e.code === "not_enabled") die("这个实例没有开放导入归档（not_enabled）。什么都没有导入；导入只在自建的活页实例上开放。");
      if (r.status === 404 && !e.code) die("这个站点还没有导入归档的接口（服务端版本较旧）。");
      console.error(`✗ ${many ? `${shown(file)}：` : ""}${pr(e.code || r.status, 64)}: ${pr(e.message || "", 400)}${e.fix ? `\n  修法：${pr(e.fix, 400)}` : ""}${nth ? `\n  ${before}从这一份起重新导就行（导过的再导一遍不会重复）` : ""}`);
      process.exit(2);
    }
    reports.push(j);
    // --json：一份 ⇒ 那一份报告；几份 ⇒ 报告的数组（全部导完后一起打）。
    if (has("json")) { if (nth === items.length - 1) console.log(JSON.stringify(many ? reports : j, null, 2).replace(UNPRINTABLE, (c) => (c === "\n" ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`))); continue; }
    const t = j.totals;
    const n = (x) => `新建 ${x.created} / 已有且相同 ${x.identical} / 覆盖 ${x.updated} / 不同没动 ${x.kept} / 拒收 ${x.refused}`;
    const OUTCOME = { created: "新建", skipped_identical: "已有·相同", updated: "已更新", refused: "没导入", kept: "没有动" };
    const PATH = { taken: "已被别的页面或文件夹占用，没有设上", invalid: "不是合法的地址，没有设上", missing: "这里没有；已有的页面不带 --overwrite 不补" };
    const out = [
      ...(many ? [`── 第 ${nth + 1} / ${items.length} 份：${pr(shown(file), 200)} ──`] : []),
      `${dry ? "· 试跑（--dry-run）：什么都没写。" : "✓ "}归档「${pr(j.archive.scope.name, 80)}」（${pr(j.archive.scope.kind, 16)}，${j.archive.files} 个文件）→ 工作区 ${pr(j.target.workspace_id, 64)}`,
      j.changed ? (dry ? "  去掉 --dry-run 会写入下面这些：" : "  已导入：") : "  没有要改的：什么都没有写。",
      `  页面 ${n(t.pages)}`, `  版本 ${n(t.versions)}（版本文件 ${t.version_files.created} 个新写入）`, `  数据表 ${n(t.tables)}；读者写回的行 ${n(t.reader_rows)}`,
      `  留言 ${n(t.feedback_threads)}；读者上传的图 ${n(t.reader_files)}；文件夹 ${n(t.folders)}；好看地址 ${n(t.paths)}`,
    ];
    for (const f of j.folders) if (f.outcome !== "created" && f.outcome !== "skipped_identical") out.push(`  文件夹 ${OUTCOME[f.outcome] || pr(f.outcome, 24)}  ${pr(f.id, 64)}  ${pr(f.name, 80)}${f.reason ? `  [${pr(f.reason, 48)}]` : ""}`);
    for (const p of j.pages) {
      const flags = [pr(p.visibility, 16), p.resumed ? "接着上次没导完的" : "", p.passcode_regenerated ? "新口令（在控制台「谁能看」里看）" : "", p.reason ? pr(p.reason, 48) : ""].filter(Boolean).join("，");
      out.push(`  ${(OUTCOME[p.outcome] || pr(p.outcome, 24)).padEnd(6, "　")} ${pr(p.id, 64)}  ${pr(p.title, 80)}  [${flags}]`);
      for (const x of p.paths.filter((x) => x.outcome !== "restored" && x.outcome !== "present")) out.push(`      好看地址 ${pr(x.path, 80)}：${pr(x.outcome, 24)}（${PATH[x.outcome] || "没有设上"}）`);
      for (const x of p.problems.slice(0, 8)) out.push(`      ${x.outcome === "kept" ? "没有动" : "拒收"} ${pr(x.kind, 24)} ${pr(x.id, 64)}：${pr(x.reason, 48)}${x.detail ? `（${pr(x.detail, 120)}）` : ""}`);
      if (p.problems.length > 8 || p.problems_omitted) out.push(`      … 还有 ${p.problems.length - Math.min(8, p.problems.length) + (p.problems_omitted || 0)} 条（--json 看全部）`);
    }
    if (j.incomplete?.length) out.push(`  这个工作区里还有没导完的页（私密、只有你看得到、还没有内容的占位页；把它那份归档再导一遍就接着导完，不要了就在控制台里删掉）：${j.incomplete.map((p) => pr(p.id, 64)).join("、")}${j.incomplete_omitted ? ` … 另有 ${j.incomplete_omitted} 页` : ""}`);
    if (j.readers.total) out.push(`  读者 ${j.readers.total} 位（其中实名 ${j.readers.identified} 位）按「导入的读者」落下：不是这里的账号，原来的设备认不回来`);
    if (j.members.length) out.push(`  归档里的成员没有建账号，需要的话重新邀请：${j.members.slice(0, 50).map((m) => `${pr(m.name || m.user_id, 40)}（${pr(m.role, 16)}）`).join("、")}${j.members.length + (j.members_omitted || 0) > 50 ? ` … 共 ${j.members.length + (j.members_omitted || 0)} 位` : ""}`);
    const skippedN = j.skipped_in_archive_total ?? j.skipped_in_archive.length;
    if (skippedN) out.push(`  归档本来就没带的（导入后仍然没有）：${skippedN} 项，见归档的 manifest.json skipped`);
    if (j.lossy.length) out.push(`  与源站不完全一样的地方：\n${j.lossy.map((l) => `    - ${pr(l.code, 48)}${l.page_id ? ` page=${pr(l.page_id, 64)}` : ""}${l.subject ? ` ${pr(l.subject, 120)}` : ""} × ${l.count}`).join("\n")}`);
    if (item.manifest.scope.part && j.lossy.some((l) => l.code === "folder_layout_refs_dropped" || l.code === "folder_cover_dropped")) out.push("  （这是分份归档里的一份：文件夹的封面 / 排版里指向「别的几份里的页」的条目先空着，那几份导进来时自动补上）");
    if (j.pages.some((p) => p.outcome === "refused" && p.reason === "differs_needs_overwrite")) {
      out.push(dry ? "  有页面这里已经有了、与归档不同：不带 --overwrite 导入时它们不会动（不补、不盖）"
        : "  有页面这里已经有了、与归档不同，没有动（没补东西，也没盖）：确认要以归档为准，就加 --overwrite 再导一遍 —— 补上这里缺的、盖掉不同的（版本不会被盖；暂停、按住的留言这类处置不会被放开）");
    }
    console.log(out.join("\n"));
  }
  if (many && !has("json")) console.log(`${dry ? "· 试跑完" : "✓ 导完"}了 ${items.length} 份`);
} else if (isMain && cmd === "publish") {
  const v = opt("version");
  if (!v || v === true) die("缺 --version <id>");
  const r = await api(`/api/versions/${v}/publish`, { note: opt("note") === true ? undefined : opt("note"), ...tagArg(), ...(has("force") ? { force: true } : {}) });
  if (r.version_id !== v || !r.proposal_id) unknownWrite();
  console.log(`✓ 客户可见版已切到 version ${r.version_id}（proposal ${r.proposal_id}）`);
} else if (isMain && cmd === "share") {
  const p = opt("proposal"); const name = opt("name");
  if (!p || p === true) die("缺 --proposal <id>");
  const r = await api("/api/share-links", { proposal_id: p, recipient_name: name && name !== true ? name : undefined, recipient_title: opt("title") === true ? undefined : opt("title"), expires_in_days: opt("days") === true || !opt("days") ? undefined : Number(opt("days")), passcode: opt("passcode") === true || !opt("passcode") ? undefined : String(opt("passcode")), allow_download: !has("no-download"), allow_comment: !has("no-comment") });
  if (!r.link_id || !r.url) unknownWrite();
  console.log(`✓ ${name} 的专属链接（到期 ${String(r.expires_at).slice(0, 10)}）：\n${r.url}\n发微信卡片：打开 ${r.card_url} 长按识别二维码进入方案页，再转发给客户（链接当文字直接发会被降级为裸链接）\nlink_id: ${r.link_id}`);
} else if (isMain && cmd === "data") {
  // 数据表：挂在方案上、不随版本。pull / push / push-mcp / delete都只碰表，不碰版本与 manifest。
  const sub = args[1];
  const proposal = opt("proposal");
  if (!["pull", "push", "push-mcp", "delete"].includes(sub)) die("用法：space-cli.mjs data pull|push|push-mcp|delete …（见文件头）");
  if (!proposal || proposal === true) die("缺 --proposal <id>");
  const table = opt("table");
  const tablePath = (name) => `/api/proposals/${proposal}/data/${encodeURIComponent(name)}`;
  if (sub === "pull") {
    const out = opt("out");
    if (!out || out === true) die("缺 --out <目录>（每张表写成 <表名>.csv；--json 则写 .json）");
    if (table === true) die("--table 需要表名");
    const asJson = has("json");
    const listed = await api(`/api/proposals/${proposal}/data`);
    const names = table ? [table] : listed.tables.map((t) => t.table);
    if (!names.length) { console.log(`方案 ${proposal} 还没有数据表。建一张：node space-cli.mjs data push <file.csv> --proposal ${proposal} --table <name>`); process.exit(0); }
    const dir = resolve(out);
    mkdirSync(dir, { recursive: true });
    const lines = [];
    for (const name of names) {
      if (asJson) {
        const t = await api(tablePath(name));
        writeFileSync(join(dir, `${name}.json`), JSON.stringify({ columns: t.columns, rows: t.rows }, null, 2) + "\n");
        lines.push(`  ${name}.json  revision ${t.revision} · ${t.row_count} 行`);
      } else {
        const r = await fetch(`${BASE}${tablePath(name)}?format=csv`, { headers: { authorization: `Bearer ${TOKEN}`, "x-space-cli": String(CLI_VERSION) } }).catch((e) => die(`${name} 网络失败：${e.message}`));
        if (!r.ok) { const e = (await r.json().catch(() => ({}))).error || {}; die(`${name} 取回失败 ${e.code || r.status}${e.message ? `：${e.message}` : ""}`); }
        writeFileSync(join(dir, `${name}.csv`), await r.text());
        lines.push(`  ${name}.csv  revision ${r.headers.get("x-data-revision")}`);
      }
    }
    console.log(`✓ 取回 ${names.length} 张数据表 → ${out}（方案数据修订 ${listed.data_revision}）\n${lines.join("\n")}\n  改完推回：node space-cli.mjs data push ${out}/<表名>.csv --proposal ${proposal} --table <表名> --revision <上面的修订号>\n  ${listed.limits_text}`);
  } else if (sub === "push-mcp") {
    await pushMcpTable(args[2], proposal, table, opt("revision"));
  } else if (sub === "push") {
    const file = args[2] && !args[2].startsWith("--") ? args[2] : null;
    if (!file) die("用法：data push <file.csv|file.tsv|file.xlsx|file.json> --proposal <id> --table <name> [--revision <n>] [--sheet <工作表>]");
    if (!table || table === true) die("缺 --table <name>（小写字母开头，只含字母、数字、下划线）");
    const rev = opt("revision", "0");
    if (rev === true || !/^\d+$/.test(String(rev))) die("--revision 要是不小于 0 的整数：新建传 0（缺省）；改已有的表带 data pull 看到的修订号");
    const ext = extname(file).toLowerCase();
    // v15（看板专版 A1）：csv / tsv / xlsx 原样直传（服务端认 UTF-8 / GBK、分隔符与工作表），不在本机按 UTF-8 解码 —— 中文 Excel 导出的 GBK 文件以前在这里就成了乱码。
    if (ext === ".csv" || ext === ".tsv" || ext === ".txt" || ext === ".xlsx") {
      const sheet = opt("sheet");
      const q = `?revision=${Number(rev)}&format=${ext === ".xlsx" ? "xlsx" : "csv"}${sheet && sheet !== true ? `&sheet=${encodeURIComponent(sheet)}` : ""}`;
      // 2026-12-06 大表档：文本文件超过 4 MB 先 gzip 再传（服务端认 Content-Encoding: gzip）—— 5 万行的 CSV 十几 MB，gzip 后一两 MB，过得了 8 MB 的请求体上限。
      const raw = readFileSync(file);
      const zip = ext !== ".xlsx" && raw.length > 4 * 1024 * 1024;
      const r = await api(`${tablePath(table)}/import${q}`, undefined, "PUT", zip ? gzipSync(raw) : raw, zip ? { "content-encoding": "gzip" } : undefined);
      if (r.table !== table || !Number.isSafeInteger(r.revision) || !Array.isArray(r.columns)) unknownWrite();
      const how = r.import?.format === "xlsx" ? `工作表「${r.import.sheet}」${r.import.sheets?.length > 1 ? `（文件里共 ${r.import.sheets.length} 张：${r.import.sheets.join("、")}；换一张用 --sheet）` : ""}` : `编码 ${r.import?.encoding ?? "?"} · 分隔符 ${r.import?.delimiter ?? ","}`;
      console.log(`✓ 表 ${r.table} ${r.created ? "已建" : "已替换"}：revision ${r.revision} · ${r.row_count} 行 · ${r.columns.length} 列（${how}；方案数据修订 ${r.data_revision}）\n  页面不用重发，刷新即见新数据。下次修改带 --revision ${r.revision}。\n  ${r.limits_text}${dataReplaceNote(r)}`);
    } else {
    const text = readFileSync(file, "utf8");
    let body;
    if (ext === ".json") {
      const parsed = JSON.parse(text);
      body = Array.isArray(parsed) ? { rows: parsed } : { rows: parsed.rows, columns: parsed.columns, append_open: parsed.append_open, members_only: parsed.members_only, append_role: parsed.append_role, append_review: parsed.append_review, reader_rows: parsed.reader_rows, identity: parsed.identity, identity_visibility: parsed.identity_visibility, per_reader: parsed.per_reader, vote_key: parsed.vote_key };
    } else if (ext === ".csv") body = { csv: text };
    else die(`只认 .csv / .tsv / .xlsx / .json：${file}`);
    const r = await api(tablePath(table), { revision: Number(rev), ...body }, "PUT");
    if (r.table !== table || !Number.isSafeInteger(r.revision) || !Array.isArray(r.columns)) unknownWrite();
    console.log(`✓ 表 ${r.table} ${r.created ? "已建" : "已替换"}：revision ${r.revision} · ${r.row_count} 行 · ${r.columns.length} 列（方案数据修订 ${r.data_revision}）\n  页面不用重发，刷新即见新数据。下次修改带 --revision ${r.revision}。\n  ${r.limits_text}${dataReplaceNote(r)}`);
    }
  } else {
    const rev = opt("revision");
    if (!table || table === true) die("缺 --table <name>");
    if (rev === undefined || rev === true || !/^\d+$/.test(String(rev))) die("删表必须带 --revision <修订号>（先 data pull 看），避免删掉别人刚改过的那一版");
    const r = await api(`${tablePath(table)}?revision=${Number(rev)}`, undefined, "DELETE");
    if (r.table !== table || !r.deleted) unknownWrite();
    console.log(`✓ 表 ${r.table} 已删除（方案数据修订 ${r.data_revision}）。页面不用重发。`);
  }
}
// ── watch：挂着等页面新反馈。连 GET /api/proposals/:id/feedback/stream（SSE），一条一行 JSON；游标落盘，断了接着读。
/** 把 SSE 文本拆成块：返回 [完整块…] 与剩下没收完的尾巴。注释块（`: ping`）返回 {comment:true}。 */
export const sseBlocks = (buf) => {
  const out = [];
  let idx;
  while ((idx = buf.indexOf("\n\n")) >= 0) {
    const block = buf.slice(0, idx); buf = buf.slice(idx + 2);
    if (!block.trim()) continue;
    if (block.startsWith(":")) { out.push({ comment: true }); continue; }
    const ev = {};
    for (const line of block.split("\n")) {
      const m = /^(\w+): ?(.*)$/.exec(line);
      if (!m) continue;
      if (m[1] === "data") ev.data = (ev.data === undefined ? "" : ev.data + "\n") + m[2];
      else ev[m[1]] = m[2];
    }
    out.push(ev);
  }
  return { blocks: out, rest: buf };
};
export const watchCursorPath = (proposal, home = homedir()) => join(home, ".space", "watch", `${proposal}.cursor`);
if (isMain && cmd === "watch") {
  const target = args[1] && !args[1].startsWith("--") ? args[1] : null;
  const proposal = target && (/^[0-9A-HJKMNP-TV-Z]{26}$/.exec(target)?.[0] ?? /\/(?:p|app\/proposals)\/([0-9A-HJKMNP-TV-Z]{26})/.exec(target)?.[1]);
  if (!proposal) die("用法：space-cli.mjs watch <proposal_id> [--kinds row,thread] [--since <游标>] [--once]（proposal_id 来自 list_proposals）");
  const kinds = opt("kinds");
  if (kinds === true) die("--kinds 要写 row、thread 或 row,thread");
  const sinceOpt = opt("since");
  if (sinceOpt === true) die("--since 要写一个游标（上一次读到的那一条的 id）");
  const once = has("once");
  const cursorFile = watchCursorPath(proposal);
  let cursor = sinceOpt || (existsSync(cursorFile) ? readFileSync(cursorFile, "utf8").trim() || undefined : undefined);
  const line = (o) => process.stdout.write(JSON.stringify(o) + "\n");
  const save = (c) => { try { mkdirSync(dirname(cursorFile), { recursive: true }); writeFileSync(cursorFile, c + "\n"); } catch { /* 落不了盘只是重启后从此刻起读 */ } };
  const IDLE_MS = 45_000; // 服务端每 15 秒一行 ping：45 秒一个字节都没有 = 连接已死，主动重连
  let backoff = 1, readyShown = false, got = 0, stopping = false;
  process.on("SIGINT", () => { stopping = true; process.exit(0); });
  for (;;) {
    const ctl = new AbortController();
    let idle = setTimeout(() => ctl.abort(), IDLE_MS);
    const kick = () => { clearTimeout(idle); idle = setTimeout(() => ctl.abort(), IDLE_MS); };
    let ended = "eof";
    try {
      const q = new URLSearchParams();
      if (cursor) q.set("since", cursor);
      if (kinds) q.set("kinds", String(kinds));
      const r = await fetch(`${BASE}/api/proposals/${proposal}/feedback/stream?${q}`, { headers: { authorization: `Bearer ${TOKEN}`, accept: "text/event-stream", "x-space-cli": String(CLI_VERSION) }, signal: ctl.signal });
      if (r.status === 429) { ended = "busy"; throw new Error("busy"); }
      if (!r.ok) {
        const e = (await r.json().catch(() => ({}))).error || {};
        console.error(`✗ ${e.code || r.status}: ${e.message || ""}${e.fix ? `\n  修法：${e.fix}` : ""}`);
        if (r.status === 422 && cursor && !sinceOpt) { console.error(`  （本地游标 ${cursorFile} 失效，删掉后从此刻起读）`); }
        process.exit(2);
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "", batch = 0, onceTimer = null;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        kick();
        const { blocks, rest } = sseBlocks(buf + dec.decode(value, { stream: true }));
        buf = rest;
        for (const b of blocks) {
          if (b.comment || !b.event) continue;
          if (b.event === "ready") {
            const d = JSON.parse(b.data);
            backoff = 1;
            if (!readyShown) { readyShown = true; line({ type: "ready", proposal, cursor: d.cursor }); }
            if (!cursor) { cursor = d.cursor; save(cursor); }
            if (once && batch) { process.exit(0); }
            continue;
          }
          const it = JSON.parse(b.data);
          line({ type: "event", ...it });
          cursor = it.id; save(cursor); got++; batch++;
          if (once && readyShown && !onceTimer) onceTimer = setTimeout(() => process.exit(0), 300); // 同一批再攒 300ms
        }
      }
    } catch (e) {
      if (ended !== "busy") ended = ctl.signal.aborted ? "idle" : (e?.cause?.code || e?.message || "error");
    } finally { clearTimeout(idle); }
    if (stopping) break;
    line({ type: "reconnect", after_s: backoff, cursor: cursor ?? null, why: ended });
    await new Promise((res) => setTimeout(res, backoff * 1000));
    backoff = Math.min(backoff * 2, 30);
  }
}
if (isMain && cmd === "serve") {
  const USAGE = "用法：space-cli.mjs serve <目录> [--port 8787] [--as 名字] [--role owner|editor|viewer] [--closed 表1,表2] [--manifest m.json] [--offline] [--cache 目录] [--allow-host 主机名[:端口]]… [--allow-service-worker]\n      space-cli.mjs serve --prefetch [--cache 目录]   ← 联网时把 deck / PDF 引擎取到本机，之后可以断网";
  const dir = args[1] && !args[1].startsWith("--") ? args[1] : null;
  const cacheOpt = opt("cache");
  if (cacheOpt === true) die("--cache 后面要跟目录");
  const cacheDir = typeof cacheOpt === "string" ? resolve(cacheOpt) : serveAssetCacheDir();
  const offline = has("offline");
  if (has("prefetch")) {
    if (offline) die("--prefetch 要联网取文件，不能和 --offline 一起用");
    const store = createServeAssets({ cacheDir });
    console.log(`预取平台引擎文件（deck 引擎 + PDF 的 pdf.js，来自 ${BASE}；每个都重新取一遍）→ ${store.cacheDir}`);
    const r = await store.prefetch();
    console.log(`✓ 共 ${r.total} 个文件：换新 ${r.fetched}、与缓存里一样 ${r.kept}${r.stale.length ? `、没进缓存 ${r.stale.length}` : ""}${r.failed.length ? `、失败 ${r.failed.length}` : ""}（${(r.bytes / 1048576).toFixed(1)} MiB，每个都记了 sha256）`);
    for (const f of r.stale) console.error(`  ! ${f}：线上已经换了新版，这一版 CLI 记的还是旧的 —— 没进缓存（离线放不了 deck）；重新下载 space.mjs 更新 CLI 后再跑一次 serve --prefetch`);
    if (r.failed.length) { for (const f of r.failed.slice(0, 10)) console.error(`  ✗ ${f}`); die("有文件没取到：联网后重跑 serve --prefetch"); }
    if (!dir) { await new Promise((ok) => process.stdout.write("", ok)); process.exit(0); } // 等前面打印的都写出去再退（管道里 exit 会截断还没写完的输出）
  }
  if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) die(USAGE);
  const port = Number(opt("port", "8787"));
  if (!Number.isInteger(port) || port < 0 || port > 65535) die("--port 要是 0–65535 的整数（0 = 随便挑一个空闲端口）");
  const closedOpt = opt("closed");
  const closed = new Set(typeof closedOpt === "string" ? closedOpt.split(",").map((s) => s.trim()).filter(Boolean) : []);
  const asOpt = opt("as"), roleOpt = opt("role");
  if (asOpt === true) die("--as 后面要跟名字（本地身份；不写 = 匿名读者）");
  if (roleOpt !== undefined && !["owner", "editor", "viewer"].includes(roleOpt)) die("--role 只能是 owner、editor 或 viewer（工作区成员的三档；不写 = 读者）");
  const viewer = { name: asOpt, role: roleOpt };
  // --allow-host 可以写多次：经隧道 / hosts 别名访问时浏览器发来的 Host（回环地址的三个名字不用写，任何端口都认）
  const allowHosts = [];
  for (let i = 2; i < args.length; i++) {
    if (args[i] !== "--allow-host") continue;
    const v = args[i + 1];
    if (v === undefined || v.startsWith("--")) die("--allow-host 后面要跟主机名或 主机名:端口（经隧道 / hosts 别名访问时浏览器地址栏里的那个）");
    allowHosts.push(v);
  }
  try { serveHostRules(allowHosts); } catch (e) { die(e.message); }
  const { createServer } = await import("node:http");
  const mPath = opt("manifest");
  const { manifest, manifestFile, note } = serveManifestOf(dir, mPath && mPath !== true ? mPath : null);
  if (note) console.log(note);
  const server = createServer(createServeHandler(dir, { closed, manifest, manifestFile, viewer, offline, cacheDir, allowHosts, allowServiceWorker: has("allow-service-worker"), log: (m) => console.log(m) }));
  server.listen(port, "127.0.0.1", () => {
    const at = `http://127.0.0.1:${server.address().port}`;
    const tables = existsSync(join(dir, "_data")) ? readdirSync(join(dir, "_data")).filter((f) => /\.json$/.test(f) && SERVE_TABLE_NAME.test(f.slice(0, -5))).map((f) => f.slice(0, -5)) : [];
    const who = serveViewer(resolve(dir), viewer), store = createServeAssets({ cacheDir, offline: true }), have = store.status();
    console.log(`✓ 本地活页：${at}/  （目录 ${resolve(dir)}，与内容域同一份 CSP；Ctrl+C 停）`);
    if (allowHosts.length) console.log(`  另外认这些 Host：${allowHosts.join("、")}（--allow-host；服务仍只监听 127.0.0.1，由隧道 / 转发连进来）`);
    console.log(`  数据表（_data/）：${tables.length ? tables.map((t) => `${t}${closed.has(t) ? "（没开写回）" : ""}`).join("、") : "无"}${tables.length ? "  —— 底表读这些文件；写回的行记在 .space/data/（不改底表文件、push 不带）" : ""}`);
    if (who.problem) console.log(`  ! ${SERVE_STATE_DIR}/viewer.json ${who.problem} —— 没用它`);
    console.log(`  身份：${who.role ? `成员「${who.name ?? "未起名"}」（${who.role}）` : who.name ? `读者「${who.name}」` : "匿名读者"}  —— 换人：--as 名字 [--role owner|editor|viewer]，或写 .space/viewer.json`);
    console.log(`  引擎缓存（${store.cacheDir}）：deck ${have.deck ? "✓" : "—"} · PDF ${have.pdf ? "✓" : "—"}${offline ? "  —— 离线：绝不联网" : "  —— 联网时每次启动向线上核对一次，取不到就用缓存；serve --prefetch 一次取齐"}`);
    console.log("  没模拟的：阅读统计 / 回放 / 目录胶囊 / 订阅 / 推送 / 转发 / 定位 / 页面 AI（依赖外框或线上服务，调用会在浏览器控制台说明）；内容审核与限频（线上的写回会过审、可能 held）");
  });
}
// ── verify / view / unpack：对着一份已经在本机的归档 .lpz 干活，不要 token、不联网 ─────────────────────────
/**
 * 归档里来的字符串（标题、名字、路径、说明）打到终端之前：控制字符（ESC、BEL、回车、C1 那一段）和改变文字方向的字符换成 �。
 * 不换的话，一个标题就能清屏、改终端标题、把上一行盖成别的字（看起来像「核对通过」）。换行与制表符留着。
 */
export const lpzTerm = (v) => String(v).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g, "\ufffd");
/** `--json` 的输出：JSON.stringify 已经把 C0 控制字符写成 \uXXXX；DEL、C1 那一段、行分隔符、方向控制符它原样留着，这里也写成转义（仍是合法 JSON，解析回来是原值）。 */
export const lpzJsonOut = (v) => JSON.stringify(v, null, 2).replace(/[\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
if (isMain && (cmd === "verify" || cmd === "view" || cmd === "unpack")) {
  const USAGE = "用法：space-cli.mjs verify <file.lpz> [--json]\n      space-cli.mjs view <file.lpz> [--port 8788] [--offline] [--as 名字|读者编号|成员 id] [--role owner|editor|viewer] [--origin host|port] [--no-verify] [--cache 目录]\n      space-cli.mjs unpack <file.lpz> <目录> [--page <id>] [--version <id>] [--force] [--no-verify] [--json]";
  const file = args[1] && !args[1].startsWith("--") ? args[1] : null;
  if (!file) die(USAGE);
  const json = has("json");
  const say = (text) => console.log(lpzTerm(text)), complain = (text) => console.error(lpzTerm(text));
  /**
   * 退出：先等已经写出去的输出送完。接着管道时（`verify --json | jq`）stdout 是异步的，console.log 之后马上 process.exit 会把
   * 还没送出去的那一段丢掉（64 KiB 以后的全没了，下游拿到半截 JSON）。
   */
  const finish = (code) => new Promise(() => {
    process.exitCode = code;
    let left = 2;
    const done = () => { if (--left === 0) process.exit(code); };
    process.stdout.write("", done);
    process.stderr.write("", done);
  });
  /** 归档没通过：说哪一条、哪个文件；退出码 1。 */
  /** partial = unpack 写到一半出的错：{ id, title, dir, done }（dir 里已经有这一页的一部分文件；done = 之前写完的页的报告）。 */
  const refuse = (e, partial = null) => {
    const code = e instanceof LpzReadError ? e.code : e?.code === "ENOENT" ? "not_found" : e?.code || "error";
    if (json) console.log(lpzJsonOut({ ok: false, file, error: { code, message: String(e?.message || e), ...(e?.path ? { path: e.path } : {}) }, ...(partial ? { partial: { id: partial.id, dir: partial.dir }, pages: partial.done } : {}) }));
    else {
      complain(`✗ ${file}：${e instanceof LpzReadError ? "没有通过核对" : "打不开"} —— ${e?.message || e}（${code}${e?.path ? `，${e.path}` : ""}）`);
      if (partial) complain(`  ! 「${partial.title || partial.id}」这一页写到一半停了：${partial.dir} 里是不完整的一份（只有出错之前写出的那些文件），不要拿它去 serve —— 删掉这个目录再重来。${partial.done.length ? `之前写完的 ${partial.done.length} 页不受影响。` : ""}`);
    }
    return finish(1);
  };
  if (cmd === "verify") {
    try {
      const ar = openLpzFile(file);
      const summary = lpzSummary(ar, await ar.verify());
      ar.close();
      if (json) console.log(lpzJsonOut(summary)); else say(lpzSummaryText(summary));
    } catch (e) { await refuse(e); }
    await finish(0);
  }
  if (cmd === "unpack") {
    const dir = args[2] && !args[2].startsWith("--") ? args[2] : null;
    if (!dir) die(USAGE);
    const pageOpt = opt("page"), versionOpt = opt("version"), force = has("force");
    if (pageOpt === true) die("--page 后面要跟页面 id（verify 会列出归档里的每一页）");
    if (versionOpt === true) die("--version 后面要跟版本 id");
    let ar;
    try { ar = openLpzFile(file); if (!has("no-verify")) await ar.verify(); } catch (e) { await refuse(e); }
    const pages = ar.manifest.pages;
    const one = pageOpt ? pages.find((p) => p.id === pageOpt) : null;
    if (pageOpt && !one) die(lpzTerm(`归档里没有页面 ${pageOpt}。有的是：${pages.slice(0, 20).map((p) => `${p.id}（${p.title}）`).join("、")}${pages.length > 20 ? " …" : ""}`));
    if (versionOpt && !one && pages.length !== 1) die("--version 要和 --page 一起用（归档里不止一页）");
    if (existsSync(dir) && (!statSync(dir).isDirectory() || (readdirSync(dir).length && !force))) die(`${dir} 已经存在${statSync(dir).isDirectory() ? "而且不是空的 —— 换一个目录，或加 --force（同名文件会被覆盖，别的文件不动）" : "而且不是目录"}`);
    const todo = one ? [{ p: one, target: resolve(dir) }] : pages.map((p, i) => ({ p, target: join(resolve(dir), /^[A-Za-z0-9_-]{1,64}$/.test(p.id) ? p.id : `page-${i + 1}`) }));
    const report = [];
    let failed = 0;
    for (const { p, target } of todo) {
      try {
        const model = await lpzLoadPage(ar, p.id);
        const vid = versionOpt && (one || pages.length === 1) ? versionOpt : null;
        if (vid) {
          const v = model.versions.find((x) => x.id === vid);
          if (!v) die(lpzTerm(`页面 ${p.id} 没有版本 ${vid}。有的是：${model.versions.map((x) => `${x.id}（第 ${x.seq} 版${x.files_included === true ? "" : "，文件不在归档里"}）`).join("、")}`));
          if (v.files_included !== true) die(lpzTerm(`第 ${v.seq} 版的文件不在归档里（${v.files_skip_reason ?? "原因没有登记"}）—— 换一版`));
        }
        const r = await lpzUnpackPage(ar, model, target, { versionId: vid, force });
        const wrote = r.version && r.version.files_included === true, isCurrent = !!r.version && r.version.id === model.page.current_version_id;
        const serveCmd = `node space-cli.mjs serve ${target}${r.manifestPath && r.manifestPath !== join(target, PACKAGE_MANIFEST) ? ` --manifest ${r.manifestPath}` : ""}`;
        report.push({ ok: true, id: p.id, title: p.title, dir: target,
          version: wrote ? { id: r.version.id, seq: r.version.seq, status: typeof r.version.status === "string" ? r.version.status : null, is_current: isCurrent } : null,
          current_version_id: typeof model.page.current_version_id === "string" ? model.page.current_version_id : null, version_notice: r.versionNotice,
          files: r.files, tables: r.tables, tables_skipped: r.tablesSkipped.slice(0, 200), tables_skipped_count: r.tablesSkipped.length, archive_skipped: r.archiveSkipped.slice(0, 200), archive_skipped_count: r.archiveSkipped.length, reader_rows: r.readerRows, images: r.images, skipped: r.skipped, withheld: r.withheld.slice(0, 200), withheld_count: r.withheld.length, notes: r.notes, manifest: r.manifestPath, serve: serveCmd });
        if (json) continue;
        say(`✓ ${p.title || p.id} → ${target}\n  ${wrote ? `第 ${r.version.seq} 版${isCurrent ? "（当前生效版）" : "（不是当前生效版，见下面的说明）"}的 ${r.files} 个文件` : "没有版本文件"} · ${r.tables} 张表（写回 ${r.readerRows} 行）· 读者上传的图 ${r.images} 张`);
        for (const n of r.notes) say(`  ! ${n}`);
        say(`  本地跑起来（能读能写，写的东西只落在这个目录的 .space/ 里）：${serveCmd}`);
        if (r.files) say("  ! 这是归档里带来的页面：serve 起来之后它的脚本在本机一个固定的源（缺省 http://127.0.0.1:8787）上运行，留在浏览器里的东西（localStorage、IndexedDB、缓存、Cookie）下次在同一个端口 serve 别的目录时还在。来路不明的归档先用 view 看；要 serve 就换个端口（--port）并用无痕窗口，不要加 --allow-service-worker。");
      } catch (e) {
        // 目标目录里已经有东西 = 这一页写出了一部分（不带 --force 时开始前它是空的 / 不存在的）
        const partial = (() => { try { return readdirSync(target).length > 0; } catch { return false; } })();
        if (e?.code === "unsafe_path") { failed++; report.push({ ok: false, id: p.id, title: p.title, dir: target, partial, error: { code: "unsafe_path", message: String(e.message), path: e.path } }); if (!json) complain(`✗ ${p.title || p.id}：${e.message}（这一页写到一半停了${partial ? `：${target} 里是不完整的一份，删掉再重来` : ""}）`); continue; }
        await refuse(e, partial ? { id: p.id, title: p.title, dir: target, done: report } : null);
      }
    }
    ar.close();
    if (json) console.log(lpzJsonOut({ ok: failed === 0, file, pages: report }));
    else if (!one && todo.length > 1) say(`共 ${todo.length} 页，各在 ${resolve(dir)} 下以页面 id 命名的子目录里。`);
    await finish(failed ? 1 : 0);
  }
  // view
  const port = Number(opt("port", "8788"));
  if (!Number.isInteger(port) || port < 0 || port > 65535) die("--port 要是 0–65535 的整数（0 = 随便挑一个空闲端口）");
  const asOpt = opt("as"), roleOpt = opt("role"), originOpt = opt("origin", "host"), cacheOpt = opt("cache");
  if (asOpt === true) die("--as 后面要跟成员的名字 / 用户 id，或读者在归档里的编号（如 r000001）；不写 = 匿名读者");
  if (roleOpt !== undefined && !["owner", "editor", "viewer"].includes(roleOpt)) die("--role 只能是 owner、editor 或 viewer（工作区成员的三档；不写 = 读者）");
  if (originOpt !== "host" && originOpt !== "port") die("--origin 只能是 host（缺省：每一版一个 *.localhost 名字）或 port（每开一页起一个回环端口）");
  if (cacheOpt === true) die("--cache 后面要跟目录");
  const offline = has("offline"), cacheDir = typeof cacheOpt === "string" ? resolve(cacheOpt) : serveAssetCacheDir();
  let viewer;
  try {
    viewer = createLpzViewer(file, { as: asOpt ?? null, role: roleOpt ?? null, offline, cacheDir, origin: originOpt, log: say });
    if (!has("no-verify")) { const r = await viewer.ar.verify(); say(`✓ 归档核对通过：${r.files + 1} 个文件的大小与 sha256 都对（解压后 ${lpzSize(r.bytes)}）`); }
    else say("  没有先整份核对（--no-verify）：每个文件第一次用到时再对清单里的 sha256，对不上的不出。");
  } catch (e) { await refuse(e); }
  let at;
  try { at = await viewer.listen({ port }); } catch (e) { die(e?.code === "EADDRINUSE" ? `端口 ${port} 已经被占用（127.0.0.1 或 ::1 上）—— 换一个：--port <端口>（0 = 随便挑一个空闲的）` : `起不了服务：${e?.message || e}`); }
  const m = viewer.ar.manifest, first = [...viewer.index.labels.keys()][0], have = createServeAssets({ cacheDir, offline: true }).status();
  say(`✓ 归档查看器：${at.url}  （${LPZ_SCOPE_WORD[m.scope.kind] ?? m.scope.kind}「${m.scope.name}」，${m.counts.pages} 页；只读，只绑本机回环地址；Ctrl+C 停）`);
  say(`  每一版的正文在它自己的源上${first ? `，如 ${originOpt === "port" ? "http://127.0.0.1:<另一个端口>/" : `http://${first}.localhost:${at.port}/`}` : ""}  —— ${originOpt === "port" ? "每开一页起一个回环端口（每次随机挑）" : "名字里的随机串每次启动都换；*.localhost 是保留的回环域名，不用改 hosts；浏览器解析不了时外框页会自动改用端口，也可以加 --origin port"}`);
  if (originOpt === "port") say("  ! 用端口分源比缺省的方式弱：cookie 不分端口，归档里的页面能读写 127.0.0.1 名下的 cookie，也能带着它们向这台机器上别的 127.0.0.1 服务发请求。看不放心的归档时用无痕窗口或单独的浏览器资料。");
  say(`  正文身份：${asOpt || roleOpt ? `--as ${asOpt ?? "（没写）"} --role ${roleOpt ?? "（没写）"}，按每一页归档里对得上的那个人算，侧栏会写明` : "匿名读者"}  —— 换人：--as 名字|读者编号|成员 id [--role owner|editor|viewer]`);
  say(`  引擎缓存（${cacheDir}）：deck ${have.deck ? "✓" : "—"} · PDF ${have.pdf ? "✓" : "—"}${offline ? "  —— 离线：这个进程绝不联网（缺的引擎先联网跑一次 serve --prefetch）" : "  —— 缓存里有就不联网；serve --prefetch 一次取齐"}`);
  say("  写不了：append / withdraw / upload / insert / update / remove 都按线上「这张表不收」的形状拒绝，归档文件一个字节不动。要能写：unpack 出来再 serve。");
  process.on("SIGINT", () => { viewer.close().finally(() => process.exit(0)); });
}

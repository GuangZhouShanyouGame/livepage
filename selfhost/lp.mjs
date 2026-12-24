#!/usr/bin/env node
// lp — operator CLI for a self-hosted LivePage (活页) instance. Zero dependencies, Node >= 20, nothing to install.
//
//   node lp.mjs deploy plan  [--target compose|aliyun] [inputs]    prerequisites, inputs, exactly what will be created (+ a cost ESTIMATE
//                                                                  for cloud). Writes nothing to any cloud. aliyun: terraform init + plan,
//                                                                  the plan is saved and is the only thing `apply` will apply.
//   node lp.mjs deploy apply [--target compose|aliyun] --yes       compose: env/secret files (only if missing) → docker compose up → health
//                                                                  → first owner → disable bootstrap → doctor.
//                                                                  aliyun: terraform apply of the SAVED plan → next steps → doctor.
//   node lp.mjs doctor --base <url> [--token-file <file>] [--strict]
//                                                                  the self-check that defines "deployed successfully". Safe on a live
//                                                                  instance: what it creates it deletes again (or names as leftovers).
//   node lp.mjs upgrade [--image <ref>] --yes                      compose: new image → backup (DB dump, files, env) → start (migrations)
//                                                                  → health → doctor; prints the rollback command.
//   node lp.mjs upgrade --rollback <backup dir> --yes              compose: put that backup back (DB, files, env files, previous image).
//   node lp.mjs upgrade --target aliyun                            prints the module's upgrade path (changes nothing).
//
// Common flags: --json (one JSON object on stdout, progress on stderr) · --yes · --verbose · --dir <selfhost dir> · --help
// Exit codes: 0 ok · 1 a check / step failed · 2 usage · 3 refused (no --yes, hosted service, stale plan, unsafe)
//             4 prerequisite missing (docker / terraform / disk / port) · 5 needs input from a human (domain, cert, image …)
//             6 deployed, but the self-check (doctor) did not pass
// Secrets (generated passwords, tokens) are never printed: they live in files with mode 600 and every line of output is redacted.
// Agent guide: SKILL.md next to this file. Licence: Apache-2.0 (same as the rest of this directory).
import { spawn } from "node:child_process";
import { createHash, randomBytes as nodeRandomBytes } from "node:crypto";
import { chmodSync, copyFileSync, createReadStream, createWriteStream, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, statfsSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, connect } from "node:net";
import { tmpdir, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createGunzip, createGzip } from "node:zlib";

export const LP_VERSION = "0.1.0";
export const EXIT = Object.freeze({ OK: 0, FAIL: 1, USAGE: 2, REFUSED: 3, PREREQ: 4, NEEDS_INPUT: 5, DOCTOR_FAILED: 6 });
const HERE = dirname(fileURLToPath(import.meta.url));
const UA = `livepage-lp/${LP_VERSION} (self-check)`;
const MIN = { node: "20.0.0", docker: "24.0.0", compose: "2.24.0", terraform: "1.6.0" };
/** The image name compose.yml builds / runs. Upgrade and rollback retag it. */
export const COMPOSE_IMAGE = "livepage-space:selfhost";
const OBJECTS_DIR = "/var/lib/livepage/objects";

// ── Hosted service refusal ───────────────────────────────────────────────────────────────────────────
// lp is for instances you run yourself. The vendor's hosted service lives on these public domains: lp refuses to deploy to,
// upgrade, or run the self-check's write loop against them (no one should "self-check" by creating pages on someone else's service).
export const HOSTED_SUFFIXES = Object.freeze(["24haowan.com", "getlivepage.com", "24hw.cn"]);
const hostOf = (h) => String(h || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
export const isVendorHosted = (host) => { const h = hostOf(host); return !!h && HOSTED_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`)); };
export const isLoopbackHost = (host) => { const h = hostOf(host); return h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127\.\d+\.\d+\.\d+$/.test(h); };

// ── Small utilities ──────────────────────────────────────────────────────────────────────────────────
export const versionGte = (a, b) => {
  const pa = String(a || "").replace(/^v/, "").split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = String(b).split(".").map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0); }
  return true;
};
const sha256File = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
export const stamp = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const GiB = 1024 ** 3;

// ── Redaction ────────────────────────────────────────────────────────────────────────────────────────
// Every byte lp prints goes through one redactor: the exact secret values lp has seen (read from .env, generated, minted tokens)
// plus shapes that are secrets whatever their value (API tokens, Bearer headers, KEY=value of secret-ish keys, passwords in URLs).
const SECRET_KEY = /\b([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|ACCESS_KEY(?:_ID)?|PRIVATE_KEY)[A-Z0-9_]*)(\s*[=:]\s*)("?)([^\s"',;]+)/g;
const SECRET_NAME = /SECRET|TOKEN|PASSWORD|PASSWD|ACCESS_KEY|PRIVATE_KEY/;
export const makeRedactor = (secrets = new Set()) => (input) => {
  let s = String(input ?? "");
  for (const v of [...secrets].filter((x) => typeof x === "string" && x.length >= 8).sort((a, b) => b.length - a.length)) s = s.split(v).join("[redacted]");
  return s
    .replace(/sk-space-[A-Za-z0-9_-]{4,}/g, "sk-space-[redacted]")
    .replace(/\b(Bearer\s+)(?!\[redacted\])[^\s"',]+/gi, "$1[redacted]")
    .replace(/\b(x-(?:bootstrap|internal)-token\s*:\s*)[^\s"',]+/gi, "$1[redacted]")
    .replace(/\b((?:mysql|redis|rediss|postgres(?:ql)?|mongodb):\/\/[^:@/\s]*:)[^@\s]+@/gi, "$1[redacted]@")
    .replace(SECRET_KEY, (m, k, sep, q, v) => (v === "[redacted]" || /^\$\{?|^<|^\[/.test(v) ? m : `${k}${sep}${q}[redacted]`));
};

// ── Process execution (injectable) ───────────────────────────────────────────────────────────────────
/**
 * Runs a command without a shell and without a terminal (stdin is closed unless `input` / `stdinFile` is given).
 * o: { cwd, env (merged over process.env), input, stdinFile, gunzipStdin, stdoutFile, gzipStdout, timeoutMs, onLine, maxBuffer }
 * Resolves { code, stdout, stderr, timedOut } — never rejects. code 127 = command not found.
 */
export const realExec = (cmd, args, o = {}) => new Promise((done) => {
  const wantsStdin = o.input != null || !!o.stdinFile;
  let child;
  try { child = spawn(cmd, args, { cwd: o.cwd, env: o.env ? { ...process.env, ...o.env } : process.env, stdio: [wantsStdin ? "pipe" : "ignore", "pipe", "pipe"], windowsHide: true }); }
  catch (e) { done({ code: 127, stdout: "", stderr: String(e?.message || e), timedOut: false }); return; }
  const cap = o.maxBuffer ?? 64 * 1024 * 1024;
  const out = [], err = []; let outLen = 0, errLen = 0, timedOut = false, settled = false, spawnErr = null;
  const lines = (stream) => { let rest = ""; return (buf) => { if (!o.onLine) return; rest += buf.toString("utf8"); const parts = rest.split(/\r?\n/); rest = parts.pop(); for (const l of parts) o.onLine(l, stream); }; };
  const errLine = lines("stderr"), outLine = lines("stdout");
  child.stderr.on("data", (b) => { errLine(b); if (errLen < cap) { err.push(b); errLen += b.length; } });
  let sinkDone = Promise.resolve();
  if (o.stdoutFile) {
    const file = createWriteStream(o.stdoutFile, { mode: 0o600 });
    sinkDone = (o.gzipStdout ? pipeline(child.stdout, createGzip(), file) : pipeline(child.stdout, file)).catch((e) => { spawnErr = spawnErr || e; });
  } else child.stdout.on("data", (b) => { outLine(b); if (outLen < cap) { out.push(b); outLen += b.length; } });
  if (wantsStdin) {
    child.stdin.on("error", () => { /* the child may exit before reading everything; its exit code says what happened */ });
    if (o.stdinFile) pipeline(...[createReadStream(o.stdinFile), ...(o.gunzipStdin ? [createGunzip()] : []), child.stdin]).catch(() => {});
    else child.stdin.end(o.input);
  }
  const timer = o.timeoutMs ? setTimeout(() => { timedOut = true; child.kill("SIGTERM"); setTimeout(() => child.kill("SIGKILL"), 5000).unref(); }, o.timeoutMs) : null;
  const finish = async (code) => {
    if (settled) return; settled = true;
    if (timer) clearTimeout(timer);
    await sinkDone;
    done({ code: spawnErr && code === 0 ? 1 : code, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") + (spawnErr ? `\n${spawnErr.message}` : ""), timedOut });
  };
  child.on("error", (e) => { if (e?.code === "ENOENT") finish(127); else { spawnErr = e; finish(126); } });
  child.on("close", (code, signal) => finish(code ?? (signal ? 128 : 1)));
});

const realPortFree = (host, port) => new Promise((res) => {
  const s = createServer();
  s.once("error", (e) => res(e?.code === "EADDRINUSE" || e?.code === "EACCES" ? false : null));
  s.listen({ host, port, exclusive: true }, () => s.close(() => res(true)));
});
const realTcpOpen = (host, port, timeoutMs = 2500) => new Promise((res) => {
  const sock = connect({ host, port });
  const end = (v) => { sock.destroy(); res(v); };
  sock.setTimeout(timeoutMs, () => end(false));
  sock.once("connect", () => end(true));
  sock.once("error", () => end(false));
});

// ── Output ───────────────────────────────────────────────────────────────────────────────────────────
const MARK = { pass: "✓", fail: "✗", warn: "!", skip: "-", info: "·" };
/** status: pass | fail | warn | skip | info. kind: prereq | input | step | check. */
export const check = (id, status, summary, extra = {}) => ({ id, status, summary, ...extra });

const createOutput = ({ json, verbose, stdout, stderr, redact }) => {
  const progressTo = json ? stderr : stdout;
  const write = (stream, s) => stream.write(`${redact(s)}\n`);
  return {
    redact,
    verbose,
    say: (s) => write(progressTo, s),
    warn: (s) => write(stderr, s),
    check: (c) => {
      write(progressTo, `  ${MARK[c.status] || "?"} ${c.id.padEnd(18)} ${c.summary}`);
      if (c.hint && c.status !== "pass") write(progressTo, `      → ${c.hint}`);
    },
    stream: (line) => { if (verbose) write(stderr, `    | ${line}`); },
    result: (obj) => { if (json) stdout.write(`${redact(JSON.stringify(obj, null, 2))}\n`); },
  };
};

const exitFromChecks = (checks) => {
  if (checks.some((c) => c.status === "fail" && c.refused)) return EXIT.REFUSED;
  if (checks.some((c) => c.status === "fail" && c.kind === "prereq")) return EXIT.PREREQ;
  if (checks.some((c) => c.status === "fail" && c.kind === "input")) return EXIT.NEEDS_INPUT;
  if (checks.some((c) => c.status === "fail")) return EXIT.FAIL;
  return EXIT.OK;
};

// ── .env handling ────────────────────────────────────────────────────────────────────────────────────
export const parseEnvText = (text) => {
  const m = new Map();
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i <= 0) continue;
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    m.set(line.slice(0, i).trim(), v);
  }
  return m;
};
/** Sets KEY=value on the first uncommented KEY= line (appends if absent). Only used to clear BOOTSTRAP_TOKEN after the first owner exists. */
export const setEnvKey = (text, key, value) => {
  const re = new RegExp(`^${key}=.*$`, "m");
  return re.test(text) ? text.replace(re, `${key}=${value}`) : `${text.replace(/\n?$/, "\n")}${key}=${value}\n`;
};
/** The five secrets init.sh generates — same names, same shape (64 hex characters each). */
export const SECRET_KEYS = Object.freeze(["SESSION_SECRET", "BOOTSTRAP_TOKEN", "OPS_INTERNAL_TOKEN", "MYSQL_PASSWORD", "MYSQL_ROOT_PASSWORD"]);
export const renderEnvFile = ({ siteUrl, contentBase = "", bind = "127.0.0.1", port = 8092, randomBytes = nodeRandomBytes, now = new Date() }) => {
  const values = {};
  for (const k of SECRET_KEYS) {
    const v = Buffer.from(randomBytes(32)).toString("hex");
    if (!/^[0-9a-f]{64}$/.test(v)) throw new Error(`could not generate a random value for ${k}`);
    values[k] = v;
  }
  if (new Set(Object.values(values)).size !== SECRET_KEYS.length) throw new Error("random generator returned repeated values");
  const text = [
    `# LivePage self-hosted — generated by lp deploy apply on ${now.toISOString()} (same layout as init.sh; every key is explained in .env.example).`,
    "# This machine's own secrets: do not commit, do not share. Back it up together with the data (SESSION_SECRET must survive a restore).",
    "",
    `SITE_URL=${siteUrl}`,
    `CONTENT_BASE=${contentBase}`,
    `CONTENT_LINKS=${contentBase ? "1" : ""}`,
    `LIVEPAGE_BIND=${bind}`,
    `LIVEPAGE_PORT=${port}`,
    "TRUSTED_PROXY_CIDRS=",
    "",
    ...SECRET_KEYS.map((k) => `${k}=${values[k]}`),
    "",
  ].join("\n");
  return { text, secrets: Object.values(values) };
};
/** Switches lp turns on in a NEW space.env: .lpz export / import (data portability; the self-check exports and dry-run imports a page). */
export const SPACE_ENV_DEFAULT = [
  "# LivePage self-hosted — optional switches for the space container, created by lp deploy apply (see space.env.example for every other one).",
  "# Archive export / import (.lpz): lets the workspace owner take all data out, and bring a workspace in. lp doctor exercises both.",
  "SPACE_ARCHIVE_IMPORT=on",
  "SPACE_ARCHIVE_EXPORT_WORKSPACES=*",
  "",
].join("\n");

/** Creates `file` with `text`, mode 600, only if it does not exist yet (temp file + hard link: never overwrites, never half-written). */
export const writeNewSecretFile = (file, text) => {
  const tmp = `${file}.lp-${process.pid}-${nodeRandomBytes(4).toString("hex")}`;
  writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
  try { chmodSync(tmp, 0o600); linkSync(tmp, file); } finally { try { unlinkSync(tmp); } catch { /* already gone */ } }
};
/** Replaces an existing file atomically, keeping mode 600 (used only to clear BOOTSTRAP_TOKEN). */
const replaceSecretFile = (file, text) => {
  const tmp = `${file}.lp-${process.pid}-${nodeRandomBytes(4).toString("hex")}`;
  writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
};

// ── Context ──────────────────────────────────────────────────────────────────────────────────────────
const makeCtx = (opts, deps) => {
  const dir = resolve(opts.dir || deps.env.LP_DIR || HERE);
  const secrets = new Set();
  const redact = makeRedactor(secrets);
  const out = createOutput({ json: !!opts.json, verbose: !!opts.verbose, stdout: deps.stdout, stderr: deps.stderr, redact });
  const stateDir = resolve(opts["state-dir"] || deps.env.LP_STATE_DIR || join(dir, ".lp"));
  return {
    dir, stateDir, secrets, out,
    composeFile: join(dir, "compose.yml"), envFile: join(dir, ".env"), spaceEnvFile: join(dir, "space.env"),
    tfDir: resolve(opts["tf-dir"] || join(dir, "terraform", "aliyun", "m")),
    project: opts.project || null,
    exec: deps.exec, fetch: deps.fetch, env: deps.env, now: deps.now, sleep: deps.sleep, randomBytes: deps.randomBytes,
    portFree: deps.portFree, tcpOpen: deps.tcpOpen, statfs: deps.statfs, totalmem: deps.totalmem, isTTY: deps.isTTY, ask: deps.ask,
    nodeVersion: deps.nodeVersion, execPath: deps.execPath,
  };
};
const readEnvFile = (ctx, file) => {
  if (!existsSync(file)) return null;
  const m = parseEnvText(readFileSync(file, "utf8"));
  for (const [k, v] of m) if (SECRET_NAME.test(k) && v) ctx.secrets.add(v);
  return m;
};
const ensureStateDir = (ctx) => { mkdirSync(ctx.stateDir, { recursive: true, mode: 0o700 }); try { chmodSync(ctx.stateDir, 0o700); } catch { /* best effort */ } return ctx.stateDir; };
const ownerTokenFile = (ctx) => join(ctx.stateDir, "owner-token");

/** docker compose with this directory's compose.yml (it reads the .env next to it). */
const compose = (ctx, args, o = {}) => ctx.exec("docker", ["compose", ...(ctx.project ? ["-p", ctx.project] : []), "-f", ctx.composeFile, ...args], { cwd: ctx.dir, timeoutMs: 120_000, ...o });
const composeCmdline = (ctx) => `docker compose ${ctx.project ? `-p ${ctx.project} ` : ""}-f ${ctx.composeFile}`;
const tail = (s, n = 15) => String(s || "").trim().split(/\r?\n/).slice(-n).join("\n");
export const parseComposePs = (text) => {
  const t = String(text || "").trim();
  if (!t) return [];
  try { const j = JSON.parse(t); return Array.isArray(j) ? j : [j]; }
  catch { return t.split(/\r?\n/).filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); }
};
const composeServices = async (ctx) => {
  const r = await compose(ctx, ["ps", "--all", "--format", "json"]);
  return r.code === 0 ? parseComposePs(r.stdout) : null;
};

// ── Confirmation ─────────────────────────────────────────────────────────────────────────────────────
const confirm = async (ctx, opts, what) => {
  if (opts.yes) return true;
  if (!opts.json && ctx.isTTY && ctx.ask) {
    const a = await ctx.ask(`${what}\nType "yes" to continue: `);
    return String(a || "").trim().toLowerCase() === "yes";
  }
  return false;
};

// ═════════════════════════════════════════════════════════════════════════════════════════════════════
// deploy plan — compose
// ═════════════════════════════════════════════════════════════════════════════════════════════════════
const COMPOSE_CREATES = (o) => ({
  services: [
    { name: "space", what: o.image ? `LivePage app container from ${o.image} (pulled, tagged ${COMPOSE_IMAGE})` : `LivePage app container, image ${COMPOSE_IMAGE} built from this checkout (~1 GB, needs ~4 GB free RAM while building)`, restart: "unless-stopped" },
    { name: "mysql", what: "MySQL 8.0 (image pinned in compose.yml), only reachable inside the compose network" },
    { name: "redis", what: "Redis 7.4 (image pinned in compose.yml), only reachable inside the compose network" },
    { name: "objects-init", what: "one-shot: gives the file volume to the app user (uid 1001), then exits" },
  ],
  volumes: [
    { name: "mysql-data", holds: "accounts, workspaces, pages and versions, data tables, read statistics — back it up" },
    { name: "objects", holds: "the published files themselves — back it up" },
    { name: "redis-data", holds: "rate-limit counters, caches, sign-in in progress — rebuildable" },
  ],
  ports: [{ host: `${o.bind}:${o.port}`, container: 8092, note: o.bind === "127.0.0.1" ? "loopback only: put your HTTPS reverse proxy in front for other machines" : "⚠ not loopback: anyone who reaches this address bypasses your proxy" }],
  database_ports_published: false,
});

const siteChecks = (o) => {
  const checks = [];
  let u = null;
  try { u = new URL(o.siteUrl); } catch { /* below */ }
  if (!u || !/^https?:$/.test(u.protocol) || u.pathname.replace(/\/$/, "") || u.search) {
    checks.push(check("site-url", "fail", `--site-url ${JSON.stringify(o.siteUrl)} is not an origin like https://livepage.example.com`, { kind: "input", hint: "pass the entry address people and agents will use, without a path" }));
    return { checks, u: null };
  }
  if (isVendorHosted(u.hostname)) {
    checks.push(check("site-url", "fail", `${u.hostname} belongs to the vendor's hosted LivePage service — lp only deploys instances you run yourself`, { kind: "input", refused: true, hint: "use your own domain" }));
    return { checks, u };
  }
  const loop = isLoopbackHost(u.hostname);
  if (!loop && u.protocol !== "https:") {
    checks.push(check("site-url", "fail", `${u.origin} is not localhost, so it must be https:// (the app refuses to start otherwise; sign-in cookies need HTTPS)`, { kind: "input", hint: "ask the human for the HTTPS domain + certificate, or deploy as http://localhost:<port> for a local trial" }));
  } else if (loop && u.protocol === "http:" && Number(u.port || 80) !== Number(o.port)) {
    checks.push(check("site-url", "fail", `${u.origin} and --port ${o.port} disagree: without a proxy the port in SITE_URL must be the published port`, { kind: "input", hint: `use --site-url http://localhost:${o.port} or --port ${u.port || 80}` }));
  } else {
    checks.push(check("site-url", "pass", loop ? `${u.origin} (local trial on this machine; Chrome / Edge keep the sign-in cookie on localhost)` : `${u.origin}`, { kind: "input" }));
  }
  if (o.contentBase) {
    if (u.protocol !== "https:") checks.push(check("content-base", "fail", "a content domain only works over HTTPS (page links are always https://)", { kind: "input", hint: "drop --content-base for a local trial" }));
    else if (isVendorHosted(o.contentBase)) checks.push(check("content-base", "fail", `${o.contentBase} belongs to the vendor's hosted service`, { kind: "input", refused: true }));
    else if (hostOf(o.contentBase) === hostOf(u.host) || hostOf(u.hostname).endsWith(`.${hostOf(o.contentBase).replace(/:\d+$/, "")}`)) checks.push(check("content-base", "fail", "the content domain must be a different site from the entry domain (pages must not reach the console's cookies)", { kind: "input" }));
    else checks.push(check("content-base", "pass", `pages on https://<workspace>.${o.contentBase}`, { kind: "input" }));
  } else if (!loop) {
    checks.push(check("content-base", "warn", "no content domain: pages are served from the entry domain in a sandboxed iframe (fewer page features)", { kind: "input", hint: "for production pass --content-base pages.example.com (needs *.pages.example.com DNS + a wildcard certificate)" }));
  }
  if (!loop && u.protocol === "https:") {
    checks.push(check("tls", "info", `TLS terminates at YOUR reverse proxy (proxy/Caddyfile or proxy/nginx.conf); lp configures no certificates. Needed: a certificate for ${u.hostname}${o.contentBase ? ` and a wildcard certificate for *.${o.contentBase}` : ""}, DNS pointing at this machine, the proxy forwarding to ${o.bind}:${o.port}, and TRUSTED_PROXY_CIDRS in .env`, { kind: "input" }));
  }
  return { checks, u };
};

export const planCompose = async (ctx, opts) => {
  const checks = [];
  const existing = readEnvFile(ctx, ctx.envFile);
  const ex = (k) => (existing && existing.has(k) ? existing.get(k) : undefined);
  // Inputs: an existing .env wins (lp never rewrites it); flags only fill what is not decided yet, and contradictions are refused.
  const o = {
    siteUrl: opts["site-url"] ?? ex("SITE_URL") ?? `http://localhost:${opts.port ?? ex("LIVEPAGE_PORT") ?? 8092}`,
    contentBase: opts["content-base"] ?? ex("CONTENT_BASE") ?? "",
    port: Number(opts.port ?? ex("LIVEPAGE_PORT") ?? 8092),
    bind: opts.bind ?? ex("LIVEPAGE_BIND") ?? "127.0.0.1",
    image: opts.image || null,
  };
  if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) checks.push(check("port", "fail", `--port ${opts.port} is not a TCP port`, { kind: "input" }));

  // prerequisites
  const nodeOk = versionGte(ctx.nodeVersion, MIN.node);
  checks.push(check("node", nodeOk ? "pass" : "fail", `Node ${ctx.nodeVersion} (need ≥ ${MIN.node})`, { kind: "prereq" }));
  const dv = await ctx.exec("docker", ["version", "--format", "{{.Server.Version}}"], { timeoutMs: 30_000 });
  if (dv.code === 127) checks.push(check("docker", "fail", "docker is not installed", { kind: "prereq", hint: "install Docker Engine 24+ with the compose plugin (https://docs.docker.com/engine/install/)" }));
  else if (dv.code !== 0) checks.push(check("docker", "fail", `docker daemon not reachable: ${tail(dv.stderr, 1)}`, { kind: "prereq", hint: "start Docker, and run lp as a user allowed to use it" }));
  else checks.push(check("docker", versionGte(dv.stdout.trim(), MIN.docker) ? "pass" : "fail", `Docker Engine ${dv.stdout.trim()} (need ≥ ${MIN.docker})`, { kind: "prereq" }));
  let composeOk = false;
  if (dv.code !== 127) {
    const cv = await ctx.exec("docker", ["compose", "version", "--short"], { timeoutMs: 30_000 });
    composeOk = cv.code === 0 && versionGte(cv.stdout.trim(), MIN.compose);
    checks.push(check("compose", composeOk ? "pass" : "fail", cv.code === 0 ? `docker compose ${cv.stdout.trim()} (need ≥ ${MIN.compose})` : "the docker compose plugin is missing", { kind: "prereq", hint: "install / update the compose v2 plugin" }));
  }
  try {
    const fs = ctx.statfs(ctx.dir);
    const free = Number(fs.bavail) * Number(fs.bsize);
    const need = o.image ? 3 : 5;
    checks.push(check("disk", free >= need * GiB ? "pass" : free >= 2 * GiB ? "warn" : "fail", `${(free / GiB).toFixed(1)} GiB free where lp keeps state and backups (want ≥ ${need} GiB; Docker's own disk needs room for the image too)`, { kind: "prereq" }));
  } catch (e) { checks.push(check("disk", "warn", `could not read free disk space: ${e.message}`, { kind: "prereq" })); }
  const mem = ctx.totalmem();
  if (!o.image) checks.push(check("memory", mem >= 4 * GiB ? "pass" : "warn", `${(mem / GiB).toFixed(1)} GiB RAM (building the image needs ~4 GB; with less, build elsewhere and pass --image)`, { kind: "prereq" }));

  // state of an existing deployment
  let running = false;
  if (composeOk) {
    const svc = await composeServices(ctx);
    const space = svc?.find((s) => s.Service === "space");
    running = !!space && /running/i.test(space.State || "");
    checks.push(check("existing", "info", space ? `this directory already has a deployment: space is ${space.State}${space.Health ? ` (${space.Health})` : ""} — apply will bring it to the desired state, data volumes are kept` : "no deployment of this compose project yet", { kind: "state" }));
  }
  if (Number.isInteger(o.port) && !running) {
    const free = await ctx.portFree(o.bind === "0.0.0.0" ? "0.0.0.0" : o.bind, o.port);
    if (free === false) checks.push(check("port", "fail", `${o.bind}:${o.port} is already in use`, { kind: "prereq", hint: "pick another one with --port (and the same port in --site-url)" }));
    else if (free === null) checks.push(check("port", "warn", `could not test ${o.bind}:${o.port}`, { kind: "prereq" }));
    else checks.push(check("port", "pass", `${o.bind}:${o.port} is free`, { kind: "prereq" }));
  }
  if (o.bind !== "127.0.0.1" && o.bind !== "localhost") checks.push(check("bind", "warn", `LIVEPAGE_BIND=${o.bind}: the app port is reachable without your proxy`, { kind: "input", hint: "keep 127.0.0.1 and put a reverse proxy in front" }));

  // inputs
  checks.push(...siteChecks(o).checks);
  if (existing) {
    const clash = [["SITE_URL", "site-url", o.siteUrl], ["CONTENT_BASE", "content-base", o.contentBase], ["LIVEPAGE_PORT", "port", String(o.port)], ["LIVEPAGE_BIND", "bind", o.bind]]
      .filter(([k, flag]) => opts[flag] !== undefined && ex(k) !== undefined && String(opts[flag]) !== ex(k));
    for (const [k, flag] of clash) checks.push(check("env-file", "fail", `.env already says ${k}=${ex(k)} but --${flag} ${opts[flag]} was given; lp never rewrites an existing .env`, { kind: "input", refused: true, hint: `drop --${flag}, or edit ${ctx.envFile} yourself and re-run plan` }));
    const missing = SECRET_KEYS.filter((k) => k !== "BOOTSTRAP_TOKEN" && k !== "OPS_INTERNAL_TOKEN" && !ex(k));
    const weak = SECRET_KEYS.filter((k) => ex(k) && (/^dev-only-/.test(ex(k)) || (k === "SESSION_SECRET" && ex(k).length < 32) || ((k === "BOOTSTRAP_TOKEN" || k === "OPS_INTERNAL_TOKEN") && ex(k).length < 24)));
    if (missing.length || weak.length) checks.push(check("secrets", "fail", `existing .env: ${[...missing.map((k) => `${k} empty`), ...weak.map((k) => `${k} is a sample value or too short`)].join(", ")}`, { kind: "input", hint: "fix those lines in .env (README「换数据库口令」 explains why database passwords cannot simply be changed)" }));
    else if (!clash.length) checks.push(check("env-file", "pass", `${ctx.envFile} exists (keys: ${[...existing.keys()].join(", ")}) — kept as is, values not shown`, { kind: "input" }));
  } else {
    checks.push(check("env-file", "info", `${ctx.envFile} will be created (mode 600): SITE_URL, ports, and five random 64-hex secrets (${SECRET_KEYS.join(", ")})`, { kind: "input" }));
  }
  const spaceEnv = existsSync(ctx.spaceEnvFile);
  if (!spaceEnv && !opts["no-archive"]) checks.push(check("space-env", "info", `${ctx.spaceEnvFile} will be created (mode 600) with SPACE_ARCHIVE_IMPORT=on, SPACE_ARCHIVE_EXPORT_WORKSPACES=* (.lpz export / import; --no-archive to skip)`, { kind: "input" }));
  else if (spaceEnv) {
    const se = readEnvFile(ctx, ctx.spaceEnvFile);
    const arch = se.get("SPACE_ARCHIVE_IMPORT") === "on" && !!se.get("SPACE_ARCHIVE_EXPORT_WORKSPACES");
    checks.push(check("space-env", arch ? "pass" : "info", `${ctx.spaceEnvFile} exists — kept as is${arch ? "" : " (archive export / import not switched on: the self-check will skip those steps)"}`, { kind: "input" }));
  }
  checks.push(check("image", "info", o.image ? `pull ${o.image} and tag it ${COMPOSE_IMAGE} (it must be a LivePage server image for this CPU architecture)` : `build ${COMPOSE_IMAGE} from this checkout (first build fetches base images and npm packages; ~10 minutes)`, { kind: "input" }));
  return { target: "compose", inputs: o, running, checks, creates: COMPOSE_CREATES(o) };
};

// ═════════════════════════════════════════════════════════════════════════════════════════════════════
// deploy plan — aliyun (terraform module in terraform/aliyun)
// ═════════════════════════════════════════════════════════════════════════════════════════════════════
// Monthly cost ESTIMATE, copied from terraform/aliyun/README.md「建了什么、花多少钱」(the test keeps both in step). Not a quote:
// prices depend on region, size and promotions; two of the largest items were never checked against official price pages.
export const ALIYUN_COST_ESTIMATE = Object.freeze({
  label: "ESTIMATE — order of magnitude for the module defaults, not a quote",
  source: "terraform/aliyun/README.md「建了什么、花多少钱」",
  rows: [
    { resource: "VPC, 4 vSwitches, 1 security group", types: ["alicloud_vpc", "alicloud_vswitch", "alicloud_security_group"], monthly: "免费", price_source: "—" },
    { resource: "ECS × 1, ecs.u1-c1m2.large, pay-as-you-go", types: ["alicloud_instance"], monthly: "约 ¥250（按 ¥0.351/时）；包月约 ¥170", price_source: "未核对官方页：取自社区整理的价格表" },
    { resource: "ECS system disk, 40 GiB ESSD", types: ["alicloud_instance"], monthly: "约 ¥20–40", price_source: "未核对：按常见单价估" },
    { resource: "RDS MySQL 8.0, Basic, 2 vCPU 4 GB", types: ["alicloud_db_instance"], monthly: "约 ¥235（按 ¥0.326/时）；包月约 ¥156", price_source: "未核对官方页：取自社区整理的价格表" },
    { resource: "RDS storage, 20 GB ESSD", types: ["alicloud_db_instance"], monthly: "约 ¥20", price_source: "未核对：按常见单价估" },
    { resource: "Redis 7.0, 1 GB standard (primary/replica)", types: ["alicloud_kvstore_instance"], monthly: "约 ¥150（¥0.21/时）", price_source: "https://help.aliyun.com/zh/redis/product-overview/resource-plan-overview/" },
    { resource: "ALB instance, Standard edition", types: ["alicloud_alb_load_balancer"], monthly: "约 ¥106（¥0.147/时）", price_source: "https://help.aliyun.com/zh/slb/application-load-balancer/alb-billing-rules" },
    { resource: "ALB capacity units (LCU)", types: ["alicloud_alb_load_balancer"], monthly: "低流量约 1 LCU ≈ ¥35（¥0.049/LCU/时）", price_source: "https://help.aliyun.com/zh/slb/application-load-balancer/alb-billing-rules (1 LCU is an assumption)" },
    { resource: "ALB public IPs × 2", types: ["alicloud_alb_load_balancer"], monthly: "约 ¥29（2 × ¥0.02/时）", price_source: "https://help.aliyun.com/zh/eip/pay-as-you-go/" },
    { resource: "Internet traffic (ALB, ECS, OSS egress)", types: [], monthly: "看用量", price_source: "未列单价" },
    { resource: "OSS private bucket", types: ["alicloud_oss_bucket"], monthly: "量小时几元", price_source: "未核对" },
    { resource: "RAM user + policy + AccessKey", types: ["alicloud_ram_user"], monthly: "免费", price_source: "—" },
  ],
  total_pay_as_you_go: "¥850–950 / 月（按量）",
  total_subscription: "ECS 与 RDS 改包年包月后约 ¥700–800",
  excludes: "流量费另计",
});
/** Resource types whose deletion or replacement destroys data. A plan that deletes / replaces one is only applied with --allow-data-loss. */
export const DATA_RESOURCE_TYPES = Object.freeze(["alicloud_db_instance", "alicloud_db_database", "alicloud_db_account", "alicloud_kvstore_instance", "alicloud_oss_bucket"]);

/** Light checks of terraform.tfvars before spending a terraform run on it (terraform validates everything for real). */
export const tfvarsChecks = (text) => {
  const live = String(text).split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");
  const val = (k) => { const m = new RegExp(`^\\s*${k}\\s*=\\s*"([^"]*)"`, "m").exec(live); return m ? m[1] : null; };
  const has = (k) => new RegExp(`^\\s*${k}\\s*=`, "m").test(live);
  const checks = [];
  const image = val("image");
  if (!image || /REPLACE_ME/.test(image)) checks.push(check("image", "fail", "terraform.tfvars has no real `image` yet", { kind: "input", hint: "ask the human which registry the ECS instances can pull from; build + push the image (terraform/aliyun/README.md「镜像从哪来」) and put its …@sha256 digest in `image`" }));
  else checks.push(check("image", /@sha256:[0-9a-f]{64}$/.test(image) ? "pass" : "warn", image.includes("@sha256:") ? "image pinned by digest" : `image ${image} is a tag, not a digest`, { kind: "input", hint: "prefer …@sha256:<digest>: every rebuild of the instance then gets the same bytes" }));
  for (const k of ["region", "zone_ids"]) if (!has(k)) checks.push(check(k, "fail", `terraform.tfvars has no ${k}`, { kind: "input" }));
  const domain = val("entry_domain"), content = val("content_base");
  for (const d of [domain, content]) if (d && isVendorHosted(d)) checks.push(check("domain", "fail", `${d} belongs to the vendor's hosted LivePage service`, { kind: "input", refused: true }));
  if (domain) {
    if (!has("certificate_ids")) checks.push(check("tls", "fail", `entry_domain ${domain} is set but certificate_ids is not`, { kind: "input", hint: "upload the certificates to Certificate Management Service and list their ids (<id>-<region>)" }));
    else checks.push(check("tls", "pass", `HTTPS on ${domain}${content ? ` and *.${content}` : ""} with your uploaded certificates`, { kind: "input" }));
  } else if (has("http_only_source_cidrs")) {
    checks.push(check("tls", "warn", "plain-HTTP trial on the load balancer's own name: API tokens travel in cleartext, browser sign-in will not work", { kind: "input", hint: "only for a throw-away test stack; real use needs entry_domain + certificate_ids" }));
  } else {
    checks.push(check("tls", "fail", "neither entry_domain + certificate_ids nor http_only_source_cidrs is set", { kind: "input", hint: "ask the human for the domain and certificate (or, for a throw-away trial, their office/VPN egress CIDR for http_only_source_cidrs)" }));
  }
  if (!/SPACE_ARCHIVE_IMPORT/.test(live)) checks.push(check("archive", "info", "extra_env does not switch on .lpz export / import: the self-check will skip those steps", { kind: "input", hint: 'extra_env = { SPACE_ARCHIVE_IMPORT = "on", SPACE_ARCHIVE_EXPORT_WORKSPACES = "*" }' }));
  if (/^\s*deletion_protection\s*=\s*false/m.test(live)) checks.push(check("protection", "warn", "deletion_protection = false: terraform destroy will delete the database and the bucket", { kind: "input" }));
  return checks;
};

export const summarizeTfPlan = (planJson) => {
  const counts = { create: 0, update: 0, delete: 0, replace: 0, "no-op": 0, read: 0 };
  const byType = new Map(); const changes = []; const dataLoss = [];
  for (const rc of planJson?.resource_changes || []) {
    const a = rc.change?.actions || [];
    const action = a.includes("delete") && a.includes("create") ? "replace" : a[0] || "no-op";
    counts[action] = (counts[action] ?? 0) + 1;
    if (action === "no-op" || action === "read") continue;
    changes.push({ address: rc.address, type: rc.type, action });
    const k = `${action} ${rc.type}`; byType.set(k, (byType.get(k) || 0) + 1);
    if ((action === "delete" || action === "replace") && DATA_RESOURCE_TYPES.includes(rc.type)) dataLoss.push(rc.address);
  }
  return { counts, by_type: [...byType].map(([k, n]) => ({ change: k, count: n })), changes, data_loss: dataLoss };
};

const tf = (ctx, args, o = {}) => ctx.exec("terraform", [`-chdir=${ctx.tfDir}`, ...args], { env: { TF_IN_AUTOMATION: "1", TF_INPUT: "0" }, timeoutMs: 30 * 60_000, onLine: (l) => ctx.out.stream(l), ...o });
const planPaths = (ctx) => ({ plan: join(ctx.stateDir, "aliyun.tfplan"), meta: join(ctx.stateDir, "aliyun.plan.json") });
const varFileOf = (ctx, opts) => resolve(opts["var-file"] || join(ctx.tfDir, "terraform.tfvars"));

export const planAliyun = async (ctx, opts) => {
  const checks = [];
  const tv = await ctx.exec("terraform", ["version", "-json"], { timeoutMs: 30_000 });
  let tfVersion = null;
  try { tfVersion = JSON.parse(tv.stdout).terraform_version; } catch { /* below */ }
  if (tv.code === 127) checks.push(check("terraform", "fail", "terraform is not installed", { kind: "prereq", hint: `install Terraform ≥ ${MIN.terraform} (or OpenTofu) — https://developer.hashicorp.com/terraform/install` }));
  else checks.push(check("terraform", tfVersion && versionGte(tfVersion, MIN.terraform) ? "pass" : "fail", `terraform ${tfVersion || "(version unreadable)"} (need ≥ ${MIN.terraform})`, { kind: "prereq" }));
  if (!existsSync(join(ctx.tfDir, "main.tf"))) checks.push(check("module", "fail", `${ctx.tfDir} is not the module's example root`, { kind: "prereq", hint: "--tf-dir <path to terraform/aliyun/m>" }));
  const varFile = varFileOf(ctx, opts);
  if (!existsSync(varFile)) checks.push(check("tfvars", "fail", `${varFile} does not exist`, { kind: "input", hint: `cp ${join(ctx.tfDir, "terraform.tfvars.example")} ${varFile}, then fill region, zone_ids, image and the domain / certificates with the human` }));
  else checks.push(...tfvarsChecks(readFileSync(varFile, "utf8")));
  const credEnv = ["ALIBABA_CLOUD_ACCESS_KEY_ID", "ALICLOUD_ACCESS_KEY", "ALIBABA_CLOUD_PROFILE", "ALICLOUD_PROFILE", "ALIBABA_CLOUD_ECS_METADATA", "ALICLOUD_ECS_ROLE_NAME"].filter((k) => !!ctx.env[k]);
  checks.push(check("credentials", credEnv.length ? "pass" : "warn", credEnv.length ? `credentials come from ${credEnv.join(", ")} (values not read)` : "no Alibaba Cloud credential variable is set; terraform will try the CLI's default profile", { kind: "prereq", hint: "the human exports ALIBABA_CLOUD_ACCESS_KEY_ID / ALIBABA_CLOUD_ACCESS_KEY_SECRET (a RAM user, not the main account) in the shell that runs lp — never paste them into a file or the chat" }));
  const result = { target: "aliyun", checks, tf_dir: ctx.tfDir, var_file: varFile, cost_estimate: ALIYUN_COST_ESTIMATE };
  if (exitFromChecks(checks) !== EXIT.OK) return result;

  ensureStateDir(ctx);
  const { plan, meta } = planPaths(ctx);
  ctx.out.say("· terraform init (downloads the pinned providers) …");
  const init = await tf(ctx, ["init", "-input=false", "-no-color"], { timeoutMs: 15 * 60_000 });
  if (init.code !== 0) { checks.push(check("terraform-init", "fail", `terraform init failed: ${tail(init.stderr || init.stdout, 3)}`, { kind: "prereq" })); return result; }
  checks.push(check("terraform-init", "pass", "providers installed", { kind: "step" }));
  ctx.out.say("· terraform plan (reads your account; creates nothing) …");
  const p = await tf(ctx, ["plan", "-input=false", "-no-color", "-lock-timeout=60s", `-var-file=${varFile}`, `-out=${plan}`]);
  if (p.code !== 0) { checks.push(check("terraform-plan", "fail", `terraform plan failed: ${tail(p.stderr || p.stdout, 6)}`, { kind: "input", hint: "most plan errors are inputs (zones, sizes not on sale, certificate ids): fix terraform.tfvars and re-run" })); return result; }
  try { chmodSync(plan, 0o600); } catch { /* plan file missing is caught below */ }
  const show = await tf(ctx, ["show", "-json", "-no-color", plan], { onLine: undefined, timeoutMs: 5 * 60_000 });
  let summary;
  try { summary = summarizeTfPlan(JSON.parse(show.stdout)); } catch { checks.push(check("terraform-plan", "fail", "could not read the saved plan (terraform show -json)", { kind: "step" })); return result; }
  const c = summary.counts;
  checks.push(check("terraform-plan", "pass", `saved plan: ${c.create} to create, ${c.update} to update, ${c.replace} to replace, ${c.delete} to destroy`, { kind: "step" }));
  if (summary.data_loss.length) checks.push(check("data-loss", "warn", `this plan DELETES or REPLACES data resources: ${summary.data_loss.join(", ")}`, { kind: "step", hint: "apply refuses it unless you pass --allow-data-loss after the human confirmed and a backup exists" }));
  writeFileSync(meta, JSON.stringify({ format: "lp-aliyun-plan/v1", created_at: ctx.now().toISOString(), plan_sha256: sha256File(plan), var_file: varFile, var_file_sha256: sha256File(varFile), tf_dir: ctx.tfDir, summary: { counts: summary.counts, data_loss: summary.data_loss } }, null, 2), { mode: 0o600 });
  return { ...result, plan_file: plan, plan: summary, cost_estimate: c.create > 0 ? ALIYUN_COST_ESTIMATE : null };
};

// ═════════════════════════════════════════════════════════════════════════════════════════════════════
// deploy apply
// ═════════════════════════════════════════════════════════════════════════════════════════════════════
const waitHealthy = async (ctx, timeoutMs, label = "space") => {
  const until = Date.now() + timeoutMs;
  let last = "";
  for (;;) {
    const svc = await composeServices(ctx);
    const s = svc?.find((x) => x.Service === label);
    if (s && s.Health === "healthy") return { ok: true };
    if (s && /exited|dead/i.test(s.State || "")) return { ok: false, why: `${label} ${s.State}` };
    last = s ? `${s.State}${s.Health ? ` / ${s.Health}` : ""}` : "not created";
    if (Date.now() >= until) return { ok: false, why: `${label} not healthy after ${Math.round(timeoutMs / 1000)} s (${last})` };
    await ctx.sleep(5000);
  }
};

/** First owner: POST /internal/bootstrap from INSIDE the app container (loopback, the token never leaves the container). */
const BOOTSTRAP_JS = "fetch('http://127.0.0.1:8092/internal/bootstrap',{method:'POST',headers:{'x-bootstrap-token':process.env.BOOTSTRAP_TOKEN||'','content-type':'application/json'},body:process.argv[1]}).then(async r=>process.stdout.write(JSON.stringify({status:r.status,body:await r.text()})),e=>{process.stdout.write(JSON.stringify({status:0,body:String(e)}));})";

const applyCompose = async (ctx, opts) => {
  const plan = await planCompose(ctx, opts);
  const checks = [...plan.checks];
  for (const c of plan.checks) ctx.out.check(c);
  const blocked = exitFromChecks(checks);
  const result = { target: "compose", checks, site_url: plan.inputs.siteUrl };
  if (blocked !== EXIT.OK) return { ...result, exit: blocked };
  const step = (c) => { checks.push(c); ctx.out.check(c); return c; };
  ensureStateDir(ctx);

  // 1) env files — only when missing
  if (!existsSync(ctx.envFile)) {
    const { text, secrets } = renderEnvFile({ siteUrl: plan.inputs.siteUrl, contentBase: plan.inputs.contentBase, bind: plan.inputs.bind, port: plan.inputs.port, randomBytes: ctx.randomBytes, now: ctx.now() });
    for (const s of secrets) ctx.secrets.add(s);
    writeNewSecretFile(ctx.envFile, text);
    step(check("env-file", "pass", `created ${ctx.envFile} (mode 600, five random secrets — not shown)`, { kind: "step" }));
  } else step(check("env-file", "pass", `kept existing ${ctx.envFile}`, { kind: "step" }));
  if (!existsSync(ctx.spaceEnvFile) && !opts["no-archive"]) { writeNewSecretFile(ctx.spaceEnvFile, SPACE_ENV_DEFAULT); step(check("space-env", "pass", `created ${ctx.spaceEnvFile} (archive export / import on)`, { kind: "step" })); }
  const env = readEnvFile(ctx, ctx.envFile);

  // 2) image + up
  if (opts.image) {
    ctx.out.say(`· docker pull ${opts.image} …`);
    const pull = await ctx.exec("docker", ["pull", opts.image], { timeoutMs: 30 * 60_000, onLine: (l) => ctx.out.stream(l) });
    if (pull.code !== 0) return { ...result, exit: EXIT.FAIL, checks: [...checks, step(check("image", "fail", `docker pull failed: ${tail(pull.stderr, 3)}`, { kind: "step" }))] };
    const tag = await ctx.exec("docker", ["tag", opts.image, COMPOSE_IMAGE]);
    if (tag.code !== 0) return { ...result, exit: EXIT.FAIL, checks: [...checks, step(check("image", "fail", `docker tag failed: ${tail(tag.stderr, 2)}`, { kind: "step" }))] };
  }
  ctx.out.say(`· ${composeCmdline(ctx)} up -d ${opts.image ? "--no-build" : "--build"} (first build ~10 min) …`);
  const up = await compose(ctx, ["up", "-d", opts.image ? "--no-build" : "--build", "--quiet-pull"], { timeoutMs: 60 * 60_000, onLine: (l) => ctx.out.stream(l) });
  if (up.code !== 0) { step(check("compose-up", "fail", `docker compose up failed: ${tail(up.stderr || up.stdout, 8)}`, { kind: "step", hint: `${composeCmdline(ctx)} logs --tail 50 space` })); return { ...result, exit: EXIT.FAIL }; }
  step(check("compose-up", "pass", "containers started (migrations run on start)", { kind: "step" }));
  const h = await waitHealthy(ctx, Number(opts.wait || 900) * 1000);
  if (!h.ok) { step(check("health", "fail", h.why, { kind: "step", hint: `${composeCmdline(ctx)} logs --tail 80 space` })); return { ...result, exit: EXIT.FAIL }; }
  step(check("health", "pass", "space is healthy", { kind: "step" }));

  // 3) first owner
  const tokenFile = ownerTokenFile(ctx);
  let tokenNow = existsSync(tokenFile);
  if (tokenNow) step(check("first-owner", "pass", `already done earlier — owner token kept in ${tokenFile}`, { kind: "step" }));
  else if (!env.get("BOOTSTRAP_TOKEN")) step(check("first-owner", "warn", "BOOTSTRAP_TOKEN is empty in .env, so lp cannot create the first owner; the self-check runs without a token", { kind: "step", hint: "sign in through OIDC and create a token at /app/tokens, then: lp doctor --base … --token-file <file>" }));
  else {
    const body = JSON.stringify({ nickname: opts["owner-name"] || "Administrator", workspace: opts.workspace || "LivePage" });
    const r = await compose(ctx, ["exec", "-T", "space", "node", "-e", BOOTSTRAP_JS, body], { timeoutMs: 60_000 });
    let resp = null;
    try { resp = JSON.parse(r.stdout); } catch { /* below */ }
    let created = null;
    try { created = resp && resp.status === 201 ? JSON.parse(resp.body) : null; } catch { /* below */ }
    if (!created?.token?.plain) { step(check("first-owner", "fail", `bootstrap did not return a token (HTTP ${resp?.status ?? "?"})`, { kind: "step", hint: "README「建第一个账号」 does the same by hand" })); return { ...result, exit: EXIT.FAIL }; }
    ctx.secrets.add(created.token.plain);
    writeNewSecretFile(tokenFile, `${created.token.plain}\n`);
    writeFileSync(join(ctx.stateDir, "owner.json"), JSON.stringify({ user_id: created.user?.id, workspace_id: created.workspace?.id, token_prefix: created.token?.prefix, created_at: ctx.now().toISOString() }, null, 2), { mode: 0o600 });
    tokenNow = true;
    step(check("first-owner", "pass", `owner account + workspace created; API token written to ${tokenFile} (mode 600, not shown)`, { kind: "step" }));
  }
  // 4) close the bootstrap door (README: 账号建完就把它关掉)
  if (tokenNow && env.get("BOOTSTRAP_TOKEN") && !opts["keep-bootstrap"]) {
    replaceSecretFile(ctx.envFile, setEnvKey(readFileSync(ctx.envFile, "utf8"), "BOOTSTRAP_TOKEN", ""));
    const re = await compose(ctx, ["up", "-d", "--no-build", "space"], { timeoutMs: 10 * 60_000 });
    const h2 = re.code === 0 ? await waitHealthy(ctx, 600_000) : { ok: false, why: tail(re.stderr, 3) };
    step(check("bootstrap-off", h2.ok ? "pass" : "fail", h2.ok ? "BOOTSTRAP_TOKEN cleared in .env and space recreated: the bootstrap endpoint no longer exists" : `restart after clearing BOOTSTRAP_TOKEN failed: ${h2.why}`, { kind: "step" }));
    if (!h2.ok) return { ...result, exit: EXIT.FAIL };
  }

  const handover = {
    url: plan.inputs.siteUrl,
    mcp_url: `${plan.inputs.siteUrl}/mcp`,
    owner_token_file: tokenNow ? tokenFile : null,
    secrets_file: ctx.envFile,
    data: "docker volumes <project>_mysql-data and <project>_objects (README「数据在哪、怎么备份」)",
    upgrade: `node ${join(HERE, "lp.mjs")} upgrade --yes`,
    backup: "lp upgrade takes a verified backup first; README「数据在哪、怎么备份」 has the manual commands",
  };
  if (opts["no-doctor"]) return { ...result, exit: EXIT.OK, handover };
  ctx.out.say("\n· lp doctor");
  const doc = await runDoctor(ctx, { base: plan.inputs.siteUrl, tokenFile: tokenNow ? tokenFile : null, wait: 60, strict: false });
  return { ...result, exit: doc.exit === EXIT.OK ? EXIT.OK : EXIT.DOCTOR_FAILED, handover, doctor: doc };
};

const applyAliyun = async (ctx, opts) => {
  const checks = [];
  const add = (c) => { checks.push(c); ctx.out.check(c); return c; };
  const { plan, meta } = planPaths(ctx);
  const result = { target: "aliyun", checks };
  if (!existsSync(plan) || !existsSync(meta)) { add(check("saved-plan", "fail", "no saved plan — lp only applies a plan that was produced and reviewed with `lp deploy plan --target aliyun`", { kind: "step", refused: true })); return { ...result, exit: EXIT.REFUSED }; }
  let m;
  try { m = JSON.parse(readFileSync(meta, "utf8")); } catch { add(check("saved-plan", "fail", `${meta} is unreadable`, { kind: "step", refused: true })); return { ...result, exit: EXIT.REFUSED }; }
  if (sha256File(plan) !== m.plan_sha256) { add(check("saved-plan", "fail", "the plan file changed since lp wrote it", { kind: "step", refused: true, hint: "run lp deploy plan --target aliyun again" })); return { ...result, exit: EXIT.REFUSED }; }
  if (!existsSync(m.var_file) || sha256File(m.var_file) !== m.var_file_sha256) { add(check("saved-plan", "fail", `${m.var_file} changed after the plan was made: the plan no longer shows what would happen`, { kind: "step", refused: true, hint: "run lp deploy plan --target aliyun again and review it" })); return { ...result, exit: EXIT.REFUSED }; }
  try { for (const c of tfvarsChecks(readFileSync(m.var_file, "utf8")).filter((x) => x.refused)) { add(c); return { ...result, exit: EXIT.REFUSED }; } } catch { /* checked at plan time */ }
  if (m.summary?.data_loss?.length && !opts["allow-data-loss"]) { add(check("data-loss", "fail", `the saved plan deletes or replaces ${m.summary.data_loss.join(", ")}`, { kind: "step", refused: true, hint: "only with a fresh backup and the human's explicit OK: --allow-data-loss" })); return { ...result, exit: EXIT.REFUSED }; }
  add(check("saved-plan", "pass", `plan from ${m.created_at}: ${m.summary.counts.create} to create, ${m.summary.counts.update} to update, ${m.summary.counts.replace} to replace, ${m.summary.counts.delete} to destroy`, { kind: "step" }));
  ctx.out.say("· terraform apply <saved plan> (RDS and Redis take 15–25 minutes) …");
  const ap = await tf(ctx, ["apply", "-input=false", "-no-color", "-lock-timeout=60s", plan], { timeoutMs: 90 * 60_000 });
  try { unlinkSync(plan); } catch { /* a saved plan can be applied once */ }
  if (ap.code !== 0) { add(check("terraform-apply", "fail", `terraform apply failed: ${tail(ap.stderr || ap.stdout, 8)}`, { kind: "step", hint: "nothing is rolled back automatically: read the error, fix tfvars, run lp deploy plan again (resources already created stay and are in the state)" })); return { ...result, exit: EXIT.FAIL }; }
  add(check("terraform-apply", "pass", "infrastructure created", { kind: "step" }));
  const o = await tf(ctx, ["output", "-json", "-no-color"], { onLine: undefined, timeoutMs: 120_000 });
  const outputs = {};
  try { for (const [k, v] of Object.entries(JSON.parse(o.stdout))) if (!v.sensitive) outputs[k] = v.value; } catch { /* below */ }
  const site = typeof outputs.site_url === "string" ? outputs.site_url.replace(/\/$/, "") : null;
  const next = [
    ...(Array.isArray(outputs.dns_records) && outputs.dns_records.length ? [`Create these DNS records at your DNS provider: ${JSON.stringify(outputs.dns_records)}`] : []),
    "terraform returns before the instance finished booting: wait until the ALB server group is healthy (or /var/lib/livepage/provision.status says ok on the instance)",
    "ECS console → instance → Remote connection → Session Manager; `sudo -i`; `livepage-bootstrap \"<name>\" \"<workspace>\"` — the token in the reply is shown ONCE: the HUMAN copies it into a file with mode 600 (do not use Cloud Assistant 'send command': its output is kept)",
    "set bootstrap_enabled = false in terraform.tfvars, then lp deploy plan --target aliyun && lp deploy apply --target aliyun --yes (the instance is replaced: a few minutes of downtime)",
    `lp doctor --base ${site || "<site_url>"} --token-file <file with the token> --strict`,
  ];
  for (const n of next) ctx.out.say(`  next: ${n}`);
  const res = { ...result, outputs, next_steps: next, site_url: site };
  if (opts["no-doctor"] || !site) return { ...res, exit: EXIT.OK };
  ctx.out.say("\n· lp doctor (no token yet: external checks only)");
  const doc = await runDoctor(ctx, { base: site, wait: Number(opts.wait || 1200), strict: false });
  return { ...res, doctor: doc, exit: doc.exit === EXIT.OK ? EXIT.OK : EXIT.DOCTOR_FAILED };
};

// ═════════════════════════════════════════════════════════════════════════════════════════════════════
// doctor
// ═════════════════════════════════════════════════════════════════════════════════════════════════════
const defaultSpaceCli = () => resolve(HERE, "..", "cli", "space-cli.mjs");
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/**
 * o: { base, token?, tokenFile?, wait? (seconds to wait for /healthz), strict?, keep? (leave the probe page), spaceCli?, timeoutMs? }
 * Returns { exit, base, checks, complete, leftovers }.
 */
export const runDoctor = async (ctx, o) => {
  const checks = [];
  const add = (c) => { checks.push(c); ctx.out.check(c); return c; };
  const leftovers = [];
  const done = (extra = {}) => {
    const functional = checks.filter((c) => c.kind === "functional");
    const complete = functional.length > 0 && functional.every((c) => c.status === "pass");
    let exit = checks.some((c) => c.status === "fail") ? EXIT.FAIL : EXIT.OK;
    if (checks.some((c) => c.status === "fail" && c.refused)) exit = EXIT.REFUSED;
    if (exit === EXIT.OK && o.strict && (checks.some((c) => c.status === "warn") || functional.some((c) => c.status === "skip") || !functional.length)) exit = EXIT.FAIL;
    return { exit, base: base?.origin ?? o.base, complete, strict: !!o.strict, checks, leftovers, ...extra };
  };
  let base;
  try { base = new URL(o.base); if (!/^https?:$/.test(base.protocol)) throw new Error("not http(s)"); } catch { add(check("target", "fail", `--base ${JSON.stringify(o.base)} is not an http(s) URL`, { kind: "input" })); return done(); }
  if (isVendorHosted(base.hostname)) { add(check("target", "fail", `${base.hostname} is the vendor's hosted LivePage service; lp doctor only checks instances you run`, { kind: "input", refused: true })); return done(); }
  const B = base.origin;
  const loop = isLoopbackHost(base.hostname);
  const timeoutMs = o.timeoutMs ?? 20_000;
  const req = async (url, init = {}) => {
    try {
      const r = await ctx.fetch(url, { redirect: "manual", ...init, headers: { "user-agent": UA, ...(init.headers || {}) }, signal: AbortSignal.timeout(init.timeoutMs ?? timeoutMs) });
      const buf = Buffer.from(await r.arrayBuffer());
      return { status: r.status, headers: r.headers, text: buf.toString("utf8"), buf };
    } catch (e) { return { status: 0, error: e?.cause?.code || e?.code || e?.message || String(e), headers: new Headers(), text: "", buf: Buffer.alloc(0) }; }
  };
  add(check("target", "pass", `${B}${loop ? " (this machine)" : ""}`, { kind: "config" }));

  // 1) health
  const until = Date.now() + Math.max(0, Number(o.wait || 0)) * 1000;
  let hz;
  for (;;) {
    hz = await req(`${B}/healthz`);
    if (hz.status === 200 || Date.now() >= until) break;
    await ctx.sleep(5000);
  }
  if (hz.status !== 200) { add(check("health", "fail", hz.status ? `GET /healthz → ${hz.status}` : `GET /healthz: ${hz.error}`, { kind: "config", hint: hz.error && /CERT|SSL|TLS/i.test(String(hz.error)) ? "the TLS certificate is not valid for this name" : "is the service running and the URL right? (compose: docker compose ps / logs space)" })); return done(); }
  add(check("health", "pass", "GET /healthz → 200", { kind: "config" }));

  // 1b) readiness: /healthz only says the process is alive; /readyz also says whether it can reach its database and Redis
  //     (503 "not ready: database" / "not ready: redis"). Versions before that check answer 200 here whenever the process is up.
  const rz = await req(`${B}/readyz`);
  if (rz.status === 503) {
    const said = rz.text.split("\n")[0].replace(/[^\x20-\x7e]/g, "").slice(0, 80);
    add(check("ready", "fail", `GET /readyz → 503${said ? ` (${said})` : ""}`, { kind: "config", hint: "the app is running but cannot reach its database or Redis: check those services and DATABASE_URL / REDIS_URL (compose: docker compose ps / logs mysql redis space)" }));
    return done();
  }
  if (rz.status === 200) add(check("ready", "pass", "GET /readyz → 200", { kind: "config" }));
  else add(check("ready", "info", `GET /readyz → ${rz.status || rz.error}: no readiness answer here (a proxy may not forward this path); /healthz is up`, { kind: "config" }));

  // 2) version / API compatibility (the server publishes the CLI protocol range on every /api response)
  const me0 = await req(`${B}/api/me`);
  const latest = Number(me0.headers.get("x-space-cli-latest") || 0), min = Number(me0.headers.get("x-space-cli-min") || 0);
  const cliPath = o.spaceCli || defaultSpaceCli();
  let cliVersion = null;
  try { cliVersion = Number(/export const CLI_VERSION = (\d+)/.exec(readFileSync(cliPath, "utf8"))?.[1]) || null; } catch { /* below */ }
  if (!latest) add(check("version", "warn", "the server sent no x-space-cli-latest header on /api/*: not a LivePage API, or a proxy strips headers", { kind: "config" }));
  else if (cliVersion && cliVersion < min) add(check("version", "fail", `the server needs CLI protocol ≥ v${min}; ${cliPath} is v${cliVersion}`, { kind: "config", hint: `update this checkout, or --space-cli <file downloaded from ${B}/cli/space.mjs>` }));
  else add(check("version", "pass", `API speaks CLI protocol v${min}–v${latest}${cliVersion ? `; local space-cli v${cliVersion}` : ""} (the server exposes no build version)`, { kind: "config" }));

  // 3) region profile (self-hosted) — what is observable from outside
  const fsProbe = await req(`${B}/_fs/o?key=v%2Flp-doctor`);
  if (fsProbe.status === 400) add(check("self-profile", "pass", "self-hosted file storage answers on /_fs/o (only mounted when SPACE_REGION=self with local-disk storage)", { kind: "config" }));
  else add(check("self-profile", "info", "storage is not local disk (or not reachable here), so the region profile is not observable from outside; the hosted-service refusal above still applies", { kind: "config" }));

  // 4) TLS
  if (base.protocol === "https:") {
    add(check("tls", "pass", "HTTPS with a certificate this machine trusts", { kind: "config" }));
    const plain = await req(`http://${base.host}/healthz`, { timeoutMs: 8000 });
    if (!plain.status) add(check("http-redirect", "pass", "port 80 does not answer (no plaintext entry)", { kind: "config" }));
    else if ([301, 302, 307, 308].includes(plain.status) && /^https:/i.test(plain.headers.get("location") || "")) add(check("http-redirect", "pass", `http:// → ${plain.status} to https://`, { kind: "config" }));
    else add(check("http-redirect", "warn", `http://${base.host}/healthz → ${plain.status} without redirecting to https`, { kind: "config", hint: "make the proxy / load balancer redirect HTTP to HTTPS" }));
    add(check("hsts", "info", hz.headers.get("strict-transport-security") ? "Strict-Transport-Security is set" : "no Strict-Transport-Security header (optional; add it at the proxy once HTTPS is final)", { kind: "config" }));
  } else if (loop) add(check("tls", "pass", "plain HTTP on this machine only (local trial)", { kind: "config" }));
  else add(check("tls", "warn", `plain HTTP on ${base.hostname}: API tokens travel in cleartext and browsers will not keep the sign-in cookie`, { kind: "config", hint: "give it a domain + certificate (trial stacks only: keep the source allow-list tight and destroy it after)" }));

  // 5) security headers
  const xcto = hz.headers.get("x-content-type-options"), rp = hz.headers.get("referrer-policy"), xfo = hz.headers.get("x-frame-options"), csp = hz.headers.get("content-security-policy") || "";
  const missingH = [!/nosniff/i.test(xcto || "") && "X-Content-Type-Options: nosniff", !rp && "Referrer-Policy", !xfo && !/frame-ancestors/.test(csp) && "X-Frame-Options / CSP frame-ancestors"].filter(Boolean);
  add(check("security-headers", missingH.length ? "fail" : "pass", missingH.length ? `missing on /healthz: ${missingH.join(", ")}` : "nosniff, Referrer-Policy, framing policy present", { kind: "config", hint: "a proxy in front must not strip the app's response headers" }));

  // 6) /internal/* must not be reachable from outside (bootstrap and operator endpoints)
  const knock = (path, headers = {}) => req(`${B}${path}`, { method: "POST", headers: { "x-bootstrap-token": "lp-doctor-not-a-token", "x-internal-token": "lp-doctor-not-a-token", "x-ops-actor": "lp-doctor", "content-type": "application/json", ...headers }, body: "{}" });
  const reached = (s) => (s >= 200 && s < 300) || s === 401 || s === 403;
  const fwd = await knock("/internal/bootstrap", { "x-forwarded-for": "203.0.113.9" });
  add(check("internal-proxied", reached(fwd.status) ? "fail" : "pass", reached(fwd.status) ? `POST /internal/bootstrap with X-Forwarded-For → ${fwd.status}: forwarded requests reach the internal endpoints` : `POST /internal/bootstrap with X-Forwarded-For → ${fwd.status || fwd.error}`, { kind: "config", hint: "only requests made on the machine itself may reach /internal/*" }));
  if (loop) add(check("internal-external", "skip", "the base is this machine, where /internal/* is meant to answer; run doctor against the public URL from another machine to test the outside", { kind: "config" }));
  else {
    const paths = ["/internal/bootstrap", "/internal", "/internal/", "/internal/ops/reports", "/Internal/bootstrap", "/%69nternal/bootstrap", "//internal/bootstrap"];
    const hits = [];
    for (const p of paths) { const r = await knock(p); if (reached(r.status)) hits.push(`${p} → ${r.status}`); }
    add(check("internal-external", hits.length ? "fail" : "pass", hits.length ? `reachable from outside: ${hits.join(", ")}` : `${paths.length} spellings of /internal/* → not reachable`, { kind: "config", hint: "block /internal at the proxy / load balancer (proxy/Caddyfile, proxy/nginx.conf, the module's ALB rule)" }));
  }

  // 7) database ports not exposed on the public name
  if (loop) add(check("db-ports", "skip", "the base is this machine; compose publishes no database ports (check from outside against the public URL)", { kind: "config" }));
  else {
    const open = [];
    for (const [port, what] of [[3306, "MySQL"], [6379, "Redis"]]) if (await ctx.tcpOpen(base.hostname, port)) open.push(`${what} :${port}`);
    add(check("db-ports", open.length ? "fail" : "pass", open.length ? `open on ${base.hostname}: ${open.join(", ")}` : `MySQL :3306 and Redis :6379 closed on ${base.hostname}`, { kind: "config", hint: "never publish database ports; remove the port mapping / security-group rule" }));
  }

  // 8) the functional loop (needs an owner's API token)
  let token = o.token || null;
  if (!token && o.tokenFile) {
    try { token = readFileSync(o.tokenFile, "utf8").trim(); } catch (e) { add(check("token", "fail", `cannot read --token-file: ${e.code || e.message}`, { kind: "input" })); return done(); }
  }
  const FUNCTIONAL = ["token", "mcp", "publish", "owner-read", "anon-private", "anon-public", "reader-row", "export", "verify", "import-dry-run", "cleanup"];
  if (!token) { for (const id of FUNCTIONAL) add(check(id, "skip", "no owner token given", { kind: "functional", hint: "--token-file <file> (compose: .lp/owner-token)" })); return done(); }
  ctx.secrets.add(token);
  const auth = { authorization: `Bearer ${token}` };
  const api = (path, method = "GET", body) => req(`${B}${path}`, { method, headers: { ...auth, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = (r) => { try { return JSON.parse(r.text); } catch { return null; } };
  const skipRest = (from, why) => { for (const id of FUNCTIONAL.slice(FUNCTIONAL.indexOf(from))) if (!checks.some((c) => c.id === id)) add(check(id, "skip", why, { kind: "functional" })); };

  const me = await api("/api/me");
  const mej = json(me);
  if (me.status !== 200 || !mej?.workspace?.id) { add(check("token", "fail", `GET /api/me → ${me.status || me.error}`, { kind: "functional", hint: "the token is wrong, revoked, or from another instance" })); skipRest("mcp", "no valid token"); return done(); }
  add(check("token", "pass", `token works (workspace ${mej.workspace.id}, via ${mej.via})`, { kind: "functional" }));

  const mcp = await req(`${B}/mcp`, { method: "POST", headers: { ...auth, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  let tools = null;
  const mj = json(mcp) ?? (() => { const d = /^data:\s*(\{.*\})\s*$/m.exec(mcp.text); try { return d ? JSON.parse(d[1]) : null; } catch { return null; } })();
  tools = Array.isArray(mj?.result?.tools) ? mj.result.tools.length : null;
  add(check("mcp", tools ? "pass" : "fail", tools ? `MCP tools/list → ${tools} tools (agents connect to ${B}/mcp with this token)` : `MCP tools/list → ${mcp.status || mcp.error}`, { kind: "functional" }));

  const work = mkdtempSync(join(tmpdir(), "lp-doctor-"));
  const cli = async (args, t = 180_000) => ctx.exec(ctx.execPath, [cliPath, ...args], { env: { SPACE_TOKEN: token, SPACE_BASE: B, SPACE_EXPORT_CAPACITY_WAIT_S: "60" }, timeoutMs: t, cwd: work });
  let pid = null;
  try {
    if (!cliVersion) { skipRest("publish", `space-cli not found at ${cliPath}`); add(check("space-cli", "fail", `space-cli not found at ${cliPath}`, { kind: "input", hint: `--space-cli <path>, e.g. curl -sSO ${B}/cli/space.mjs` })); return done(); }
    // The content marker never appears in the title: a sign-in gate may show a private page's title, which is not its content.
    const nonce = `lp-doctor-${nodeRandomBytes(6).toString("hex")}`;
    const probeTitle = `lp doctor probe ${nodeRandomBytes(3).toString("hex")} — safe to delete`;
    const pageDir = join(work, "page");
    mkdirSync(join(pageDir, "img"), { recursive: true });
    const html = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>lp doctor probe</title></head>\n<body><h1 id="probe">${nonce}</h1><p>Created by lp doctor to check this instance; it deletes this page when it finishes.</p><img src="img/dot.png" alt=""></body></html>\n`;
    writeFileSync(join(pageDir, "index.html"), html);
    writeFileSync(join(pageDir, "img", "dot.png"), Buffer.from(PNG_1PX, "base64"));
    const created = await api("/api/proposals", "POST", { title: probeTitle });
    pid = json(created)?.proposal?.id ?? null;
    if (created.status !== 201 || !pid) { add(check("publish", "fail", `POST /api/proposals → ${created.status || created.error}: ${String(json(created)?.error?.code || "").slice(0, 64)}`, { kind: "functional" })); skipRest("owner-read", "no probe page"); return done(); }
    leftovers.push({ kind: "page", id: pid, title: probeTitle });
    const push = await cli(["push", pageDir, "--proposal", pid, "--quiet"]);
    const vid = [...(push.stdout + push.stderr).matchAll(/version_id: ([0-9A-Za-z]+)/g)].pop()?.[1] ?? null;
    let status = null;
    if (push.code === 0 && vid) {
      for (let i = 0; i < 12; i++) {
        const v = json(await api(`/api/versions/${vid}`));
        status = (v?.version ?? v)?.status ?? null;
        if (status === "published" || !/moderat|pending|uploading|scanning/i.test(String(status))) break;
        await ctx.sleep(5000);
      }
    }
    if (status !== "published") { add(check("publish", "fail", push.code !== 0 ? `space-cli push exited ${push.code}: ${tail(push.stderr || push.stdout, 3)}` : `version ${vid} is ${status}, not published`, { kind: "functional", hint: "upload URLs are signed for SITE_URL: it must be reachable from where doctor runs" })); skipRest("owner-read", "nothing published"); return done(); }
    add(check("publish", "pass", `space-cli push → version ${vid} published (presigned upload, finalize)`, { kind: "functional" }));

    const pullDir = join(work, "pulled");
    const pull = await cli(["pull", "--proposal", pid, "--out", pullDir]);
    let same = false;
    try { same = pull.code === 0 && readFileSync(join(pullDir, "index.html"), "utf8") === html && readFileSync(join(pullDir, "img", "dot.png")).equals(Buffer.from(PNG_1PX, "base64")); } catch { same = false; }
    add(check("owner-read", same ? "pass" : "fail", same ? "space-cli pull as owner → files byte-identical" : `space-cli pull → ${pull.code}: ${tail(pull.stderr || pull.stdout, 2)}`, { kind: "functional" }));

    const vis0 = json(await api(`/api/proposals/${pid}/visibility`));
    const leak = async (urls) => { for (const u of urls) { const r = await req(u); if (r.text.includes(nonce)) return `${u} → ${r.status}`; } return null; };
    if (vis0?.visibility === "public") add(check("anon-private", "skip", "new pages on this instance start public", { kind: "functional" }));
    else {
      const urls = [vis0?.url, `${B}/v/${vid}/index.html`].filter(Boolean);
      if (vis0?.url) { try { const lo = new URL(vis0.url).origin; if (lo !== B) urls.push(`${lo}/v/${vid}/index.html`); } catch { /* ignore */ } }
      const l = await leak(urls);
      add(check("anon-private", l ? "fail" : "pass", l ? `while ${vis0?.visibility}, an anonymous reader got the content: ${l}` : `while ${vis0?.visibility ?? "not public"}, an anonymous reader gets no content (${urls.length} URLs)`, { kind: "functional" }));
    }

    const pub = await api(`/api/proposals/${pid}/visibility`, "POST", { visibility: "public" });
    const link = json(pub)?.url;
    let contentOrigin = B, viewCookie = null, anonOk = false;
    if (pub.status === 200 && link) {
      contentOrigin = new URL(link).origin === B ? B : new URL(link).origin;
      const shell = await req(link);
      const sc = typeof shell.headers.getSetCookie === "function" ? shell.headers.getSetCookie() : [shell.headers.get("set-cookie") || ""];
      viewCookie = sc.map((c) => /^(__Host-space_view[^=]*=[^;]*)/.exec(c)?.[1]).find(Boolean) || null;
      const body = await req(`${contentOrigin}/v/${vid}/index.html`);
      anonOk = shell.status === 200 && body.status === 200 && body.text.includes(nonce);
      add(check("anon-public", anonOk ? "pass" : "fail", anonOk ? `public: anonymous reader opens ${link} and gets the content from ${contentOrigin}` : `public link ${link} → ${shell.status || shell.error}, content → ${body.status || body.error}`, { kind: "functional", hint: contentOrigin !== B ? `the content domain must resolve and have a valid (wildcard) certificate: ${new URL(contentOrigin).hostname}` : undefined }));
    } else add(check("anon-public", "fail", `set visibility public → ${pub.status || pub.error}`, { kind: "functional" }));

    const table = "lp_doctor";
    const mk = await api(`/api/proposals/${pid}/data/${table}`, "PUT", { revision: 0, rows: [{ probe: "seed" }], append_open: true });
    let rowOk = false, rowWhy = `create table → ${mk.status}`;
    if (mk.status === 200 || mk.status === 201) {
      const w = contentOrigin !== B
        ? await req(`${contentOrigin}/v/${vid}/_data/${table}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ probe: nonce }) })
        : await req(`${B}/api/proposals/${pid}/data/${table}/rows`, { method: "POST", headers: { "content-type": "application/json", origin: B, "sec-fetch-site": "same-origin", ...(viewCookie ? { cookie: viewCookie } : {}) }, body: JSON.stringify({ row: { probe: nonce } }) });
      const back = await api(`/api/proposals/${pid}/data/${table}/rows`);
      rowOk = w.status === 201 && back.status === 200 && back.text.includes(nonce);
      rowWhy = `reader write → ${w.status || w.error}${w.status === 201 ? `, owner read-back → ${back.status}${back.text.includes(nonce) ? "" : " (row missing)"}` : ""}`;
    }
    add(check("reader-row", rowOk ? "pass" : "fail", rowOk ? "anonymous reader wrote a row; the owner reads it back" : rowWhy, { kind: "functional" }));

    const lpz = join(work, "probe.lpz");
    const ex = await cli(["export", "--proposal", pid, "--out", lpz], 15 * 60_000);
    const notEnabled = (r) => /not_enabled/.test(r.stdout + r.stderr);
    if (ex.code !== 0 && notEnabled(ex)) {
      add(check("export", "skip", "archive export is switched off on this instance", { kind: "functional", hint: "space.env: SPACE_ARCHIVE_EXPORT_WORKSPACES=* (aliyun: extra_env)" }));
      add(check("verify", "skip", "nothing exported", { kind: "functional" }));
      add(check("import-dry-run", "skip", "nothing exported", { kind: "functional" }));
    } else if (ex.code !== 0 || !existsSync(lpz)) {
      add(check("export", "fail", `space-cli export → ${ex.code}: ${tail(ex.stderr || ex.stdout, 3)}`, { kind: "functional" }));
      add(check("verify", "skip", "nothing exported", { kind: "functional" }));
      add(check("import-dry-run", "skip", "nothing exported", { kind: "functional" }));
    } else {
      add(check("export", "pass", `space-cli export → ${statSync(lpz).size} bytes .lpz (sha256 of every file checked)`, { kind: "functional" }));
      const vf = await cli(["verify", lpz, "--json"]);
      const vj = json({ text: vf.stdout });
      const page = vj?.pages?.find((p) => p.id === pid);
      const vOk = vf.code === 0 && vj?.ok === true && !!page && page.tables >= 1 && (vj.counts?.reader_rows ?? 0) >= 1;
      add(check("verify", vOk ? "pass" : "fail", vOk ? `space-cli verify → ok: the page, its table and the reader's row are in the archive` : `space-cli verify → ${vf.code}${vj ? ` (page ${page ? "found" : "missing"}, reader rows ${vj.counts?.reader_rows ?? "?"})` : ""}`, { kind: "functional" }));
      const im = await cli(["import", lpz, "--dry-run", "--json"], 15 * 60_000);
      const ij = json({ text: im.stdout });
      if (im.code !== 0 && notEnabled(im)) add(check("import-dry-run", "skip", "archive import is switched off on this instance", { kind: "functional", hint: "space.env: SPACE_ARCHIVE_IMPORT=on (aliyun: extra_env)" }));
      else add(check("import-dry-run", im.code === 0 && Array.isArray(ij?.pages) ? "pass" : "fail", im.code === 0 && Array.isArray(ij?.pages) ? `space-cli import --dry-run → ${ij.pages.map((p) => p.outcome).join(", ") || "no pages"}; nothing written` : `space-cli import --dry-run → ${im.code}: ${tail(im.stderr || im.stdout, 3)}`, { kind: "functional" }));
    }
  } finally {
    if (pid) {
      if (o.keep) add(check("cleanup", "skip", `--keep: probe page ${pid} left in place`, { kind: "functional" }));
      else {
        const del = await api(`/api/proposals/${pid}/delete`, "POST", { confirm_impact: true, reason: "other", reason_note: "lp doctor probe" });
        if (del.status === 200) { leftovers.length = 0; add(check("cleanup", "pass", `probe page deleted (in the trash for 30 days, then purged)`, { kind: "functional" })); }
        else add(check("cleanup", "warn", `could not delete the probe page ${pid} (${del.status || del.error}); its title says "lp doctor probe — safe to delete"`, { kind: "functional" }));
      }
    } else if (!checks.some((c) => c.id === "cleanup")) add(check("cleanup", "skip", "nothing was created", { kind: "functional" }));
    try { rmSync(work, { recursive: true, force: true }); } catch { /* temp dir */ }
  }
  return done();
};

// ═════════════════════════════════════════════════════════════════════════════════════════════════════
// upgrade (compose) — backup, new image, start, health, doctor; rollback
// ═════════════════════════════════════════════════════════════════════════════════════════════════════
/** A mysqldump file (gzip) is well-formed when it starts with the dump header, creates at least one table and ends with the completion line. */
export const verifyDumpGz = async (file) => {
  if (!existsSync(file) || statSync(file).size === 0) return { ok: false, why: "empty file" };
  let head = "", tailText = "", tables = 0, bytes = 0, carry = "";
  try {
    for await (const chunk of createReadStream(file).pipe(createGunzip())) {
      const s = chunk.toString("utf8"); bytes += chunk.length;
      if (head.length < 200) head += s.slice(0, 200 - head.length);
      const scan = carry + s; tables += (scan.match(/CREATE TABLE /g) || []).length - (carry.match(/CREATE TABLE /g) || []).length;
      carry = scan.slice(-16); tailText = (tailText + s).slice(-400);
    }
  } catch (e) { return { ok: false, why: `not a valid gzip stream: ${e.message}` }; }
  if (!head.startsWith("-- MySQL dump")) return { ok: false, why: "does not start with a mysqldump header" };
  if (!/-- Dump completed/.test(tailText)) return { ok: false, why: "no '-- Dump completed' line at the end (dump cut short)" };
  if (tables < 1) return { ok: false, why: "no CREATE TABLE in the dump" };
  return { ok: true, bytes, tables };
};
/** A tar.gz of the objects volume: valid gzip, and either an ustar archive or the 1 KiB of zeros an empty tar is. */
export const verifyTarGz = async (file) => {
  if (!existsSync(file) || statSync(file).size === 0) return { ok: false, why: "empty file" };
  let first = Buffer.alloc(0), bytes = 0;
  try { for await (const chunk of createReadStream(file).pipe(createGunzip())) { if (first.length < 512) first = Buffer.concat([first, chunk]).subarray(0, 512); bytes += chunk.length; } }
  catch (e) { return { ok: false, why: `not a valid gzip stream: ${e.message}` }; }
  if (bytes < 512 || bytes % 512) return { ok: false, why: "not a tar stream (size is not a multiple of 512)" };
  const magic = first.subarray(257, 262).toString("latin1");
  if (magic !== "ustar" && first.some((b) => b !== 0)) return { ok: false, why: "no tar header" };
  return { ok: true, bytes };
};

const UPGRADE_ALIYUN_STEPS = [
  "RDS console → your instance → Backup and Restoration → create a manual backup, and wait until it shows as finished (migrations only go forward).",
  "Build and push the new image (terraform/aliyun/README.md「镜像从哪来」); note its …@sha256 digest.",
  "Put the new digest in `image` in terraform.tfvars (keep the old digest written down: it is your rollback).",
  "lp deploy plan --target aliyun — expect the app instance to be replaced (create before destroy) and NO change to RDS / Redis / OSS; anything else: stop and ask.",
  "lp deploy apply --target aliyun --yes — a few minutes of downtime while the new instance pulls the image and runs migrations.",
  "Session Manager on the new instance: cat /var/lib/livepage/provision.status must say ok.",
  "lp doctor --base <site_url> --token-file <owner token file> --strict.",
  "Rollback: put the old digest back in `image`, plan + apply. If the new version already migrated the database, the old version may not run on it: restore the RDS backup from step 1 (RDS console → restore to a new instance, or overwrite) BEFORE the plan, then point the module at it.",
];

const backupManifestFile = (dir) => join(dir, "manifest.json");
const rollbackCmd = (dir) => `node ${join(HERE, "lp.mjs")} upgrade --rollback ${dir} --yes`;
const manualRollback = (ctx, m, dir) => [
  `${composeCmdline(ctx)} stop space`,
  `docker tag ${m.image.rollback_tag} ${COMPOSE_IMAGE}`,
  `${composeCmdline(ctx)} exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -e "DROP DATABASE IF EXISTS livepage; CREATE DATABASE livepage CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"'`,
  `gunzip -c ${join(dir, "mysql.sql.gz")} | ${composeCmdline(ctx)} exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot livepage'`,
  `${composeCmdline(ctx)} run --rm --no-deps -T objects-init sh -c 'cd ${OBJECTS_DIR} && find . -mindepth 1 -maxdepth 1 -exec rm -rf {} + && tar xzf - && chown -R 1001:1001 .' < ${join(dir, "objects.tar.gz")}`,
  `cp ${join(dir, "env")} ${ctx.envFile}${existsSync(join(dir, "space.env")) ? ` && cp ${join(dir, "space.env")} ${ctx.spaceEnvFile}` : ""}   # only if they changed`,
  `${composeCmdline(ctx)} exec -T redis redis-cli FLUSHDB`,
  `${composeCmdline(ctx)} up -d --no-build space`,
];

const runningSpaceImage = async (ctx) => {
  const id = await compose(ctx, ["ps", "-q", "space"]);
  const cid = id.stdout.trim().split(/\s+/)[0];
  if (id.code !== 0 || !cid) return null;
  const img = await ctx.exec("docker", ["inspect", "--format", "{{.Image}}", cid]);
  return img.code === 0 ? img.stdout.trim() : null;
};

const upgradeCompose = async (ctx, opts) => {
  const checks = [];
  const add = (c) => { checks.push(c); ctx.out.check(c); return c; };
  const result = { target: "compose", checks };
  // preflight: a running, healthy deployment
  const svc = await composeServices(ctx);
  const space = svc?.find((s) => s.Service === "space");
  if (!space || space.Health !== "healthy") { add(check("preflight", "fail", space ? `space is ${space.State}${space.Health ? ` / ${space.Health}` : ""}, not healthy` : "no running deployment in this directory", { kind: "step", hint: "upgrade starts from a healthy deployment; first get it healthy (lp deploy apply / docker compose logs space)" })); return { ...result, exit: EXIT.FAIL }; }
  const env = readEnvFile(ctx, ctx.envFile);
  if (env && isVendorHosted((() => { try { return new URL(env.get("SITE_URL")).hostname; } catch { return ""; } })())) { add(check("preflight", "fail", "SITE_URL points at the vendor's hosted service", { kind: "step", refused: true })); return { ...result, exit: EXIT.REFUSED }; }
  const oldImage = await runningSpaceImage(ctx);
  if (!oldImage) { add(check("preflight", "fail", "could not read the image of the running space container", { kind: "step" })); return { ...result, exit: EXIT.FAIL }; }
  add(check("preflight", "pass", `space healthy on image ${oldImage.slice(0, 19)}`, { kind: "step" }));
  const ts = stamp(ctx.now());
  const rollbackTag = `livepage-space:rollback-${ts}`;
  const tg = await ctx.exec("docker", ["tag", oldImage, rollbackTag]);
  if (tg.code !== 0) { add(check("keep-old-image", "fail", `docker tag failed: ${tail(tg.stderr, 2)}`, { kind: "step" })); return { ...result, exit: EXIT.FAIL }; }
  add(check("keep-old-image", "pass", `current image kept as ${rollbackTag}`, { kind: "step" }));
  const restoreTag = () => ctx.exec("docker", ["tag", oldImage, COMPOSE_IMAGE]);

  // new image first, while the old version keeps serving: a failed build changes nothing
  if (opts.image) {
    ctx.out.say(`· docker pull ${opts.image} …`);
    const p = await ctx.exec("docker", ["pull", opts.image], { timeoutMs: 30 * 60_000, onLine: (l) => ctx.out.stream(l) });
    const t = p.code === 0 ? await ctx.exec("docker", ["tag", opts.image, COMPOSE_IMAGE]) : p;
    if (t.code !== 0) { add(check("new-image", "fail", `pull/tag failed: ${tail(t.stderr, 3)}`, { kind: "step", hint: "nothing changed: the old version is still serving" })); return { ...result, exit: EXIT.FAIL }; }
  } else {
    ctx.out.say(`· ${composeCmdline(ctx)} build space (the old version keeps serving) …`);
    const b = await compose(ctx, ["build", "space"], { timeoutMs: 60 * 60_000, onLine: (l) => ctx.out.stream(l) });
    if (b.code !== 0) { await restoreTag(); add(check("new-image", "fail", `build failed: ${tail(b.stderr || b.stdout, 6)}`, { kind: "step", hint: "nothing changed: the old version is still serving" })); return { ...result, exit: EXIT.FAIL }; }
  }
  const newImage = (await ctx.exec("docker", ["image", "inspect", "--format", "{{.Id}}", COMPOSE_IMAGE])).stdout.trim();
  add(check("new-image", "pass", newImage === oldImage ? "the new image is identical to the running one (nothing new to deploy; continuing re-runs migrations harmlessly)" : `new image ${newImage.slice(0, 19)} ready`, { kind: "step" }));

  // backup: stop writes, dump, copy files and env, verify
  const dir = resolve(opts["backup-dir"] || join(ensureStateDir(ctx), "backups"), ts);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const abort = async (why) => {
    await restoreTag();
    const st = await compose(ctx, ["start", "space"], { timeoutMs: 300_000 });
    add(check("backup", "fail", `${why} — upgrade aborted before anything changed; ${st.code === 0 ? "space restarted on the old version" : "RESTART FAILED: run " + composeCmdline(ctx) + " start space"}`, { kind: "step" }));
    return { ...result, exit: EXIT.FAIL, backup_dir: dir };
  };
  ctx.out.say("· stopping space for a consistent backup …");
  const stop = await compose(ctx, ["stop", "space"], { timeoutMs: 300_000 });
  if (stop.code !== 0) return abort(`could not stop space: ${tail(stop.stderr, 2)}`);
  ctx.out.say(`· backup → ${dir}`);
  const dumpFile = join(dir, "mysql.sql.gz");
  const dump = await compose(ctx, ["exec", "-T", "mysql", "sh", "-c", 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysqldump -ulivepage --single-transaction --no-tablespaces --routines --triggers livepage'], { stdoutFile: dumpFile, gzipStdout: true, timeoutMs: 60 * 60_000 });
  if (dump.code !== 0) return abort(`mysqldump failed: ${tail(dump.stderr, 3)}`);
  const dv = await verifyDumpGz(dumpFile);
  if (!dv.ok) return abort(`database dump is not usable: ${dv.why}`);
  const objFile = join(dir, "objects.tar.gz");
  const obj = await compose(ctx, ["run", "--rm", "--no-deps", "-T", "objects-init", "sh", "-c", `tar czf - -C ${OBJECTS_DIR} .`], { stdoutFile: objFile, timeoutMs: 6 * 60 * 60_000 });
  if (obj.code !== 0) return abort(`copying the file volume failed: ${tail(obj.stderr, 3)}`);
  const ov = await verifyTarGz(objFile);
  if (!ov.ok) return abort(`file volume archive is not usable: ${ov.why}`);
  copyFileSync(ctx.envFile, join(dir, "env")); chmodSync(join(dir, "env"), 0o600);
  if (existsSync(ctx.spaceEnvFile)) { copyFileSync(ctx.spaceEnvFile, join(dir, "space.env")); chmodSync(join(dir, "space.env"), 0o600); }
  const files = readdirSync(dir).filter((f) => f !== "manifest.json").map((f) => ({ name: f, bytes: statSync(join(dir, f)).size, sha256: sha256File(join(dir, f)) }));
  const manifest = { format: "lp-backup/v1", created_at: ctx.now().toISOString(), compose_file: ctx.composeFile, project: ctx.project, image: { name: COMPOSE_IMAGE, id: oldImage, rollback_tag: rollbackTag }, mysql: { tables: dv.tables, sql_bytes: dv.bytes }, files };
  writeFileSync(backupManifestFile(dir), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  add(check("backup", "pass", `database (${dv.tables} tables, verified), file volume (${(ov.bytes / 1048576).toFixed(1)} MiB, verified), env files → ${dir}`, { kind: "step" }));

  // start the new version (migrations run on start)
  const rb = { command: rollbackCmd(dir), manual: manualRollback(ctx, manifest, dir) };
  ctx.out.say("· starting the new version (database migrations run on start) …");
  const up = await compose(ctx, ["up", "-d", "--no-build", "space"], { timeoutMs: 10 * 60_000 });
  const h = up.code === 0 ? await waitHealthy(ctx, Number(opts.wait || 900) * 1000) : { ok: false, why: tail(up.stderr, 4) };
  add(check("start", h.ok ? "pass" : "fail", h.ok ? "new version healthy" : `new version did not become healthy: ${h.why}`, { kind: "step", hint: h.ok ? undefined : `roll back: ${rb.command}` }));
  if (!h.ok) { ctx.out.say(`\nRollback:\n  ${rb.command}\nor by hand:\n  ${rb.manual.join("\n  ")}`); return { ...result, exit: EXIT.FAIL, backup_dir: dir, rollback: rb }; }
  if (opts["no-doctor"]) return { ...result, exit: EXIT.OK, backup_dir: dir, rollback: rb };
  const site = env?.get("SITE_URL") || "http://localhost:8092";
  ctx.out.say("\n· lp doctor");
  const tokenFile = existsSync(ownerTokenFile(ctx)) ? ownerTokenFile(ctx) : null;
  const doc = await runDoctor(ctx, { base: site, tokenFile, wait: 60 });
  if (doc.exit !== EXIT.OK) ctx.out.say(`\nThe new version runs but the self-check failed. Rollback (loses what was written since ${manifest.created_at}):\n  ${rb.command}`);
  return { ...result, exit: doc.exit === EXIT.OK ? EXIT.OK : EXIT.DOCTOR_FAILED, backup_dir: dir, rollback: rb, doctor: doc };
};

const rollbackCompose = async (ctx, opts) => {
  const checks = [];
  const add = (c) => { checks.push(c); ctx.out.check(c); return c; };
  const dir = resolve(opts.rollback);
  const result = { target: "compose", checks, backup_dir: dir };
  let m;
  try { m = JSON.parse(readFileSync(backupManifestFile(dir), "utf8")); if (m.format !== "lp-backup/v1") throw new Error(`format ${m.format}`); }
  catch (e) { add(check("backup", "fail", `${dir} is not an lp backup: ${e.message}`, { kind: "input" })); return { ...result, exit: EXIT.USAGE }; }
  for (const f of m.files) {
    const p = join(dir, f.name);
    if (!existsSync(p) || sha256File(p) !== f.sha256) { add(check("backup", "fail", `${f.name} is missing or changed since the backup was taken`, { kind: "input" })); return { ...result, exit: EXIT.FAIL }; }
  }
  add(check("backup", "pass", `backup from ${m.created_at} intact (${m.files.length} files, sha256 checked)`, { kind: "step" }));
  if (resolve(m.compose_file) !== resolve(ctx.composeFile)) add(check("backup", "warn", `taken for ${m.compose_file}, restoring into ${ctx.composeFile}`, { kind: "step" }));
  const exists = await ctx.exec("docker", ["image", "inspect", "--format", "{{.Id}}", m.image.rollback_tag]);
  if (exists.code !== 0) { add(check("old-image", "fail", `${m.image.rollback_tag} is gone (docker image prune?)`, { kind: "step", hint: "check out the previous version of this repository and docker compose build space, then re-run" })); return { ...result, exit: EXIT.FAIL }; }
  const sh = (args, o = {}) => compose(ctx, args, { timeoutMs: 60 * 60_000, ...o });
  const steps = [
    ["stop", () => sh(["stop", "space"])],
    ["old-image", () => ctx.exec("docker", ["tag", m.image.rollback_tag, COMPOSE_IMAGE])],
    ["database", async () => {
      const d = await sh(["exec", "-T", "mysql", "sh", "-c", 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -e "DROP DATABASE IF EXISTS livepage; CREATE DATABASE livepage CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"']);
      return d.code !== 0 ? d : sh(["exec", "-T", "mysql", "sh", "-c", 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot livepage'], { stdinFile: join(dir, "mysql.sql.gz"), gunzipStdin: true });
    }],
    ["files", () => sh(["run", "--rm", "--no-deps", "-T", "objects-init", "sh", "-c", `cd ${OBJECTS_DIR} && find . -mindepth 1 -maxdepth 1 -exec rm -rf {} + && tar xzf - && chown -R 1001:1001 .`], { stdinFile: join(dir, "objects.tar.gz") })],
    ["env-files", async () => {
      for (const [name, target] of [["env", ctx.envFile], ["space.env", ctx.spaceEnvFile]]) {
        const src = join(dir, name);
        if (!existsSync(src)) continue;
        if (existsSync(target) && readFileSync(target).equals(readFileSync(src))) continue;
        const keep = `${target}.before-rollback-${stamp(ctx.now())}`;
        if (existsSync(target)) { copyFileSync(target, keep); chmodSync(keep, 0o600); }
        copyFileSync(src, target); chmodSync(target, 0o600);
      }
      return { code: 0 };
    }],
    ["caches", () => sh(["exec", "-T", "redis", "redis-cli", "FLUSHDB"])],
    ["start", () => sh(["up", "-d", "--no-build", "space"])],
  ];
  for (const [id, fn] of steps) {
    ctx.out.say(`· rollback: ${id} …`);
    const r = await fn();
    if (r.code !== 0) { add(check(id, "fail", `${id} failed: ${tail(r.stderr || r.stdout, 4)}`, { kind: "step", hint: `finish by hand from here:\n        ${manualRollback(ctx, m, dir).join("\n        ")}` })); return { ...result, exit: EXIT.FAIL }; }
    add(check(id, "pass", { stop: "space stopped", "old-image": `${COMPOSE_IMAGE} → ${m.image.rollback_tag}`, database: "database restored from the dump", files: "file volume restored", "env-files": "env files match the backup", caches: "Redis caches flushed (all rebuildable)", start: "space started on the old version" }[id], { kind: "step" }));
  }
  const h = await waitHealthy(ctx, Number(opts.wait || 900) * 1000);
  add(check("health", h.ok ? "pass" : "fail", h.ok ? "space healthy on the old version" : h.why, { kind: "step" }));
  if (!h.ok || opts["no-doctor"]) return { ...result, exit: h.ok ? EXIT.OK : EXIT.FAIL };
  const env = readEnvFile(ctx, ctx.envFile);
  const doc = await runDoctor(ctx, { base: env?.get("SITE_URL") || "http://localhost:8092", tokenFile: existsSync(ownerTokenFile(ctx)) ? ownerTokenFile(ctx) : null, wait: 60 });
  return { ...result, exit: doc.exit === EXIT.OK ? EXIT.OK : EXIT.DOCTOR_FAILED, doctor: doc };
};

// ═════════════════════════════════════════════════════════════════════════════════════════════════════
// CLI
// ═════════════════════════════════════════════════════════════════════════════════════════════════════
const OPTIONS = {
  target: { type: "string" }, dir: { type: "string" }, "state-dir": { type: "string" }, project: { type: "string" },
  "site-url": { type: "string" }, "content-base": { type: "string" }, port: { type: "string" }, bind: { type: "string" }, image: { type: "string" },
  "tf-dir": { type: "string" }, "var-file": { type: "string" }, "allow-data-loss": { type: "boolean" },
  "owner-name": { type: "string" }, workspace: { type: "string" }, "keep-bootstrap": { type: "boolean" }, "no-archive": { type: "boolean" },
  base: { type: "string" }, token: { type: "string" }, "token-file": { type: "string" }, wait: { type: "string" }, strict: { type: "boolean" }, keep: { type: "boolean" }, "space-cli": { type: "string" },
  rollback: { type: "string" }, "backup-dir": { type: "string" },
  yes: { type: "boolean", short: "y" }, json: { type: "boolean" }, verbose: { type: "boolean" }, "no-doctor": { type: "boolean" },
  help: { type: "boolean", short: "h" }, version: { type: "boolean" },
};
export const USAGE = `lp ${LP_VERSION} — deploy, check and upgrade a self-hosted LivePage instance

  lp deploy plan  [--target compose|aliyun]   show prerequisites, inputs, what will be created (aliyun: + cost ESTIMATE, saved terraform plan)
  lp deploy apply [--target compose|aliyun] --yes
  lp doctor --base <url> [--token-file <file>] [--strict] [--wait <s>] [--keep]
  lp upgrade [--image <ref>] --yes            compose: new image → verified backup → start → doctor
  lp upgrade --rollback <backup dir> --yes    compose: restore that backup (database, files, env, previous image)
  lp upgrade --target aliyun                  print the module's upgrade steps (changes nothing)

compose inputs: --site-url <https://… | http://localhost:PORT> --content-base <pages.example.com> --port <n> --bind <addr> --image <ref>
                --no-archive (do not switch on .lpz export/import) --keep-bootstrap --owner-name <n> --workspace <n> --project <compose project>
aliyun inputs:  --tf-dir <terraform/aliyun/m> --var-file <terraform.tfvars> --allow-data-loss
common:         --json --yes --verbose --no-doctor --dir <selfhost dir> --state-dir <dir, default <dir>/.lp>
token:          --token-file <file> (preferred) | env LP_TOKEN | --token <t> (visible in the process list)
exit codes:     0 ok · 1 failed · 2 usage · 3 refused · 4 prerequisite missing · 5 needs human input · 6 deployed, self-check failed
Guide for coding agents: SKILL.md next to lp.mjs.`;

const defaultDeps = () => ({
  exec: realExec, fetch: globalThis.fetch, env: process.env, now: () => new Date(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), randomBytes: nodeRandomBytes,
  portFree: realPortFree, tcpOpen: realTcpOpen, statfs: (p) => statfsSync(existsSync(p) ? p : dirname(p)), totalmem, stdout: process.stdout, stderr: process.stderr,
  isTTY: !!process.stdin.isTTY && !!process.stdout.isTTY, nodeVersion: process.versions.node, execPath: process.execPath,
  ask: async (q) => { const rl = (await import("node:readline/promises")).createInterface({ input: process.stdin, output: process.stdout }); try { return await rl.question(q); } finally { rl.close(); } },
});

/** Runs one lp command. Returns the exit code (does not call process.exit). deps are injectable for tests. */
export const main = async (argv, injected = {}) => {
  const deps = { ...defaultDeps(), ...injected };
  let parsed;
  try { parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true }); }
  catch (e) { deps.stderr.write(`lp: ${e.message}\n\n${USAGE}\n`); return EXIT.USAGE; }
  const opts = parsed.values, pos = parsed.positionals;
  if (opts.version) { deps.stdout.write(`${LP_VERSION}\n`); return EXIT.OK; }
  const cmd = pos[0] === "deploy" ? `deploy ${pos[1] || ""}`.trim() : pos[0];
  if (opts.help || !cmd) { deps.stdout.write(`${USAGE}\n`); return opts.help ? EXIT.OK : EXIT.USAGE; }
  const ctx = makeCtx(opts, deps);
  const target = opts.target || "compose";
  const usage = (m) => { deps.stderr.write(`lp: ${m}\n`); return EXIT.USAGE; };
  if (!["compose", "aliyun"].includes(target)) return usage(`--target ${target}: only compose or aliyun`);
  const extra = pos.slice(pos[0] === "deploy" ? 2 : 1);
  if (extra.length) return usage(`unexpected argument ${extra[0]}`);
  const emit = (command, r) => {
    const { exit, ...rest } = r;
    const ok = exit === EXIT.OK;
    ctx.out.result({ ok, command, exit_code: exit, lp_version: LP_VERSION, ...rest });
    if (!opts.json) {
      const counts = (rest.checks || []).reduce((a, c) => ((a[c.status] = (a[c.status] || 0) + 1), a), {});
      ctx.out.say(`\n${ok ? "OK" : "NOT OK"} — ${command}${rest.target ? ` (${rest.target})` : ""}: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(", ")} · exit ${exit}`);
    }
    return exit;
  };
  try {
    if (cmd === "deploy plan") {
      ctx.out.say(`lp deploy plan — target ${target} (nothing is written to any cloud)\n`);
      const r = target === "compose" ? await planCompose(ctx, opts) : await planAliyun(ctx, opts);
      r.checks.forEach((c) => ctx.out.check(c));
      if (!opts.json) {
        if (r.creates) {
          ctx.out.say("\nWill create / run:");
          for (const s of r.creates.services) ctx.out.say(`  service ${s.name.padEnd(13)} ${s.what}`);
          for (const v of r.creates.volumes) ctx.out.say(`  volume  ${v.name.padEnd(13)} ${v.holds}`);
          for (const p of r.creates.ports) ctx.out.say(`  port    ${p.host} → ${p.container}  ${p.note}`);
          ctx.out.say("  (MySQL and Redis publish no ports.) Cost: your own machine; nothing billable is created by lp.");
        }
        if (r.plan) { ctx.out.say("\nTerraform plan (saved; apply uses exactly this):"); for (const b of r.plan.by_type) ctx.out.say(`  ${String(b.count).padStart(3)} × ${b.change}`); }
        if (r.cost_estimate) {
          ctx.out.say(`\nMonthly cost — ${r.cost_estimate.label} (source: ${r.cost_estimate.source}):`);
          for (const row of r.cost_estimate.rows) ctx.out.say(`  ${row.resource.padEnd(44)} ${row.monthly}   [${row.price_source}]`);
          ctx.out.say(`  total: ${r.cost_estimate.total_pay_as_you_go}; ${r.cost_estimate.total_subscription}; ${r.cost_estimate.excludes}. Confirm the budget with the human before apply.`);
        }
      }
      return emit("deploy plan", { ...r, exit: exitFromChecks(r.checks) });
    }
    if (cmd === "deploy apply") {
      if (target === "compose") {
        const site = (() => { try { return new URL(opts["site-url"] || "http://localhost").hostname; } catch { return ""; } })();
        if (isVendorHosted(site)) return emit("deploy apply", { target, exit: EXIT.REFUSED, checks: [check("site-url", "fail", `${site} is the vendor's hosted service`, { refused: true, kind: "input" })] });
      }
      if (!(await confirm(ctx, opts, target === "compose" ? "This starts LivePage with docker compose in this directory (creates secrets and data volumes)." : "This applies the saved terraform plan to your Alibaba Cloud account: it creates billable resources."))) {
        return emit("deploy apply", { target, exit: EXIT.REFUSED, checks: [check("confirm", "fail", "not confirmed: pass --yes after the human approved the plan", { refused: true, kind: "input" })] });
      }
      ctx.out.say(`lp deploy apply — target ${target}\n`);
      return emit("deploy apply", target === "compose" ? await applyCompose(ctx, opts) : await applyAliyun(ctx, opts));
    }
    if (cmd === "doctor") {
      const base = opts.base || deps.env.LP_BASE;
      if (!base) return usage("doctor needs --base <url>");
      const tokenFile = opts["token-file"] || null;
      const token = opts.token || (!tokenFile ? deps.env.LP_TOKEN : null) || null;
      ctx.out.say(`lp doctor — ${base}\n`);
      return emit("doctor", await runDoctor(ctx, { base, token, tokenFile, wait: opts.wait, strict: opts.strict, keep: opts.keep, spaceCli: opts["space-cli"] }));
    }
    if (cmd === "upgrade") {
      if (target === "aliyun") {
        ctx.out.say("lp upgrade --target aliyun — the module's upgrade path (lp changes nothing here; every step is yours or lp deploy's):\n");
        UPGRADE_ALIYUN_STEPS.forEach((s, i) => ctx.out.say(`  ${i + 1}. ${s}`));
        return emit("upgrade", { target, exit: EXIT.OK, checks: [], steps: UPGRADE_ALIYUN_STEPS });
      }
      const what = opts.rollback ? `Roll back to the backup in ${opts.rollback}: the database and files are REPLACED by the backup; anything written since then is lost.` : "Upgrade: builds/pulls the new image, stops space for a backup, then starts the new version (database migrations only go forward).";
      if (!(await confirm(ctx, opts, what))) return emit("upgrade", { target, exit: EXIT.REFUSED, checks: [check("confirm", "fail", "not confirmed: pass --yes", { refused: true, kind: "input" })] });
      ctx.out.say(`lp upgrade${opts.rollback ? " --rollback" : ""} — compose\n`);
      return emit("upgrade", opts.rollback ? await rollbackCompose(ctx, opts) : await upgradeCompose(ctx, opts));
    }
    return usage(`unknown command ${cmd}`);
  } catch (e) {
    ctx.out.warn(`lp: unexpected error: ${e?.stack || e}`);
    return emit(cmd, { exit: EXIT.FAIL, checks: [check("lp", "fail", `unexpected error: ${e?.message || e}`, { kind: "step" })] });
  }
};

const isMain = (() => { try { return !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (isMain) {
  const code = await main(process.argv.slice(2));
  // let stdout drain before exiting (a JSON report on a pipe is otherwise cut at the pipe buffer)
  process.exitCode = code;
  process.stdout.write("", () => process.stderr.write("", () => process.exit(code)));
}

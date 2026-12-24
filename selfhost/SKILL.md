---
name: livepage-selfhost-deploy
description: Deploy a self-hosted LivePage instance (one machine with Docker Compose, or the Alibaba Cloud Terraform module) from an empty machine or account to a passing `lp doctor`, then hand it over. Use when asked to install, deploy, check, upgrade or roll back a self-hosted LivePage.
---

# Deploy self-hosted LivePage with `lp`

**This repository does not contain the server source, so it cannot build the image.** Always pass `--image <reference>` to `lp deploy plan`, `lp deploy apply` and `lp upgrade`; if the human has no image reference, stop and ask for one. `smoke.sh` needs the server source too.

`lp` is `selfhost/lp.mjs` in this repository: Node.js 20+, no dependencies. Every step below is one non-interactive command. Add `--json` to any command for one JSON object on stdout (progress goes to stderr); read `ok`, `exit_code` and `checks[]` (`id`, `status` = pass | fail | warn | skip | info, `summary`, `hint`).

Exit codes: `0` ok, `1` failed, `2` usage, `3` refused (a safety rule; do not work around it), `4` prerequisite missing (install it), `5` needs human input (ask), `6` deployed but the self-check failed.

Run commands from the repository root. The done state is: `lp doctor --strict` exits 0 against the instance's public URL, and the human has the handover below.

## 1. Ask the human first

Ask these before running anything that changes a machine or a bill. Do not guess them.

| Question | Why |
|---|---|
| Where: this machine (`compose`) or their Alibaba Cloud account (`aliyun`)? | Selects `--target`. |
| Trial on localhost, or a real domain? If real: the entry domain (`lp.example.com`) and a content domain suffix (`c.example.com`, needs a wildcard DNS record and certificate). | Non-localhost must be HTTPS; `lp` refuses plain http off localhost. |
| TLS: who terminates it? (compose: their reverse proxy, see `selfhost/proxy/`; aliyun: certificate ids already uploaded to their certificate service) | `lp` does not obtain certificates. |
| Image: build from this checkout, or a registry image they trust (prefer a digest `…@sha256:`)? | aliyun requires a registry image. |
| aliyun only: region, zones, and confirmation of the monthly cost ESTIMATE that `lp deploy plan` prints. | It creates billable resources. |

## 2. Compose (one machine)

```bash
node selfhost/lp.mjs deploy plan --json                     # add --site-url https://lp.example.com --content-base c.example.com for a real domain
```

Fix every `fail`: exit 4 means install or upgrade the named tool (Docker Engine 24+, compose v2.24+) or free the port or disk; exit 5 means an input is missing, so ask. `plan` writes nothing.

```bash
node selfhost/lp.mjs deploy apply --yes --json              # same --site-url / --content-base as the plan
```

This writes `selfhost/.env` (random secrets, mode 600; an existing file is kept as is), builds and starts the stack, waits for health, creates the first account, removes the bootstrap token, and runs `doctor`. Building needs about 4 GB of free memory and 5 to 15 minutes; use `--verbose` to see build output. Re-running `apply` is safe: it keeps existing secrets and data.

For a real domain, configure the reverse proxy (`selfhost/README.md`, section 正式使用) and then check from outside:

```bash
node selfhost/lp.mjs doctor --base https://lp.example.com --token-file selfhost/.lp/owner-token --strict
```

Run that from a machine other than the server when you can: only then does doctor test that `/internal/*` and the database ports are closed to the outside.

## 3. Alibaba Cloud (Terraform module)

```bash
cp selfhost/terraform/aliyun/m/terraform.tfvars.example ~/livepage.tfvars   # fill in with the human's answers; keep it outside the repo
node selfhost/lp.mjs deploy plan --target aliyun --var-file ~/livepage.tfvars --json
```

The plan runs `terraform init` and `terraform plan` only, saves the plan under `selfhost/.lp/`, and prints what will be created plus the cost ESTIMATE from the module README. Show the human the resource counts and the estimate, and get an explicit yes. Credentials come from the human's own environment (`ALIBABA_CLOUD_ACCESS_KEY_ID` / `ALIBABA_CLOUD_ACCESS_KEY_SECRET` of a RAM user, or an Alibaba Cloud CLI profile); never ask them to paste keys into the chat.

```bash
node selfhost/lp.mjs deploy apply --target aliyun --yes --json
```

`apply` executes only the saved plan, and refuses if the plan or tfvars changed since, or if the plan destroys data (unless the human approved `--allow-data-loss`). Then follow the printed `next_steps`: DNS records, wait for `/var/lib/livepage/provision.status` = `ok`, create the first account on the instance with `livepage-bootstrap` over ECS Session Manager (the human does this or gives you that session; the token is shown once), set `bootstrap_enabled = false` and plan/apply again, then run `doctor --strict` with that token.

## 4. Never

- Never apply a plan the human has not seen. Never pass `--allow-data-loss` or `--yes` on their behalf without their go-ahead for that exact plan.
- Never print, paste, log or commit a secret: `.env`, `space.env`, `.lp/owner-token`, terraform outputs `bootstrap_token` / `ops_internal_token`. Refer to them by file path.
- Never publish MySQL (3306) or Redis (6379) ports, and never expose `/internal/*` through a proxy or load balancer.
- Never edit an existing `.env` to rotate `MYSQL_PASSWORD` (it only takes effect on the first start; see the README).
- Never run `docker compose down -v` (it deletes all data) or `terraform destroy` unless the human asks for exactly that.
- Never point `lp` at the vendor's hosted LivePage; it refuses (exit 3).
- Do not override a refusal (exit 3) by running the underlying commands by hand.

## 5. Hand over

Give the human, from `apply --json` → `handover` and the doctor result:

- the URL, the MCP URL (`<url>/mcp`), and that the doctor passed (or which checks did not, with their hints);
- where the secrets live: `selfhost/.env` (server secrets, back it up with the data), `selfhost/.lp/owner-token` (first account's API token); on aliyun, the terraform state and the token from `livepage-bootstrap`;
- backups: `lp upgrade` makes one before every upgrade; for routine backups see the README section 数据在哪、怎么备份 (aliyun: RDS automatic backups);
- upgrade: `node selfhost/lp.mjs upgrade --yes` (compose: new image, verified backup of database + files + env, start, doctor); roll back with `node selfhost/lp.mjs upgrade --rollback selfhost/.lp/backups/<timestamp> --yes`, which also discards data written after that backup. aliyun: `lp upgrade --target aliyun` prints the steps (manual RDS backup first).

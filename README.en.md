<p align="center">
  <a href="https://getlivepage.com"><img src="assets/logo.svg" width="84" height="84" alt="LivePage logo"></a>
</p>

<h1 align="center">LivePage</h1>

<p align="center">
  <b>The publish button for AI agents.</b><br>
  Open formats, a zero-dependency command line and a self-hosted kit.
</p>

<p align="center">
  <a href="https://getlivepage.com">Website</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="selfhost/docs/README.md">Admin docs</a> ·
  <a href="docs/lpz-format.md">Archive format</a> ·
  <a href="README.md">简体中文</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2F422F" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2020-A3BC89" alt="Node.js 20 or later">
  <img src="https://img.shields.io/badge/CLI-zero%20dependencies-2F422F" alt="CLI has zero dependencies">
</p>

---

LivePage is the publish button for AI agents. It takes the pages, reports and documents an agent produces, gives each one a stable link that keeps working as the content is updated, and collects what readers send back: form submissions, comments, table rows.

This repository is the **self-hosted kit**: everything you need to run your own LivePage instance, plus the command line tool and the open formats. You can also use it without running anything, to open and verify a LivePage archive on your own machine.

> **Project status**
>
> - **No public server image yet.** This repository does not contain the server source, so it cannot build the image. Until a public image is released, you need an image reference from us to run an instance: use the enquiry form on the [enterprise page](https://getlivepage.com/enterprise) (in Chinese) and choose 私有化部署 (private deployment). The command line tool and the archive tools work today without one.
> - **The Alibaba Cloud module has not been applied to a real account yet.** It has passed static validation and mock-provider tests only. Treat a first run as a test.
> - **The administrator documentation is in Chinese**, with an English summary at the top of the index.

## What you can do with it

- **Run your own instance.** One application container, MySQL 8 and Redis 7, on a single machine with Docker Compose or on Alibaba Cloud with the Terraform module. Sign-in goes through your own OIDC identity provider.
- **Publish from an agent or the terminal.** Pages, PDFs and Markdown become links with versions, private / passcode / public visibility, data tables, comments and reader submissions.
- **Take your data with you.** Export a page, a folder or the whole workspace as a `.lpz` archive, and import it into another instance. The format is documented and has JSON Schemas.
- **Open an archive with nothing but Node.js.** `verify` and `view` need no account, no network and no running service.
- **Preview locally.** `serve` runs a page directory on your machine under the same content security policy and data rules as a published page.

## Quick start

### Open an archive (no instance needed)

Needs Node.js 20 or later. Nothing to install.

```bash
node cli/space-cli.mjs verify my-pages.lpz     # is it complete and unmodified? what is inside?
node cli/space-cli.mjs view   my-pages.lpz     # browse every page and version, read-only, offline
```

Archives may come from someone else. Both commands treat the file as untrusted input; [`docs/lpz-view.md`](docs/lpz-view.md) explains exactly what is and is not contained.

### Preview a page directory locally

```bash
node cli/space-cli.mjs serve ./my-page         # http://localhost:8787
```

See [`docs/local-runtime.md`](docs/local-runtime.md) for what matches production and what is a stand-in.

### Run an instance

Needs Docker Engine 24+, Compose v2.24+, Node.js 20+ and an image reference (see *Project status*).

```bash
node selfhost/lp.mjs deploy plan  --image <image>          # checks only, changes nothing
node selfhost/lp.mjs deploy apply --image <image> --yes    # installs, starts, runs the self-check
node selfhost/lp.mjs doctor                                # health report at any time
```

Then open `http://localhost:8092`. For a real domain, single sign-on, backups and upgrades, follow the [administrator documentation](selfhost/docs/README.md). If you are a coding agent, read [`selfhost/SKILL.md`](selfhost/SKILL.md) first.

Commands without `--image`, or with `--build`, need the server source and do not work from this repository.

### Publish to your instance

```bash
node cli/space-cli.mjs push ./my-page --proposal <page id> --token <token> --base https://pages.example.com
```

Without `--base` (or the `SPACE_BASE` environment variable) the command line talks to the hosted service, not to your instance.

## How an instance is put together

```text
 Author's agent / CLI ─┐
 Author's browser ─────┼─ HTTPS ─> reverse proxy or load balancer ─ HTTP 8092 ─> LivePage app ─┬─> MySQL
 Reader's browser ─────┘           (TLS ends here)                                             ├─> Redis
                                                                                              ├─> files (local volume / S3 / OSS)
                                                                                              └─> your OIDC identity provider
```

One instance holds one workspace. Everyone who signs in through your identity provider joins it. More detail, including which data leaves your network, is in [`selfhost/docs/architecture.md`](selfhost/docs/architecture.md).

## Editions

All three run the same application image.

| | Hosted | Self-hosted (community, free) | Enterprise private deployment |
|---|---|---|---|
| Who runs it | LivePage | You | You, with contracted support |
| Workspaces | Many | One | Many, centrally managed |
| Editors | By plan | Unlimited | By contract |
| Sign-in | WeChat and others | One OIDC identity provider | Adds SAML and SCIM |
| Publishing, versions, collaboration, data tables, comments, archives | Yes | Yes | Yes |
| Audit export | No | No | Yes |
| High availability, offline install, long-term support releases | n/a | No | Yes |

The self-hosted edition leaves out what depends on the hosted operator's services (WeChat sign-in and push, the mini program, payments, SMS, CDN purge), and it does not ship the conversion service for PPTX, Word and zip uploads (PDF works). Content moderation and AI features are off by default and can be connected to your own providers. The full list is in [`selfhost/docs/editions.md`](selfhost/docs/editions.md).

## What is in this repository

| Path | Contents |
|---|---|
| [`selfhost/`](selfhost/README.md) | Docker Compose files, the `lp` operator tool (plan, apply, doctor, upgrade, rollback), reverse proxy examples |
| [`selfhost/docs/`](selfhost/docs/README.md) | Administrator documentation: architecture, sizing, install, identity, configuration, backup and upgrade, maintenance, security, data portability, troubleshooting |
| [`selfhost/terraform/aliyun/`](selfhost/terraform/aliyun/README.md) | Terraform module for Alibaba Cloud |
| `cli/space-cli.mjs` | Command line: publish, pull, local preview, export, import, verify and open archives. One file, no dependencies |
| [`docs/lpz-format.md`](docs/lpz-format.md) | The `.lpz` archive format |
| [`docs/lpz-view.md`](docs/lpz-view.md) | Opening an archive without an account |
| [`docs/local-runtime.md`](docs/local-runtime.md) | Local preview (`serve`) |
| [`docs/oidc-login.md`](docs/oidc-login.md) | Single sign-on with OIDC |
| `schema/` | JSON Schemas for the page contract and the archive |

Comments and documents mention files under `src/`, `scripts/` and `test/`. Those belong to the server and are not in this repository.

## Hosted service

Do not want to run it yourself? The hosted service is at [getlivepage.com](https://getlivepage.com). It connects to coding agents over MCP and has a free plan.

## Contributing

Issues and pull requests are welcome. This repository is exported from LivePage's internal repository, so an accepted pull request is applied there and appears here with the next export. [CONTRIBUTING.md](CONTRIBUTING.md) explains how that works and which files are generated.

## Support

Ask questions and report bugs in this repository's issues. Answers are best effort, with no committed response time. Please read [troubleshooting](selfhost/docs/troubleshooting.md) first and attach the output of `lp doctor --json`, with passwords, tokens and reader data removed.

## Security

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in a public issue. Before exposing an instance to the internet, go through the [security checklist](selfhost/docs/security.md).

## Licence

Everything in this repository is licensed under the [Apache License 2.0](LICENSE). The LivePage server and its container image are not covered by it; they are distributed under their own terms. The licence does not grant rights to the LivePage or 活页 names and logos.

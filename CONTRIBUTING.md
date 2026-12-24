# Contributing · 参与

This repository is exported from LivePage's internal repository. Fixes are applied there first and appear here with the next export, so an accepted pull request is closed with a reference to the export that contains it, not merged directly.

本仓库从活页的内部仓库导出。改动先进内部仓库，再随下一次导出出现在这里，所以被采纳的 PR 会关闭并注明包含它的那次导出，不直接合并。

- **Bugs and questions · 问题**: open an issue. Attach `lp doctor --json` output and the image reference. Remove passwords, tokens and reader data from logs first.
- **Pull requests**: keep one topic per pull request. `selfhost/lp.mjs` and `cli/space-cli.mjs` must stay free of dependencies and run on Node.js 20.
- **Generated parts**: `schema/*.json`, and the block marked `generated:local-runtime-pure` in `cli/space-cli.mjs`, are generated from server code. Describe the change you need in an issue instead of editing them.
- **Security · 安全问题**: see [SECURITY.md](SECURITY.md). Do not open a public issue.

By contributing you agree that your contribution is licensed under the Apache License 2.0.

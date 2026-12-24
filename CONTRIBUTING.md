# 参与贡献 · Contributing

本仓库从活页的内部仓库导出。改动先进内部仓库，再随下一次导出出现在这里，所以被采纳的 PR 会关闭并注明包含它的那次导出，不直接合并。

- **问题与疑问**：开一个 issue。附上 `lp doctor --json` 的输出和镜像地址；贴日志前先去掉密码、令牌和读者数据。
- **Pull request**：一个 PR 只做一件事。`selfhost/lp.mjs` 与 `cli/space-cli.mjs` 必须保持零依赖，并能在 Node.js 20 上运行。
- **生成的部分**：`schema/*.json`，以及 `cli/space-cli.mjs` 里标着 `generated:local-runtime-pure` 的那一段，都由服务端代码生成。需要改动请在 issue 里说明，不要直接改。
- **安全问题**：见 [SECURITY.md](SECURITY.md)，不要发公开 issue。

提交贡献即表示你同意按 Apache License 2.0 授权你的贡献。

---

This repository is exported from LivePage's internal repository. Fixes are applied there first and appear here with the next export, so an accepted pull request is closed with a reference to the export that contains it, not merged directly.

- **Bugs and questions**: open an issue. Attach `lp doctor --json` output and the image reference. Remove passwords, tokens and reader data from logs first.
- **Pull requests**: keep one topic per pull request. `selfhost/lp.mjs` and `cli/space-cli.mjs` must stay free of dependencies and run on Node.js 20.
- **Generated parts**: `schema/*.json`, and the block marked `generated:local-runtime-pure` in `cli/space-cli.mjs`, are generated from server code. Describe the change you need in an issue instead of editing them.
- **Security**: see [SECURITY.md](SECURITY.md). Do not open a public issue.

By contributing you agree that your contribution is licensed under the Apache License 2.0.

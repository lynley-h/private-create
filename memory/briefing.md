# 明日开工摘要（Pre-Dreaming 初始快照）

- **生成时间**：2026-12-25T14:49:00Z
- **覆盖范围**：`task-prd-design`、`task-cloud-setup`、`task-app-build`、`task-rules-audit-*`、`task-cloudrun-deploy`、`task-auth-domains`、`task-docs-and-skill`
- **参与 Agent**：`main-agent`、`firebase-rules-auditor`
- **备注**：当前为直接外化后的初始快照；执行首次 Dreaming 轮后将生成正式整理版并沉淀 `memory/knowledge/*.md`。

## 已完成的关键状态
- **线上服务**：`lily-youju` 已部署至 Google Cloud Run（`asia-southeast1`，项目 `calcium-ripsaw-l3zd3`，DB `lily-youju-db`），地址：`https://lily-youju-1075629484823.asia-southeast1.run.app`（`Ready: True`，Auth 授权域名已配置）。
- **安全规则**：`firestore.rules` 经 4 轮独立审计达成 **4 / 5** 并已发布。
- **代码仓库**：`lynley-h/private-create`（`main`）已同步 v1 代码（`eed0020`）、`docs/prd.md`（`fb6dfa7`）与 `README.md`（`c4e203e`）。
- **可复用工作流**：自定义 Skill `continuous-memory-dreaming` 已保存就绪。

## 未决事项 / 待人工确认
1. 是否绑定免费短域名 `https://lily-youju.cloud.run` 或 `https://lily-youju-plan.cloud.run`（当前未创建映射）。
2. 是否立即执行首次 **Dreaming 整理轮**，将 7 条 `pending_dreaming` 条目归并至 `memory/knowledge/`。
3. `memory/` 是否提交进 Git 仓库（或将 `memory/inbox/`、`memory/team/` 加入 `.gitignore`）。
4. 大范围公开分享前，建议人工复核 `firestore.rules` 及审计报告中的 Minor 优化建议（如时间戳绑定 `request.time`、邀请码独立权限文档等）。

## 高优先级避坑提醒
- `.gcloudignore` 中的排除项必须使用根路径锚定（如 `/src/`），否则会误排除 `node_modules/debug/src/` 导致 Cloud Run 启动崩溃。
- Firestore 规则 `matches()` 不支持默认点号匹配换行，非空校验应使用 `val.trim().size() >= 1`；动态 map（如 `splitWeights`）建议交由服务端 Admin SDK 校验。
- 每次新增或变更 Cloud Run / `.cloud.run` 访问域名后，需同步补充到 Firebase Auth 授权域名列表。

## 明日优先加载文件
- [INDEX.md](./INDEX.md)
- [inbox/2026-12-25.jsonl](./inbox/2026-12-25.jsonl)（本地过程日志，已 `.gitignore`）
- [team/2026-12-25.jsonl](./team/2026-12-25.jsonl)（本地过程日志，已 `.gitignore`）

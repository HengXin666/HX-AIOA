# 独立评审节点 (#769)

Agent 工作流 (总览 #768) 的第一个节点: PR 打开或推了新提交时, 自动起一个全新的桥接云 Agent 会话做评审, 它只拿交接物, 评审作为 PR 评论回到 PR; 需改发回作者会话, 同一 PR 第 3 次需改告警群。

## 链路

1. `.github/workflows/review-node.yml`: `pull_request` 的 opened / synchronize / reopened / ready_for_review, 草稿与没配 `AIOA_REVIEW_GRANT` 时跳过, 令牌只读。
2. `tools/review-node.mjs` 组交接物 (协议 `WfHandoff`): PR diff (截到 60 KB 并标明), 改动文件, 正文 Closes / Refs 的 issue 正文与最新一条 `## 功能阐述` 评论, PR 正文与评论里的图片链接, 门禁 (ui: 改了 `client/web` 或 `client/android`; billing: 按 `tools/cf-gate-rules.json`; newFiles: 新增的行为文件, `check-aop` 口径), PR 正文里的 `作者会话: <令牌 id>`; 带时间戳 HMAC 签名 POST 一次, 不等评审回复。
3. `POST /api/v1/workflow/review` (不认 bearer): 没配 `WORKFLOW_HOOK_SECRET` 503, 签名错或时间戳超 5 分钟 401, 正文不对 400; 之后过切点 `agent.workflow.start`。
4. `agent.workflow.start` 的 `core:`: 同一 `repo#pr@sha` 只评一次 (返回 `duplicate`, 失败的可重来), 最近 24 小时最多 50 次; 按评审令牌的网关账号经 `agent.session.send` 新开对话 `评审 PR #N @sha`, 第一条是提示词 `workflow-review` 渲染的交接物; 写运行记录 `aioa_wf_run` (工作流自己的 D1 `WORKFLOW_DB`, #1440; 日上限在占位语句里一起判)。
5. 网关回调 → `agent.reply.archive` 的 `core:` 先认评审运行的对话, 交给 `agent.workflow.verdict`: 协议 `parseReview` 切出 `## 交互评审` / `## CF 额度评审` / `## 代码评审`, 没有代码评审段不落定 (等下一条回复); 落定一次后每段经 `vcs.pr.comment` 发一条评论 (首行段名, 第二行 `独立评审节点 · <Agent 名> · <sha 前 7 位>`), GitHub 授权插件以评审令牌颁发人的授权发。
6. `agent.workflow.route` 的 `core:` 按协议 `reviewRoute`: 通过结束; 需改且之前需改次数 < 2 回滚 (提示词 `workflow-rollback` 的 rollback 节经网关发回作者会话, 作者会话令牌有网关目标时); 否则告警群 (warn 节, 经 pipeline)。

## 配置

见 [env.md](../deploy/env.md): 仓库变量 `AIOA_REVIEW_GRANT` (评审者令牌 id), `AIOA_ALERT_CHANNEL` (告警群号), `AIOA_BASE` (AIOA 地址), 仓库 secret `WORKFLOW_HOOK_SECRET` (部署同步给 Worker)。关掉: 删 `AIOA_REVIEW_GRANT`。

## CF 额度

每个 PR 事件唤醒一次: 1 次 Worker + DO 请求开会话; 运行记录开始 2 次写 (占位, 记对话), 落定 2 次写; 每条网关回复多 1 次按对话的索引查询。不轮询。

## 不做

蓝图编辑器界面与其它阶段的自动派发 (#768 后续), 行级评论, `## 切面放行` (只有主人发), 本机 Agent 的作者会话回滚 (先只靠 PR 评论)。

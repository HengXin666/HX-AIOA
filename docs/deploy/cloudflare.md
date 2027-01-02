# 服务端部署 (Cloudflare Workers)

服务端部署到 Cloudflare, 域名 `aioa.woa.qzz.io`。支持三种方式:

- **本地手动**: 在 `server/` 下 `pnpm run deploy` (需要本机已 `wrangler login`)。
- **合入 main 自动部署** (#841): PR 合入 main 后 `服务端部署` workflow 自动跑一次 `wrangler deploy` (Web 端随服务端一起构建上线); 只改 `docs/`, `client/android/` 或 Markdown 的合入不部署。连着合入时排队, 正在部署的不打断, 排队的只留最新一个。部署后冒烟, 失败自动回滚; 迁移前记书签, 数据版本闸门与部署断线见 [upgrade.md](upgrade.md)。
- **GitHub Actions 手动触发**: 打开 Actions 页运行 "服务端部署", 点一下就跑一次, 本机无需登录 CF; 改了仓库 secret / variable 后用它同步到 Worker。

## 一次性配置

在仓库 Settings → Secrets and variables → Actions → New repository secret 添加:

| 名称 | 内容 | 必填 |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API Token, 权限见下 | 是 |
| `CLOUDFLARE_ACCOUNT_ID` | `1783b3f87c780c3fbca6dab5aaed19a7` | 是 |
| `AUTH_TOKEN` | 客户端令牌; 仅当需要由 CI 同步 Worker 密钥时才填 | 否 |

### CLOUDFLARE_API_TOKEN 怎么建

只要这一个令牌: 部署, 官网发布, CF 额度页, 邮件插件都用它 (#2334)。Cloudflare 后台 → My Profile → API Tokens → Create Token → Custom token, 权限:

- **Account** · Workers Scripts · **Edit** (部署 Worker, 同步 Worker 密钥)
- **Zone** · Workers Routes · **Edit** (绑定自定义域名)
- **Account** · Account Settings · **Read**
- **Account** · D1 · **Edit** (部署自动建 `hx-aioa-review` 代码评审库与 `hx-aioa-workflow` 工作流库; 没有它代码评审插件报 "评审存储不可用", 工作流退回 `temp-email-db`)
- **Account** · Account Analytics · **Read** (CF 额度页, 见 [cf-usage.md](cf-usage.md); 没有它额度页读不到数据)
- **Account** · Cloudflare Pages · **Edit** (仅仓库变量 `SITE_CF_PAGES=1` 发布官网时要)
- **Account** · Email Routing Addresses · **Edit** (可选, 邮件插件列出与添加转发目标邮箱; 没有它规则编辑器改为手填地址, 部署不受影响)
- **Account** · Workers KV Storage · **Edit** (可选, 若以后用到 KV)

`CF_ANALYTICS_TOKEN` / `CF_MAIL_TOKEN` 不用配: 部署时没配就把这个令牌同步成 Worker 密钥 `CF_API_TOKEN` / `CF_MAIL_TOKEN`。只有想把权限拆开 (比如额度页用一个只读令牌) 时才单独配, 配了优先用。

已有 token 补权限: API Tokens → 该 token 右侧 ⋯ → Edit → Add more → 选上面缺的那项 (如 Account · D1 · Edit, Account · Account Analytics · Read) → Continue to summary → Update Token, 不用换 GitHub secret, 再跑一次 deploy 即生效。

Account Resources 选 `Heng_Xin`; Zone Resources 选 `woa.qzz.io` (自定义域名在该 zone 下)。

> 不要用 `wrangler login` 产生的 OAuth token 填进 CI: 它几十分钟就过期, 撑不住长期使用。

## 运行时密钥 (AUTH_TOKEN 等)

> 全部变量 (必填, 可选, 插件携带) 和仓库里对应的名字见 [env.md](env.md), 以那张表为准。

Worker 的运行时密钥 (`AUTH_TOKEN` / `MIPUSH_APP_SECRET` 等) **不是**部署命令的一部分, 用 `wrangler secret put` 单独设置, 已设置过一次就长期保留。

- 当前 `AUTH_TOKEN` 已在 Worker 里配置好, 手动触发的部署**不会覆盖**它。
- 若确实想让 CI 一并同步 `AUTH_TOKEN`, 在 GitHub 里也加一个同名 `AUTH_TOKEN` secret, workflow 会在部署后自动 `secret put`。
- v1 接入 (#3) 建议再设置 `TOKEN_SECRET` (仓库 Actions secret, 部署时自动同步到 Worker; 或手动 `wrangler secret put TOKEN_SECRET`, 任意长随机串): 各接入 key 的 webhook 签名密钥由它派生, GitHub Webhook 验签需要它; 更换后所有 `webhookSecret` 随之改变。

## 部署后会做什么

以 `.github/workflows/deploy.yml` 为准, 主要步骤:

1. 配了 `PRIVATE_PLUGINS_KEY` 时拉私有插件源; `pnpm install --frozen-lockfile` 安装依赖 (有私有源时再跑 `pnpm run test:private`)
2. `pnpm run typecheck` 类型检查, `pnpm run check:kit` 组件库核对
3. 校验 `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` 存在
4. 复制探针脚本与 `hxaioa.mjs` 到 `server/public`, 生成更新说明, 构建 Web 端并复制进 `server/public`
5. 确保 R2 桶 `hx-aioa-files` 与工作流 D1 `hx-aioa-workflow` (建不了时分别去掉绑定 / 退回 `temp-email-db`), 跑 `.github/scripts/env_doc_check.py`
6. `node tools/release-ready.mjs --wait 900`: 等协议钉死的 `cli-v<CLI_VERSION>` 与 `skill-hx-aioa-v<CORE_SKILL_VERSION>` 的资产与 `SHA256SUMS` 都上传完 (由 `cli.yml` 发), 15 分钟没齐就红, 不部署 (#1771: 服务端经 `ctx/me` 报应有版本, 部署先于发版时 `hxaioa update` 会 404)
7. `wrangler deploy` 部署 Worker 并绑定自定义域名, 之后把仓库 secret / variable 同步成 Worker 密钥

## 注意

- 部署只发代码, 不改 DNS (自定义域名由 `wrangler.toml` 的 `[[routes]]` 声明, 首次部署时自动建)。
- 按 UA 拦截 (2026-12-09 在 https://aioa.woa.qzz.io 实测): curl, node, python-requests, Go-http-client, okhttp, axios 的默认 UA 都能过; 只有 Python-urllib 与 libwww-perl 在所有路径上都拿到 Cloudflare 1010 (Browser Integrity Check)。Agent 的 `hx-aioa-agent/1` 与 hxaioa 命令行自己的 UA 都能过。
- 推送机器人 (#718) 的发送接口给脚本与 GitHub 托管 runner 用。站点开了 Bot Fight / Managed Challenge 时, 在 CF 后台 Security → WAF → Custom rules 加一条跳过规则: 表达式 `(starts_with(http.request.uri.path, "/api/v1/bots/") and ends_with(http.request.uri.path, "/send") and http.request.method eq "POST")`, 动作 Skip, 勾掉 Bot Fight Mode 与 Managed Challenge; 只跳这一条路径, 靠令牌鉴权与每分钟 20 条限速防滥用。没开这些挑战时普通 curl 默认 UA 本就能过 (上一条实测)。

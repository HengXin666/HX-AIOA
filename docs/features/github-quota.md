# GitHub Actions 额度 (#766)

主人在 App 里一眼看到本月 GitHub Actions 用了多少分钟, 还剩多少, 哪个仓库最费; 不用再去 github.com/settings/billing。

## 入口

额度属于 GitHub, 只有一个入口: 资源 → GitHub 页顶部 (#780; #766 首版放在工作台第一层, 资源分栏, 安卓切换岛弹层与资源站, 四处入口, 已收掉)。

- #1361 起额度是 github 插件的服务端界面 `hengxin666.github.quota` (`server/src/github/quota-view.ts`), 挂 `res.detail` (order 10, GitHub 页最上面一张); 两端 GitHub 页 (Web `#/res/gh` 的 `resources/Github.tsx`, 安卓 `ui/GithubPage.kt`) 只画插槽, 不再有手写的额度条, 额度子页与 `#/res/gh/quota` / `gh#quota` 路由。 #1733 (主人 #24355 要求 Web 恢复原版) 起 Web 又回到手写: GitHub 页顶部额度条 `GhQuotaBrief`, 详情子页 `#/res/gh/quota` 的 `GhQuotaPage` (`resources/GhQuota.tsx`), 读 `GET /api/v1/github/quota`; 安卓也是手写: GitHub 页顶 `GhQuotaEntry`, 子页 `gh#quota` / `#quota` 的 `ui/res/GhQuotaPage.kt`。两端 GitHub 页都不画 `res.detail` 插槽, 插件界面 `hengxin666.github.quota` 仍在清单里登记。
- 界面: 本月百分比 (等级色: 70% 起警告, 90% 起危险), 分钟, 剩余, 距重置; 计划, 公开仓库分钟, 存储, 已付; 按天走势; 分仓库排行; 读不到账单时是授权指引 (认出的令牌种类, 缺的权限, 步骤与直达链接)。
- 只在本账号启用了 GitHub 插件时出现。

## 页面

本月 (UTC 自然月) 计入额度的分钟 / 计划额度 (free 2,000, pro 3,000, team 3,000, enterprise 50,000), 剩余, 距下次重置 (每月 1 日 UTC 0 点), 计划, 公开仓库分钟 (不计费), 存储 (GB, 本月平均), 本月已付 (美元, 超额才非 0); 按天走势; 分仓库排行 (账单分钟, 占额度, 运行次数, 失败 / 抽样, 平均时长), 别人名下的仓库标 "不计入你的额度"。

## 数据

`GET /api/v1/github/quota` (`server/src/github/api.ts`, `GithubAcct.quota`, 取数 `account.ts` 的 `fetchQuota`, 聚合是协议纯函数 `githubQuotaOf`), 用账号自己绑的 GitHub 令牌:

| 调用 | 给什么 | 要的权限 |
| --- | --- | --- |
| `GET /user` | login, 计划 | 任意 |
| `GET /users/{login}/settings/billing/usage?year&month` | 增强账单用量: 按天, 按 SKU, 按仓库的分钟与金额 (只对用上新版账单平台的账号开放) | 经典 / OAuth 令牌 `user`; 细粒度令牌与 GitHub App 用户令牌 账号权限 Plan 只读 | <!-- check-docs: ignore -->
| `GET /user/repos?visibility=private&affiliation=owner` | 哪些仓库是私有的 (只有私有仓库计入额度) | 经典 / OAuth `repo`; 细粒度 Repository access 覆盖这些仓库 + Metadata 只读 |
| `GET /repos/{r}/actions/runs?created=>=本月1日&per_page=100` (关注仓库, 最多 20 个) | 运行次数 (`total_count` 准), 最近 100 次的失败与墙钟时长 | 公开仓库任意; 私有: 经典 / OAuth `repo`, 细粒度 Actions 只读 |

- 计入额度的分钟按 GitHub 规则折算: Linux 1 倍, Windows 2 倍, macOS 10 倍, 公开仓库不计。
- 令牌种类按前缀认 (协议 `githubTokenKind`, #780): `ghp_` 经典, `github_pat_` 细粒度, `gho_` OAuth (gh 命令行与 OAuth 应用), `ghu_` GitHub App 用户令牌, 其余 `unknown`; 不再按有没有 `X-OAuth-Scopes` 头猜是不是经典令牌。来源: 自己在 我的 → GitHub 绑定的 (`bound`), 或主人没绑定时兜底的部署 `GITHUB_TOKEN` (`deploy`)。
- 账单接口 403 / 404 时: 有 `X-OAuth-Scopes` 头 (经典, OAuth) 且没有 `user`, `needScope` 是缺的 scope (`user`, 连 `repo` 也缺时一起写); 没有这个头 (细粒度, App) 报 `Plan (只读)`。同时下发 `auth` (协议 `githubAuthHelp`): 标题写认出的种类与缺的权限, 步骤 (经典: 编辑令牌勾 user; 细粒度: Edit 里 Plan 只读等; OAuth: `gh auth refresh -h github.com -s user` 或自建令牌; 部署令牌先说来源) 与直达链接 (`github.com/settings/tokens`, `/settings/personal-access-tokens`, 新建页), 两端照着画。权限齐了还失败写 `billingError`, 带 GitHub 的状态码与 message (404 加一句新版账单平台)。这时分钟类字段都是 `null`, 等级 `unknown`, 运行抽样照常。 <!-- check-docs: ignore -->
- 一键 GitHub 授权 (OAuth 设备码) 还没接到账号绑定: 现有设备码在 `hengxin666.gh` 插件里, 令牌 8 小时过期要续期, 账号绑定没有存续期令牌的地方, 另开 issue。
- 等级 (`ok` / `warn` / `danger` / `unknown`) 由服务端 `githubQuotaLevel` 算好下发, 两端只按它取令牌色。

## 成本

一次刷新约 23 个 GitHub 子请求 (免费计划每次调用上限 50)。结果走 `cfCached` (内存 + Cache API) 缓存 1 小时, 不写 DO / D1 / KV; `fresh=1` 仍至少隔 5 分钟。#780 起只在打开 GitHub 页时取, #1361 起由插槽批量接口渲染界面时取 (界面不轮询, 同一小时缓存), 不再每次开 App 由侧栏取。按主人一天开 50 次页面估: Worker 请求 +50 / 天 (额度 10 万), DO 请求 +50 (每次 1 个 Hub 请求), DO 行读写 0。见 HX-Home `wiki/shared/cf-account-quota.md`。

## 切点

- `ui.res.github.quota`: GitHub 页的额度块 (入参: 额度结果; 结果: 界面树); #1361 时改成插件界面 `hengxin666.github.quota` 挂 `res.detail` 插槽; 现在两端都是手写 (Web `GhQuotaBrief` / `GhQuotaPage`, #1733; 安卓 `GhQuotaEntry` / `GhQuotaPage`), 插槽不画。
- `github.quota.auth`: 读不到账单时的授权指引 (入参: 令牌种类, 来源, 缺的 scope; 结果: `GithubAuthHelp`); 默认 `core:` 实现是协议 `githubAuthHelp`, 插件可换文案或改成自己的授权流程。
- `github.quota.read`: 取数与聚合 (入参: 令牌, 关注仓库, 时间; 结果: `GithubQuotaResult`); 默认 `core:` 实现是 `fetchQuota` + `githubQuotaOf`, 插件可改阈值, 改计划额度表或短路成别的来源。
- 切点运行时 `aop.run` 已落地 (#1168), 但 `github.quota.auth` / `github.quota.read` 还没登记进 `AOP_POINTS`, 服务端直接调 core 实现; 登记后多个插件同点各自条件短路可共存。

## 不做

组织 (org) 账单, Copilot / Packages / Codespaces 额度, 超额推送提醒, 安卓平板左侧导航入口。

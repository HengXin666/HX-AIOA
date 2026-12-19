# GitHub Actions 额度 (#766)

主人在 App 里一眼看到本月 GitHub Actions 用了多少分钟, 还剩多少, 哪个仓库最费; 不用再去 github.com/settings/billing。

## 入口

- 电脑端: 侧栏 工作台 第一层 "GitHub 额度" (`client/web/src/ui/shell/GhQuotaNav.tsx`), 行尾常显本月百分比, 70% 起警告色, 90% 起危险色; 读不到账单显示 `?`。侧栏收成图标栏时图标右上一个等级色点。点进 `#/res/ghq` (资源分栏 "GitHub 额度")。
- 安卓手机: 底部中间岛 (切换项目) 弹层标题下一张行卡 (`ui/bus/ProjectSwitch.kt` → `ui/res/GhQuotaPage.kt` 的 `GhQuotaEntry`), 资源站 "代码" 段 GitHub 下一行; 点了推入整页 (`BusPage.Kind.GH_QUOTA` / 资源站 route `ghq`)。
- 都只在本账号启用了 GitHub 插件时出现。

## 页面

本月 (UTC 自然月) 计入额度的分钟 / 计划额度 (free 2,000, pro 3,000, team 3,000, enterprise 50,000), 剩余, 距下次重置 (每月 1 日 UTC 0 点), 计划, 公开仓库分钟 (不计费), 存储 (GB, 本月平均), 本月已付 (美元, 超额才非 0); 按天走势; 分仓库排行 (账单分钟, 占额度, 运行次数, 失败 / 抽样, 平均时长), 别人名下的仓库标 "不计入你的额度"。

## 数据

`GET /api/v1/github/quota` (`server/src/github/api.ts`, `GithubAcct.quota`, 取数 `account.ts` 的 `fetchQuota`, 聚合是协议纯函数 `githubQuotaOf`), 用账号自己绑的 GitHub 令牌:

| 调用 | 给什么 | 要的权限 |
| --- | --- | --- |
| `GET /user` | login, 计划 | 任意 |
| `GET /users/{login}/settings/billing/usage?year&month` | 增强账单用量: 按天, 按 SKU, 按仓库的分钟与金额 | 经典令牌 `user`; 细粒度令牌 账号权限 Plan 只读 |
| `GET /user/repos?visibility=private&affiliation=owner` | 哪些仓库是私有的 (只有私有仓库计入额度) | `repo` |
| `GET /repos/{r}/actions/runs?created=>=本月1日&per_page=100` (关注仓库, 最多 20 个) | 运行次数 (`total_count` 准), 最近 100 次的失败与墙钟时长 | `repo` |

- 计入额度的分钟按 GitHub 规则折算: Linux 1 倍, Windows 2 倍, macOS 10 倍, 公开仓库不计。
- 账单接口 403 / 404 时看响应的 `X-OAuth-Scopes`: 经典令牌没有 `user` 报 `needScope: "user"`, 细粒度令牌 (没有这个头) 报 `Plan (只读)`; 其余失败写 `billingError`。这时分钟类字段都是 `null`, 等级 `unknown`, 运行抽样照常。
- 等级 (`ok` / `warn` / `danger` / `unknown`) 由服务端 `githubQuotaLevel` 算好下发, 两端只按它取令牌色。

## 成本

一次刷新约 23 个 GitHub 子请求 (免费计划每次调用上限 50)。结果走 `cfCached` (内存 + Cache API) 缓存 1 小时, 不写 DO / D1 / KV; `fresh=1` 仍至少隔 5 分钟。Web 侧栏与页面共用一份数据, 页面可见时 30 分钟才再取一次; 安卓只在打开切换弹层, 资源站或整页时取 (先显示本机缓存)。按主人一天开 50 次页面估: Worker 请求 +50 / 天 (额度 10 万), DO 请求 +50 (每次 1 个 Hub 请求), DO 行读写 0。见 HX-Home `wiki/shared/cf-account-quota.md`。

## 切点

- `ui.shell.nav.ghquota`: 电脑侧栏工作台的额度行 (入参: 额度结果; 结果: 一行的标题, 读数, 颜色); 默认 `core:` 实现是 `GhQuotaItem`。
- `ui.res.ghquota.entry`: 安卓切换岛弹层与资源站的额度行; 默认 `core:` 实现是 `GhQuotaEntry`。
- `github.quota.read`: 取数与聚合 (入参: 令牌, 关注仓库, 时间; 结果: `GithubQuotaResult`); 默认 `core:` 实现是 `fetchQuota` + `githubQuotaOf`, 插件可改阈值, 改计划额度表或短路成别的来源。
- 切点运行时 (P1) 还没落地, 以上先登记 id; 多个插件同点各自条件短路可共存。

## 不做

组织 (org) 账单, Copilot / Packages / Codespaces 额度, 超额推送提醒, 安卓平板左侧导航入口。

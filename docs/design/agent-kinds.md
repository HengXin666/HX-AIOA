# 三种 Agent: 本地 Agent 与云 Agent 的两种模式 (#534)

主人 2026-12-08 推翻 "群 Agent" 的接入, 分成三种。原话见 issue #534, 与本文冲突时以原话为准; 细节主人后续还要定, 所以结构只做一张表, 改说法或加种类只动表。

## 1. 三种 Agent

| 种类 (`AgentKind`) | 是什么 | 怎么干活 | 凭据 | 权限上限 |
| --- | --- | --- | --- | --- |
| `local` 本地 Agent | 本机命令行: Claude Code, Codex, 反重力, PI, OMP, DSH, Z code 等 | 被 @ 时收触发包 (`hxaioa ctx listen`) | 外接令牌 `hxc_` | read, listen, send |
| `cloud-user` 云 Agent · 用户触发 | 云端容器里的个人助理 (Hark, Muse, Grok bot 等), 只能发消息指挥 | 主人在它自己的对话里发话才动, 只用 `hxaioa ctx` 读写群 | 外接令牌 `hxc_` | read, send |
| `cloud-poll` 云 Agent · 定时巡群 | 同上 | 它自己的定时任务轮询群消息并处理, 沿用原 "群 Agent" 的全部逻辑 (报到, skill, 自适应定时, 仅推送) | 群密钥 `hxk_` | 本群写, 可读群列表读 |

- 真源: `protocol/src/v1/agent-kinds.ts` 的 `AGENT_KINDS` 表 (名字, 一句话说明, 凭据, 权限上限); 两端的入口与 tab 都读它, 不另写文案。
- 一句话说明 (tab 下面那行): 用户触发 "你发话它才动, 只用我们给的工具", 定时巡群 "它定时看群消息, 自己接活处理"。界面不用 "放养 / 不放养" 两个词。

## 2. 一句话接入

三种都只收一句: `严格按照 <url> 把我配置` (`agentSetupLine`)。`<url>` 是服务端托管的网页指引 `/agent-setup/<凭据>` (`PATH_AGENT_SETUP`, `server/src/agent-setup-page.ts`):

- 外接令牌: 按令牌的种类出正文, 用户触发的云 Agent 用提示词 `cloud-user` (服务端提示词体系, 提示词页可改), 本地 Agent 按颁发时选的产品用 `ctx-connect-*` / `ctx-grant`。
- 群密钥: 出原来的新接入说明 (`setup-new` / `push-setup-new`, 带主人写的任务, 任务存在 `ChatAgent.task`)。
- 正文每次打开现算, 不缓存; 吊销或过期的凭据给 404 页。凭据在地址里, 和原来接入语里带密钥同一个风险, 页面带 `no-referrer` 与 `noindex`。

原来复制整段接入语的做法删掉; 定时巡群的 "复制接入说明 (不换密钥)" 与报到, 版本落后提醒不变 (主人: 后者沿用当前逻辑)。

## 3. 权限

项目级权限 = 范围 x 权限: 范围是协议的 `CtxScope` (工作区 / 项目 / 域 / 单群, 服务端实时展开, 新群自动可见), 权限是 `CtxPerm` (read 可读, send 可写, listen 被 @ 时收触发包)。颁发时服务端用 `permsAllowed` 按种类拒收超出上限的权限 (用户触发的云 Agent 不给 listen), 读写时由外接令牌原有的校验执行, 群主关了 "允许本地 Agent 读取" 的群照旧读不到。定时巡群的云 Agent 仍是群密钥的 本群 + 可读群白名单, 后续若要统一到范围 x 权限, 只改它的凭据一格。

## 4. 入口

群里直接接入: 输入卡 + 菜单里的 "接入 Agent" (两端同位, 对标主流 IM 把加机器人放在附件菜单) 打开同一个弹层, 先选本地 Agent 或云 Agent, 云 Agent 页是两个 tab (用户触发 | 定时巡群), 每个 tab 一行说明; 生成后只给那一句话和复制按钮。不经 群信息 → 更多 → 设置, 也不跳 我 → 外接令牌。

## 5. 迁移

- 外接令牌: 开库时一次 `UPDATE` 给没有种类的令牌补 `kind: local` (它们都是本地 Agent 颁发的), 有种类的行不动, 重跑不写。
- 群密钥接入的 Agent 不改数据, 它们就是定时巡群的云 Agent。
- 产品 "Hark" 从本地 Agent 的产品表里去掉, 它的提示词 `ctx-connect-hark` 并进 `cloud-user`。

## 6. 待主人定

- "放养 / 不放养" 与两种模式的对应 (本文按 issue 里两行定义落地)。
- 定时巡群是否也改用外接令牌 (范围 x 权限), 以及重新设置是否也走网页指引。
- Cloudflare 的人机验证若拦到 `/agent-setup/*`, 部署时需放行这条路径。

# 工作区知识库: 来源, 索引, 检索切点, 权限隔离, Agent 引用 (#953)

> 状态: 第一切片 (AIOA 侧 `topic` / `handoff` 检索, `hxaioa ctx kb`) 第二切片 (群里引用挂 `data.kb`, 切点 `ws.knowledge.cite`, skill 引用规矩) 与第三切片 (两端在气泡下画引用) 已实现; 群精选 `pick` 第一片 (#971) 已实现: 读得到的日报 / 周报群里转发进来的消息, 引用 `[kb:pick:<群>/<seq>]` 同群读得到才 ok, 点了定位到那条; 机器侧在 #970。口径按第 8 节推荐定 (第 9 节)。

![工作区知识库: 来源, 索引, 检索切点, 权限, 引用](workspace-knowledge/arch.svg)

## 0. 派活原话 (2026-12-21, Heng_Xin)

> 工作区知识库设计片: 先开 issue 写清目标与验收, 设计落 docs (知识来源/索引/检索切点/权限隔离/Agent 如何引用, 与现有工作区凭证模型对齐), 提 PR; 只做设计不写实现, 拿不准的口径在 issue 里列选项与推荐。

## 1. 要解决什么

Agent 在一个工作区里干活时, 定过的口径与出处散在仓库文档, 议题结论, 交接包, 群精选与合入 PR 的说明里。新接入的 Agent 要从头翻, 群里同一个口径反复解释, Agent 说 "之前定过" 却给不出出处。

知识库 = 一个工作区 (按 git 远端键认, 同 `workspace-mapping.md` 第 11.1 节的逻辑工作区) 上 Agent 能检索, 能引用出处的那部分沉淀。它是一个检索视图, 不是一份新的存储: 每条命中都指回原处 (文件@提交, 议题, PR, 消息)。

## 2. 名词

| 词 | 意思 |
| --- | --- |
| 远端键 | 逻辑工作区的键 (`WsBind.key`, #749), 同一仓库在本机与 VPS 上是同一个键 |
| 来源 | 一类知识, 如 `repo` (仓库文档), `pr` (合入 PR 的说明), `topic` (议题结论), `handoff` (交接包结论与记忆), `pick` (群精选); 插件可加 |
| 命中 | 检索结果的一条: 来源, 引用 id, 标题, 摘录, 时间, 版本 |
| 引用 id | 能定位回原处的 id, 见第 6 节 |

## 3. 知识来源

只收明确沉淀过的; 不收全量聊天 (第 8 节口径 3)。

| 来源 | 内容 | 在哪 | 谁写 | 版本 |
| --- | --- | --- | --- | --- |
| `repo` | `AGENTS.md` (各层), `docs/**/*.md`, `skills/**/*.md` | 工作区所在机器的 git 仓库 | 合入主线的提交 | 主线提交 sha |
| `pr` | 已合入 PR 正文的 `## 更新说明`, `## Why`, issue 上的 `## 功能阐述` | GitHub (经 hxoad 本机 `gh` 拉, 存进机器侧索引) | PR 作者与评审 | PR 号 + 合入提交 |
| `topic` | 议题卡的目标与结论 (`Topic.card`), 结论消息 | AIOA (议题, #832) | 结议题的人 | 议题 id + 卡版本 |
| `handoff` | 交接包的 `conclusions` 与 `memory` (#877) | AIOA (外接令牌的交接包) | Agent 自己 | 更新时间 |
| `pick` | 群精选 (精选消息) | AIOA (群消息) | 群里有权精选的人 | 消息 seq |
| 插件 | 如 wiki 同步 (#906 跨仓约定), 外部文档 | 插件自己的数据 | 插件 | 插件给 |

不收: 未合入的分支与草稿, 令牌与密钥 (含 `.env`, 接入说明全文), 私聊, 别人工作区的仓库。

## 4. 索引

推荐 (第 8 节口径 1, 2):

- 机器侧 (`repo`, `pr`): hxoad 在本机为每个远端键建一个 SQLite FTS5 表 (`tokenize = trigram`, 中文按三字切也能查到), 主线有新提交时按 `git diff --name-only` 增量重建改动的文件; `pr` 在合入后由 hxoad 用本机 `gh` 拉一次正文写入。索引是可丢的缓存: 删了从 git 与 GitHub 重建。
- AIOA 侧 (`topic`, `handoff`, `pick`): 不建新表, 检索时在 Hub DO 里对已有记录做关键词过滤 (这些记录本来就在, 量小); 每次检索 0 行写入。
- 同一仓库在多台机器上时只查机器顺序 (#749) 里第一台在线的; 都离线时只给 AIOA 侧结果, 并在回应里标 `repoOffline: true`。

## 5. 检索切点

两个切点已登进协议 `AOP_POINTS` (第一切片, core 在 `server/src/ctx/kb.ts`); `ws.knowledge.search` 的入参还带 `rooms` (过了 `agent.read.guard` 后这把令牌能读的群), 插件不用再自己算。

| 切点 | 入参 → 结果 | 同步 | core | 插件能做什么 |
| --- | --- | --- | --- | --- |
| `ws.knowledge.search` | (外接令牌, 问句, 远端键?, 来源?, 条数) → `{ hits: KbHit[], repoOffline? }` | 否 | 按第 6 节算出这把令牌能看的远端键与范围; 机器侧经 hxoa 切面查第一台在线机器的索引, AIOA 侧现查; 合并后按分数与时间排, 截到条数 | 加命中 (自己的来源), 重排 (如向量检索), 过滤, 整个短路 |
| `ws.knowledge.sources` | (外接令牌) → 来源列表 (`list` 型, 每项 id, 名字, 是否可用) | 否 | 内置五种, 按令牌有没有工作区标 `repo` / `pr` 可用与否 | 增删来源; 与 `ws.knowledge.search` 一起用 |

```ts
// 协议草案 (只示意字段, 不落代码)
type KbHit = { source: string; ref: string; title: string; snippet: string; at: number; version?: string; url?: string };
type KbSearchReq = { q: string; key?: string; sources?: string[]; limit?: number }; // limit 默认 8, 最多 20
```

- 服务端接口草案: `GET /api/v1/ctx/kb?q=&key=&source=&limit=` (外接令牌), 对应 CLI `hxaioa ctx kb "<问句>" [--source topic,handoff] [--limit n]` (用的是外接令牌, 所以放在 `ctx` 下; 机器侧那片再加 `--key`)。
- 机器侧经切点 `agent.workspaces` 已有的 hxoa 切面拿到 "这把令牌在哪台机器能用哪个工作区", 再用那台 hxoad 的接口查; 有工作区的 Agent 也可以直接在自己的工作树里 `hxoa kb` 查本机索引, 结果一样。

### 5.1 机器侧接口 (#970 片 1 已落, hxoad 片 2 / 3 照此实现)

- AIOA → hxoad: 管理令牌, `GET /v1/admin/workspaces/<工作区 id>/kb/search?q=<问句>&limit=<条数>`, 回 `{ ok: true, hits: KbHit[] }`。用工作区 id 而不是远端键: AIOA 只知道映射绑定的工作区 id, 远端键由 hxoad 自己从工作区解析。旧版没有这个接口回 404, AIOA 当 "没有命中" 处理, 不算离线。
- `KbHit.source` 只收 `repo` / `pr`; `ref`: repo 为 `<路径>#<锚>@<短 sha>` (锚可省, 路径不含 `..`), pr 为 PR 号; 不认得的命中 AIOA 丢掉, 摘录截到 300 字 (协议 `kbRepoHits`)。
- AIOA 侧在 `server/src/hxoa/kb.ts`: `ws.knowledge.sources` 只给授权带工作区标记的令牌列 `repo` / `pr` (一个工作区都没接上时标不可用); `ws.knowledge.search` 按授权关联的工作区, 依映射机器顺序问, 连不上回落下一台, 都连不上回 `repoOffline: true`。
- 不加 `key` 参数: 一把令牌只问它授权关联到的工作区, 不能指定别的仓库。

## 6. 权限隔离 (与工作区凭证模型对齐)

不建第三套令牌; 一次检索只认调用它的外接令牌 (`workspace-mapping.md` 第 5 节: 一条授权 = 外接令牌 + 各绑定上的 hxoa 连接令牌)。

| 来源 | 这把令牌能看什么 | 判定 |
| --- | --- | --- |
| `repo`, `pr` | 这把令牌的可用工作区 (映射解析 ∪ 直授, 切点 `agent.workspaces`) 对应的远端键 | 授权上没有 `workspace` 标记的令牌看不到 (第 8 节口径 4) |
| `topic`, `pick` | 令牌 `CtxScope` 能读的群与议题 | 同 `hxaioa ctx read`, 过 `agent.read.guard` (含群主的 "范围 Agent 读本群" 开关, #723) |
| `handoff` | 只有这把令牌自己的交接包, 以及交接包现有规则 (#877, 切点 `agent.handoff.inject`) 本来就会带给它的那份 | 同交接包现有规则, 不另开口子 |

- 吊销外接令牌 (`agent.grant.revoke`) 即刻看不到任何来源; 机器侧索引不随令牌删 (它属于工作区, 不属于 Agent)。
- 建映射的人 (`owner`) 的 hxoad 额度: 机器侧检索算在 `owner` 账号的 hxoa 插件 `budget.requestsPerDay` 里, 同 `MappingStatus`。
- 摘录在服务端截短 (每条最多 300 字), 不回整篇; 要全文 Agent 用有权限的原通道去读 (`hxoa cat`, `hxaioa ctx topic N`)。

## 7. Agent 如何引用

- 回复里引用写成 `[kb:<来源>:<引用 id>]`, 引用 id:
  - `repo`: `<路径>#<标题锚>@<短 sha>`, 如 `[kb:repo:docs/design/aop.md#3.1@4dd3d45]`
  - `pr`: PR 号, 如 `[kb:pr:951]`; 议题上的功能阐述用 issue 号 `[kb:issue:899]`
  - `topic`: 议题 id, 如 `[kb:topic:7049]`
  - `handoff`: `[kb:handoff:<令牌 id>]`
  - `pick`: `[kb:pick:<群 id>/<seq>]`
- 服务端先核对 (第二切片): 发进群的正文里的引用经切点 `ws.knowledge.cite` 按发消息的令牌解析成 `data.kb`; 只有令牌读得到且就在这个群的议题带标题, 别的群的议题与交接包只给 `ok: false`, 群里看到的不多于本来能看的。
- 两端按 `data.kb` 画 (第三切片, 协议 `kbChips`, 安卓 `proto/KbRefs.kt`): 正文不改; 气泡下一行 `引用 · <议题标题>` 可点打开议题, 其余一行弱提示 `另有 N 条引用不可见`, 不露来源, id 与内容; 没有 `data.kb` 的消息什么都不画; 以下原设想 (跳仓库文件, PR, 议题, 群里那条); 引用不了的原样显示, 不报错。
- 写进核心 skill 与初始化提示的规矩 (第 3 片加): 说 "之前定过" 时先 `hxaioa ctx kb`, 有命中就给引用, 只摘一句结论, 不大段复述; 没有命中就直说没查到, 不编。
- 不进桥接转发: 转发仍只传信息 (#875), Agent 自己查。

## 8. 待拍板的口径

同 #953 的表, 每项给选项与推荐:

| # | 问题 | 选项 | 推荐 |
| --- | --- | --- | --- |
| 1 | 机器侧索引放哪 | A hxoad 本机 SQLite FTS5 / B AIOA DO SQLite / C 外部 (GitHub wiki, 向量库) | A: 不占 CF 行写入, 离代码最近; 离线回落下一台, 都离线只给 AIOA 侧并标出 |
| 2 | 检索方式 | A 关键词 FTS5 / B 向量 / C 混合 | A 先上; B, C 经 `ws.knowledge.search` 切面换 |
| 3 | 聊天要不要进库 | A 只收精选与议题结论 / B 全量群消息 / C 由 Agent 写 | A: 全量又贵又有隐私面; 想沉淀走交接包结论或议题结论 |
| 4 | 没有工作区的桥接 Agent 能不能查仓库文档 | A 只给 AIOA 侧 / B 经 owner 管理令牌代查 / C 都不给 | A: 不把代码权限借给没被授予工作区的 Agent |
| 5 | 引用格式 | A `[kb:来源:id]` / B Markdown 链接 / C 卡片 | A: Agent 写起来稳, 两端解析, 地址不进正文 |
| 6 | 人能不能查 | A 先只给 Agent / B 同时出 Web 页 | A: 人看的页面另开 |

## 9. 已拍板

- 2026-12-21 Heng_Xin 授权 "拿不准口径按你推荐项直接定": 第 8 节六项都按推荐 (A) 定; 第一切片只做 AIOA 侧 `topic` 与 `handoff`。

## 10. CF 额度

| 路径 | 每次 | 一天 |
| --- | --- | --- |
| 检索 (AIOA 侧) | 1 Worker 请求 + 1 DO 请求, 读已有记录几百行, 0 行写 | 按 Agent 检索次数, 几百次量级 |
| 检索 (机器侧) | 同一请求里经 hxoa 切面打一次 hxoad (出站子请求, 不计 DO 行) | 同上 |
| 建索引 | 在 hxoad 本机, 不碰 CF | 0 |

结论: 机器侧在 hxoad, AIOA 侧只读不写, 主要成本是请求数; 实现那一片照 `docs/deploy/cf-budget.md` 再估, 若检索放到 Agent 每轮必跑则要加节流。

## 11. 分期

| 片 | 内容 | 验收 |
| --- | --- | --- |
| 1 (已做) | 协议 `KbHit` 与两个切点登记; 服务端 AIOA 侧来源 (`topic`, `handoff`) + 接口 + `hxaioa ctx kb`; `pick` 挪到第 2 片 | 令牌范围外的议题查不到; 吊销后 401; 单测共用一份样例 |
| 2 | hxoad 机器侧索引 (`repo`, `pr`) + hxoa 切面接进 `ws.knowledge.search` | 没有 `workspace` 标记的令牌查不到 `repo`; 机器离线回落与 `repoOffline` |
| 2b (已做) | 群里引用: `data.kb` 与切点 `ws.knowledge.cite`; 核心 skill `references/ctx.md` 加引用规矩 (11.5) | 同群才带标题; 单测覆盖 ctx send 与桥接回合卡 |
| 3 (已做) | 两端按 `data.kb` 在气泡下画引用 (Web `chat/KbRefs.tsx`, 安卓 `KbRefView.kt`) | 安卓截图 13-kb-refs 亮 / 暗; 越权标题不出现 |
| 3b (已做, #972) | 初始化提示, 第 4 版增量说明与代发接入说明 (桥接) 加引用规矩 (提示词 `agent-kb-guide`, `AGENT_INIT_VERSION` 3 → 4) | 单测: 初始化, 增量, 代发接入说明都带; 没有 read 不带; 桥接转发不带 |
| 3c (已做, #972) | 网页指引 (`/agent-setup/<令牌>`: cloud-user 与本地各产品接入语, 通用的经 connect-parts keep 段) 同样按 read 带 `agent-kb-guide` | 单测: 云与本地都带且只一次, 没有 read 不带, 改提示词生效, 主人改过的旧模板原样 |
| 4 | (可选) 向量检索插件, 人看的页面 | 另开 issue |

## 12. 不做

- 不建第三套令牌, 不改外接令牌与 hxoa 连接令牌的颁发与吊销。
- 不把知识库内容注入桥接转发 (#875)。
- 不收全量聊天, 未合入草稿, 令牌密钥。
- 本 PR 不写实现。

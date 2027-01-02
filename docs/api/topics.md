# 议题接口 (#830)

议题是群下面的一级线程: 群管 "谁", 议题管 "哪件事"。设计 [topic.md](../design/product/topic.md), 类型与校验的唯一真源 `protocol/src/v1/topic.ts`, 服务端 `server/src/topic/`: 人用 (`/chats/{群}/...`) 与外接令牌 (`/ctx/...`) 两套地址挂同一份处理, 只换鉴权的门, 在 `topic/api.ts`。

## 1. 数据形状

```ts
type Topic = {
  id: number;            // 议题根 seq: 群流里议题卡第一次落库的 seq, 全局唯一
  room: string;          // 所属群
  title: string;
  status: "open" | "done" | "dropped";
  card: { goal: string; now?: string; story?: string; conclusion?: string; refs: number[] };
  links: { kind: "issue" | "pr" | "req" | "url"; url: string; title?: string }[];
  closedBy?: number;     // 结论消息的 seq
  by: string; at: number; // 谁开的 (账号 id 或 ctx:<令牌 id>), 什么时候
  last: number;          // 最近动静: 议题里最新一条消息或改卡, 读时现算
  count: number;         // 议题里几条消息 (发进来的 + 收进来的), 读时现算
  collected: number[];   // 开议题时从群流收进来的消息 seq (原消息不动, 群流里折进议题卡)
  people?: { id: string; name: string; agent?: boolean }[]; // 参与者, 读时现算, 见下
  peopleMore?: number;   // 超过 12 个时没列出的参与者个数
  mine?: true;           // 只在外接令牌读时给: 议题里有消息 @ 了这个令牌 (派给你)
  // 结构化字段 (#2423, 协议 protocol/src/v1/topic-fields.ts TopicTrack), 都可选; 老议题没有时两端显示 "未填"
  state?: "doing" | "wait_owner" | "wait_external" | "verify" | "closed"; // 在做 / 等主人 / 等外部 / 待验收 / 已结; 与 status 并存
  owner?: { id: string; name: string; lease: number; parent?: string; at?: number }; // 负责人租约: lease 到期时刻 (0 没设), at 指派或续租时刻, parent 过期后交回给谁
  acceptance?: { id: string; text: string; passes: "yes" | "no" | "unknown"; by?: string; at?: number; evidence?: string }[];
  delivery?: { kind: "pr" | "commit" | "deploy" | "test"; url?: string; ref: string; state: string; at: number }[]; // state 原样字眼, 系统只认 merged (PR 合入) 与 failed (实测没过)
  source?: { room: string; seq: number; quote: string; by: string }[]; // 原话: 群 + 消息号 + 节选 (最多 200 字)
  lastProgressAt?: number; // 最近一次真进展, 只由服务端写 (见下)
  budget?: { turns?: number; tokens?: number; until?: number; used?: { turns: number; tokens: number } }; // 只记录与展示, 不拦
};
type TopicEdit = { id: number; topic: number; by: string; name: string; at: number; field: TopicField; before: TopicValue; after: TopicValue; reverted?: number };
```

- 参与者 `people`: 开议题的人在前, 其余是收进来的消息与发进议题的消息的发送者, 按第一次出现 (首条 seq) 排, 撤回的不算; 人按账号 id (`by`), 机器人与别的来源按来源 id, `name` 取消息上的来源名, `agent` 标机器人 (外接令牌与云 Agent)。最多 12 个 (`TOPIC_PEOPLE_MAX`), 其余计入 `peopleMore`。人用接口与外接令牌都读写时累计的汇总 `topic_sum` (#1418, #1761 起每议题一行): 入库时只认发进议题的消息, 按发送者记条数, 最新时间, 首条 seq, 攒满 8 条才并进汇总写一次 (之前的待并读时沿 ev_topic 现算); 收进来的消息的发送者开议题时记一次 (之后撤回收进来的原消息, 这人仍算参与者); 被 @ 过的外接令牌也记在这一行, `mine` 按它判; 冷读每议题 1 行加待并, 与议题里有多少消息, 多少发送者无关。人用接口与外接令牌都给。
- 列表的 count, last, 参与者与 mine 读写时累计的汇总 (#1418 #1450); Hub 按议题把汇总与最新一条缓存在内存里, 消息进出, 原地改, 撤回 @, 清群时作废那个议题 (#1524), 结果与整读一致, 不落库。
- `mine`: 只在外接令牌的 `/api/v1/ctx/topics` 与 `/api/v1/ctx/topics/{id}` 上给, 议题里 (含收进来的) 有消息的 `mentions` 含 `ctx:<本令牌 id>` 时为 `true`, 否则不给; `all` (@所有人) 不算。
- 消息信封 `Envelope.topic?: number`: 发进议题的消息。群流不显示它们, 只在议题里。
- 给 Agent 的群流读都不含发进议题的消息 (议题卡与结论消息是群消息, 照给): 外接令牌的 `messages` (含 `anchor` 前后), `search`, `thread` 的 `around`, 群流 @ 的触发包前文, 云 Agent 巡群 `next` 的 `pending` 与 `done` 推游标 (议题里人发的消息不给, 也不挡游标)。议题里的消息只经议题接口读。
- 关联 `links` 最多 `TOPIC_LINKS_MAX` = 200 项 (#1558, 原 20), 按 `url` 去重, 超了 400; Web, 安卓, CLI 都不设本地上限, 以协议为准。关联的改卡记录只记增删项 (`before` 是去掉的, `after` 是新增的), 回退按增删反向套 (去掉那行新增的, 补回那行去掉的); #1558 前的整份前后列表记录在没再改过时回退结果相同。
- 改卡记录存法 (#1583): 并进议题行的 `edits` 列, 一次改卡 (含回退, 结议题) 只写议题这一行 (状态真变了才动 `topic_room` 索引); 记录 `id` 在议题内递增, 不再全局唯一, 回退与查询都按 (议题, id); 本段超过 256 KB 整段移进 `topic_log` 一行; 老库逐条的 `topic_edit` 行只读, 新 id 接在其后。
- 群流里的议题卡 (#1622): 改卡与撤回改卡不再删插卡那条消息, 卡留在开议题的位置; 卡的当前内容记在议题行 `card` 列 (与议题, 改卡记录同一条 UPDATE), 读时盖上, 在线的端收同 id 同 seq 的实时帧, 重连补发带上; 结议题照旧换到结单那一刻的 seq。
- 结构化字段 (#2423): 存在议题行的 JSON 正文里, 不加列, 老行读出来没有就是没有。改卡 `TopicPatch` 可带 `state` `owner` `acceptance` `delivery` `source` `budget` (校验 `parseTrackPatch`: 验收最多 50 条, 交付与原话各最多 100 项, 文本 2000 字, 节选 200 字; 数组整份替换并按 id / kind+ref / room+seq 去重; `owner` `budget` 给 `null` 清掉) 和 `heartbeat: true` (负责人续租, 按上次指派的时长往后推; 没负责人 400)。每个真变了的字段照旧记一行 `TopicEdit`, 可回退, 回退也过同一道闸。闸 (服务端 `server/src/topic/track.ts`): 一条验收的 `passes` 变了要过切点 `topic.acceptance.judge` (core 只认评审, CI, 服务端与主人, 外接令牌与群成员只能写 `evidence`, 否则 403); `state` 改成 `closed` 要过 `topic.state.transition` (全部验收 `yes` 且写的人是验收路径, 否则 403 "验收 1/3 通过, 全部通过才能进已结")。写的人 (`TopicWriter`) 沿用 L1 (#2422) `task.done.guard` 的 `TaskWriterKind` (agent / review / ci / server / owner) 加 `member`: 人用接口主人记 owner, 其他人记 member; 外接令牌记 agent。只读令牌改 @ 过它的议题时不能改 `status` 与 `state`。`lastProgressAt` 只在切点 `topic.progress.mark` 判真进展时盖上 (core: `state`, 验收结果, 交付变了才算; 发消息, 改 "现在" 不算), 不进改卡记录。`source` 只给 `room` 与 `seq` 时服务端从那条消息补节选与发送者。`state` 进 `wait_owner` 时经 `notice.emit` 给主人的需要我一条 (键议题 id), 离开时撤掉。"现在" 一栏保留为人话备注, 系统不再解析。
- 证据链 (#2423, 切点 `ui.topic.card.chain`, core 协议 `topicChain`, 安卓 `TopicTrack.kt` `TopicTrack.chain` 同名实现): 议题卡顶部 原话 → 验收 → 负责人 → 交付 → 实测 五环, 缺环标红并写缺什么 ("没挂原话", "验收 1/3 通过", "负责人租约已过期 12 分钟", "无 PR", "未实测"); 文本卡 (`renderTopicCard`) 在 "现在" 下面逐行写有的字段。
- 删群时本群议题与改卡记录一并删掉; 清空聊天记录 (`before`) 删掉清空点之前开的议题 (议题 id < `before`) 与它们的改卡记录。
- 群资料 `ChatMeta.repo?: string`: 群关联的 Git 项目 (http(s) 链接), 群主与管理员经 `PATCH /api/v1/chats/{channel}` 改, `null` 或空串去掉。群里所有议题共用, 触发包头部带上。
- 群资料 `ChatMeta.repoInherit?: RepoRef` 与项目 `Project.repoInherit` (#845, 只读, PATCH 不收): 群 / 域 / 项目映射的 hxoa 工作区的 GitHub 远端 (`{ url, from: "hxoa", ws, level }`, 切点 `repo.inherit`, 映射建删与挪群时服务端重算并推帧)。生效仓库一律用协议 `chatRepo(meta)`: 本群 `repo` 优先, 否则 `repoInherit`。
- 群流里每个议题只占一张议题卡: `kind: "event"`, `data.topic` 是整份 `Topic`, 去重键 `topic:<id>`; 改卡, 改状态都同 id 原地重发 (新 seq, 旧 seq 消失), 不新增消息; 两端群流把卡画在它最新的 seq 处 (#904 主流严格按时间, 不钉根 seq)。结议题时另发一条结论消息: `data.topic` 同样是议题 (带读时现算的条数与参与者, #1086), 去重键 `topic:<id>:end`, 引用议题卡。两者用协议 `topicMsgKind(ev)` 区分 (`card` / `end`)。已结的议题群流只画一张卡 (#1086, 切点 `ui.chat.topic.stream` 的 core, Web `topicStream` 与安卓 `Topics.arrange` 同一条): 卡在本地且状态不是进行中时, 结论消息不单出一行; 卡结单时已换到结单那一刻的 seq, 写结论, 参与者, 条数与 "看过程", 所以结单时刻仍在群流里看得到; 只看状态, 历史已结的同样只剩一张; 卡不在本地时结论消息照常画; 改回进行中后上次的结论消息照常画。结论消息仍是通知与给 Agent 的群流读里的那一条。

### 1.1 子项与关卡 (#2426)

议题是 "做到哪了" 的唯一真源, 两个可选字段 (类型 `protocol/src/v1/topic-tree.ts`; 旧端读不到就仍看卡上 "现在"):

```ts
type TopicChild = { id: string; title: string; state: TodoState; after?: string[]; who?: string; issue?: number }; // 开发类待办与看板行并到这里, 最多 200 项
type TopicGate = { kind: "review"; state: "pending" | "approved" | "changes"; by?: string; at?: number };   // 评审件并到这里
```

- 写子项走切点 `topic.child.write` (`core:` 按 id 合并, `after` 只许指向本议题的子项且不成环, 违者 deny); 改关卡走 `topic.gate.set` (`core:` 只有主人能点头或要改, 只有待评审能走到点头 / 要改)。
- 回合 (回合卡, 进度卡, 任务卡, 工作流运行) 挂议题走 `turn.attach`: 带了用带的, 没带挂本群 "未归类" 议题, 没有就新开。
- 接线 (#2495, `server/src/converge/write.ts`): 看板写入方 (`POST /ctx/board`, 服务端写完成, 推进器, 回合落定跟随, 议题结单 / 点头跟随) 写完后, 写到的看板行按 `topic` 或标题 `议题#N` 落到议题, 每个议题一次过 `topic.child.write` (子项 id 用活 id, `after` 只留同一议题的, 换议题的从原议题摘掉); 评审件挂了议题时登记与每步流转后过 `topic.gate.set` (待出图 / 待评审 → pending, 点头 → approved, 驳回 → changes; 议题还没关卡时先补 pending); 桥接派活 (`bridgeCore`) 带议题时过 `turn.attach`, 插件改挂的议题须在本群。转写被拒或议题不在只记日志, 不挡看板与评审件; 存在议题行里, 不进改卡记录。
- 还没做: 旧看板行 / 评审件 / 原话绑定回填与域迁移 (主人在 #2426 选方式后); 没带议题的派活自动挂 "未归类" (会把接入范围从整群收窄到议题, 待主人定)。

### 1.2 需要我 (#2426)

`GET /api/v1/need-me` (仅主人): 回 `{ items: NeedMeItem[], total }`, `NeedMeItem = { id, kind: "gate" | "task" | "event" | "ask" | "mention", title, at, channel?, topic? }`, 经切点 `need_me.collect` (同 id 留最新, 去掉分诊藏起的, 按 关卡 → 任务 → 提问 → 事件 → @我 排); 事件只收成员发的 need_me (推送源的走铃铛数据道), 群里已读到的不算; @我未读由两端按已读位置补。Web 侧栏 "需要我" 与总览计数, 安卓底栏铃铛与总览入口都以它为成员表 (#2502), 按 id 用本机快照画行, 本机看到等我回答的任务 / 需要我事件 / 分诊变了才重拉。分诊存账号设置 `needMeTriage` (`PATCH /api/v1/settings`, `{ [id]: { act: "done" | "later", at, until? } }`, 最多 300 项), 经 settings 帧推给各端; `done` 藏到这条有新动静, `later` 藏到 `until`。类型 `protocol/src/v1/need-me.ts`。

## 2. 可见性与权限

- 看得到群就看得到本群全部议题 (群成员, 经项目 / 域看得到本群的人, 主人), 不设议题级成员与访客。看不到群: 人 403, 外接令牌 403 (列表) / 404 (单个议题, 不区分不存在)。
- 人: 主人与子号读得到群就能开, 改, 结, 回退; 接入 key 只能读 (要有 `events:read` 且群在它的范围里)。
- 外接令牌 (`hxc_`): 范围覆盖本群能列和读 (读过 `agent.read.guard`, 跨群读进执行记录); 开, 改, 结, 回退过切点 `agent.topic.write` (#862): `core:` 有 `send` 放行; 只读令牌 (如经映射接入的 Hark) 只能改议题里 @ 过它 (`mine`) 的议题的卡与关联, 不能带 `status`, 不能开, 结, 回退。改卡记录的 `by` 是 `ctx:<令牌 id>`。
- 议题范围的外接令牌 (#844, `scope: {kind: "room", channel, topic}`): 只列, 读, 改它的议题, 别的议题当不存在 (404), 不能开新议题与取起点 (403); 议题的参与者 `people` 带上接在这个议题且已接入的令牌 (还没发言也算)。见 [ctx.md](ctx.md) 范围一节。

## 3. 接口

人用 (账号登录, 路径带群):

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/chats/{channel}/topics[?all=1]` | `TopicList { topics, hidden }`: 进行中在前按最近动静从新到旧 (切点 `topic.list.order`); 默认不列已结与放弃, `hidden` 是没列的个数; 可选 `unsorted: [{gid, name, at, line}]` 是本群没挂议题的派活 (未归类视图, 切点 `topic.unsorted.list`, 接了网关账号的整群令牌, 新的在前最多 50), 只列不开议题, 两端议题页 "未归类" 一组 |
| POST | `/api/v1/ctx-grants/{id}/attach` | 未归类挂到议题 (#2594, 切点 `topic.unsorted.attach`): 正文 `TopicUnsortedAttach { topic }`, 回 `TopicUnsortedAttached { gid, topic }`; 只放行派活人或群主, 令牌须仍在未归类 (接了网关, 整群, 没过期, 非影子), 议题须在本群且进行中, 否则 409 带原因; 挂上后令牌范围收进议题 (同 `moveBridge`: 直送过接入说明的留在原上游对话, 其余下一次 @ 按议题新开), 议题里记一句 "X 把 Y 从未归类挂到了本议题"。"新建" 由客户端先 `POST .../topics` 再挂 |
| POST | `/api/v1/chats/{channel}/topics` | 开议题, 正文 `TopicCreate { title, goal?, links?, anchor?, quote?, seqs? }`; 给了 `anchor` / `quote` / `seqs` 任一就从群流收消息 (切点 `topic.anchor.collect`), 回 `TopicSaved { topic }` |
| GET | `/api/v1/chats/{channel}/topics/{id}[?before=<seq>&limit=N]` | 议题 + 议题里 `before` 之前最近 `limit` 条 (默认 30, 最多 200), `{ topic, messages: Envelope[], head }` |
| PATCH | `/api/v1/chats/{channel}/topics/{id}` | 改卡 `TopicPatch { title?, goal?, now?, story?, conclusion?, refs?, links?, status?, state?, owner?, acceptance?, delivery?, source?, budget?, heartbeat? }` (`status` 只能 `open` 重开或 `dropped` 放弃; 结构化字段见第 1 节, 闸不过 403 带原因); 每个真变了的字段记一行 `TopicEdit`, 回 `{ topic, edits }` |
| POST | `/api/v1/chats/{channel}/topics/{id}/close` | 结议题 `TopicClose { conclusion, status?: "done" \| "dropped" }`: 状态与结论进卡并留痕, 结论消息发回群流 (切点 `topic.conclusion.card`), 回 `{ topic, edits, conclusion: <结论消息 seq> }`; 不是进行中 409 |
| GET | `/api/v1/chats/{channel}/topics/{id}/edits` | `TopicEdits { edits }`, 按先后 |
| POST | `/api/v1/chats/{channel}/topics/{id}/edits/{edit}/revert` | 把那一项改回 `before`, 另记一行 (`reverted` 指向它) |
| GET | `/api/v1/chats/{channel}/topics/{id}/bindings` | 原话绑定 (#2169) `BindingList { bindings }`, 按原话 seq 排: 每句原话 (room + seq) 一行 `Binding { topic?, issues, prs, agents, stage, evidence, updatedAt }`, `stage` 按 dispatched → started → pr → merged → deployed → verified 只前进; 开议题收原话, 派活 "做 #N", 进度卡离开排队, PR 打开 / 合入 (正文 Closes #N 或分支名末尾 -iN), hxoa 心跳里 worker 分支末尾 -iN 与派活 issue 不同 (hxoa start 开的子单, 回填 issues), 默认分支上部署工作流成功 (提交标题末尾 (#PR) 连回, 记 deploy 证据), 部署之后的 verify 检查点 (记实测证据; 部署前的不算) 时各一次主键 upsert, 重放不写; 另记 `closedIssues` (合入时 Closes 的与 issues webhook 关 / 重开) `mergedPrs` `droppedPrs` (没合就关), `fake` 是假完成原因 (#2171: issue 全关了但还有开着的 PR 且没实测 `open-pr`, 或没部署 `no-deploy`), 证据补齐自动去掉; 前进到合入 / 部署 / 实测或新标假完成时经切点 `notice.emit` 给说原话的人的收件箱发一条 (点开跳回原话, 同一原话同一步一次, #2259) |
| GET | `/api/v1/chats/{channel}/topic-anchor[?quote=<seq>]` | 开成议题的默认起点与勾选 `TopicAnchor { anchor, seqs }`: 引用了哪条从哪条起, 否则最近一个超过 5 分钟的时间分隔之后的第一条; 默认全选 (议题卡, 结论消息, 已在议题里的不算) |
| GET | `/api/v1/bindings[?stage=<阶段\|fake\|waiting\|rejected\|archived>&before=<游标>&limit=N]` | 全局盘面 (原落实总账, #2259 #2622) `BindingLedger { rows, summary, known, next? }` (归档的行默认不列也不计, `summary.archived` 是归档了几句, `stage=archived` 只列归档的; hxoa 派活上报的行带 `dispatch`, 见 [ledger-report.md](ledger-report.md)): 看的人读得到的所有群的原话绑定, 按 `updatedAt` 从新到旧 (默认 50, 最多 200 行; `next` 是下一页的 `before` 游标 `<updatedAt>:<seq>`); 每行在 `Binding` 上加 `roomTitle`, `topicTitle`, 原话 `said { text, by?, name, ts }` (只给这一页按 seq 批量读, 撤回的没有), `issueItems` / `prItems` (`{ n, url?, state? }`), `fake`; `summary { total, going, fake, done, waiting, rejected, byStage }` 算全部读得到的行 (`waiting` 待主人验收 = 合入以后或交了截图, 没通过也没打回; `rejected` 被打回), `stage` 只筛行 (`waiting` / `rejected` 按这两类筛); 行上可有 `said` (登记的原话), `entry` (去实操的入口), `review { verdict, note?, by, at }`, 证据 kind 多 `shot` (截图地址); 主人手工登记的行在虚拟群 `ledger:<主人 uid>` (`roomTitle` 为 "主人登记"), 只有登记的主人看得到; 假完成 = 跟的 issue 全关了却没到 deployed 或还有 PR 开着 (切点 `topic.ledger.judge`, core 协议 `bindingLedger`), 开没开问切点 `vcs.items.open` (GitHub 插件看关注仓库的开着的 issue / PR; 没接时 `known: false`, 不判假完成, 不给 state); 读不到的群整群不出现, 计数也不算 |
| POST | `/api/v1/bindings` | 主人手工登记一件事 (#2622, 只许部署主人, 否则 403): 正文 `LedgerRegister { text, agents?, issues?, prs?, entry?, shots? }` (原话 1 到 500 字; 派给谁, issue / PR 号各最多 20 个; `entry` 是站内 `#/` 路由或 https 地址; `shots` 最多 12 个 https 图片地址), 放在 `ledger:<主人 uid>`, seq 取登记时刻 (撞了往后挪); 有 PR 号直接到 PR 格, 否则派活格; 回这一行 `LedgerRow`。hxoa / Hark 派活不经群消息, leader 派完调一次这个接口 |
| POST | `/api/v1/bindings/review` | 主人验收 (只许部署主人): 正文 `LedgerReview { room, seq, verdict: "pass" \| "reject", note? }`; 通过 = 推进到验收格 (不要求先部署) 并记证据 `verify` "主人验收通过"; 打回不退阶段, `note` 必填 (1 到 200 字) 存进 `review`, 经切点 `topic.ledger.review` (core: 群里派的活以主人身份在原话下回一条 "@执行者 打回: <一句话>", 登记的活只留在行上, 执行者读 `GET /api/v1/ctx/ledger`); 之后执行者有真进展 (开工, PR, 部署, 实测, 补证据) 打回标记清掉, 回到待验收, 通过的不清; 同一结论同一句话再点不改行也不再发; 回这一行, 没有或看不到这句 404 |
| POST | `/api/v1/bindings/evidence` | 主人补证据 (只许部署主人): 正文 `LedgerEvidence { room, seq, entry?, shots? }` (至少一项), 入口覆盖, 截图去重追加; 回这一行 |
| POST | `/api/v1/bindings/archive` | 主人归档 / 取消归档 (#2622, 只许部署主人): 正文 `LedgerArchive { room, seq, archived: boolean }`; 归档记 `archived { at, auto: false }`, 再点不改行; 取消归档去掉 `archived`, 之后重放事件不会再自动归; PR 真合入 (合入事件, hxoa 报 merged 或有部署证据) 且主人通过时 reducer 自动记 `archived { auto: true }` (只在这一步刚满足时); 回这一行, 没有或看不到这句 404 |
| GET | `/api/v1/topic-refs?ids=<号,号>` | 聊天正文里 `议题#号` 的胶囊 (#1782, `TopicRefs { refs: TopicRef[] }`, 每项 `{ id, room, title, status }`): 号去重最多 50 个, 切点 `topic.ref.resolve` 的 core 只留读得到的群里的; 不存在与看不到的群一样不返回, 不露有没有。端上本地有议题列表就不查, 只在画出来时攒一批查一次, 不轮询 |

外接令牌 (`hxc_`, 议题 id 全局唯一, 不带群; `format=text` 默认, `format=json` 给结构化):

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/ctx/topics?room=<群>[&all=1]` | 同上; text 每行 `#id [状态] 标题  N 条  最近 <ISO 时间>`, 末行 `已结 N 个, 加 all=1 列出` |
| POST | `/api/v1/ctx/topics` | 正文同上, 多一个必填 `room` |
| GET | `/api/v1/ctx/topics/{id}[?before=&limit=]` | text: 议题卡 (`renderTopicCard`) 在前, 消息同 `ctx read`; json: `CtxPage` 加 `topic` |
| PATCH | `/api/v1/ctx/topics/{id}` | 改卡, 正文同上; 外接令牌记 agent, 不能改验收结果也不能进 `closed` (#2423) |
| POST | `/api/v1/ctx/topics/{id}/close` | 结议题 |
| GET | `/api/v1/ctx/topics/{id}/edits` | 改卡记录 |
| POST | `/api/v1/ctx/topics/{id}/edits/{edit}/revert` | 回退 |
| GET | `/api/v1/ctx/topic-anchor?room=<群>[&quote=<seq>]` | 默认起点与勾选 (要 `send`) |

发消息带议题:

- 人: 长连接 `send` 帧加 `topic: <id>`; 议题不在这个群 400。
- 外接令牌: `POST /api/v1/ctx/send` 加 `topic`; 不给时默认进它回应的那条触发所在的议题 (`cause`, 没给取本令牌在本群最近一次送达的触发)。桥接 Agent 的回合卡与归档回复跟着它引用的那条 @ 进同一个议题。

## 4. 触发包

`CtxTriggerPacket` 多两项 (切点 `agent.context.compose`):

- 触发消息在议题里: `topic` 是议题卡 (含关联), `context` 换成议题里最近 30 条 (含收进来的), 不再给群流前 30 条。
- 触发在群流: `context` 仍是群流前 30 条, 议题里的消息不算群流。
- 群有生效仓库 (`chatRepo`: 本群 `repo` > 映射继承的 `repoInherit`) 时两种都带 `repo`。
- text 格式: 首行 `cursor=<seq> topic=<id>`, 接着 `repo=<链接>` 与 `## 议题 #id [状态] 标题` 卡, 前文段名为 `## 议题前文`。
- 桥接 Agent (不走 listen, #862, #875): 议题里 @ 它时, 转发正文 (提示词 `agent-mention-forward` 的 `topic`) 只多一行事实 `(这句话在议题 #N「标题」里)` (协议 `topicForwardLine`), 不带议题卡, 仓库与用法; 群流里 @ 不带。议题怎么用 (`hxaioa ctx topic <id>` 读卡, `--set-now / --link / --set-story` 更新, #2423 起 `--state --owner --accept --deliver --source --heartbeat` 写结构化字段, 回帖 `--topic`) 只在初始化提示 `agent-init` 里说一次 (已初始化的会话经 `AGENT_INIT_VERSION` 2 补增量 `agent-init-delta`), 核心 skill `references/ctx.md` 也写。桥接转发只传信息, 见根 `AGENTS.md` 4.9。
- 结议题时议题里的 Agent (#881, 切点 `agent.topic.release`): 结 / 放弃议题的确认框列出接在这个议题的 Agent (只列我接入的, 群主看全部), 每个选 "回到群里" (默认) 或 "一起删除"; 结完逐个调 `POST /api/v1/ctx-grants/{id}/release {"action": "room" | "revoke"}` (协议 `PATH_CTX_GRANT_RELEASE`)。回到群里: 同一令牌 (同一 `ctx:<id>`, 网关账号, 坑位), `scope` 去掉 `topic` 成群级 (能读群流与本群议题, 权限位不变), 记 `released {by, at, topic}`, 清掉 `target.projectId` 与每群对话; 不在后台发任何东西, 下一次群里 @ 它时在同一网关账号下新开对话, 转发多一行 `(你现在接在群「X」(群 id N) 里, 之前所在的议题 #T 已结束; 群里 @ 你时接活)` (提示词 `agent-mention-forward` 的 `scene`, 只在新开对话那次)。一起删除走吊销 (原因 `topic`)。两种都在议题里发一条系统消息。议题还在进行中 409, 不是议题范围 409, 不是接入人也不是群主 403。群资料里 Agent 管理弹层 (接入人) 对接在议题里的也给这两个操作。连带删除: 删群或清空删掉议题后, 范围指着已不在的议题的令牌一并吊销 (`dropTopicGrants`)。

## 5. 增量推送

不另设帧: 议题卡与结论消息是普通群消息, 走 `ev` 帧, 只推给在线且看得到本群的人 (与群消息同一套 `audience`); 端上按 `data.topic` 原地替换议题卡即是议题 upsert。发进议题的消息同样是 `ev` 帧, 带 `topic`。

## 6. 切点

登记在 `protocol/src/v1/aop.ts` 的 `AOP_POINTS` (入参与结果契约), 服务端链按插件 id 排 (`server/src/ctx/grant-points.ts` 的 `run`), 插件在 `aspects` 里按同名切点挂切面:

| 切点 | 入参 → 结果 | `core:` |
| --- | --- | --- |
| `agent.context.compose` | (令牌, 群, 触发 seq, 议题?, repo?, 条数) → (前文消息, 议题?, repo?) | 议题内最近 N 条或群流前 N 条 |
| `topic.anchor.collect` | (群, 谁, 候选消息, anchor?, quote?, seqs?) → (起点, 收的 seq) | 协议 `topicAnchor` |
| `topic.conclusion.card` | (议题, 结论, 谁) → (标题, 正文, refs) | 协议 `topicConclusion` |
| `topic.list.order` | (群, 看的人, all, 议题们) → 议题们 | 协议 `topicOrder` |
| `agent.topic.write` | (令牌, 群, 操作, 议题?, 改动?, mine) → allow | 协议 `ctxTopicWriteCore` (#862) |
| `topic.state.transition` | (议题, 原 state, 新 state, 谁, writer, 验收) → (allow, why?) | 协议 `stateTransitionCore`: 进 `closed` 要验收全过且是验收路径 (#2423) |
| `topic.acceptance.judge` | (议题, 一条验收, 原来的, 谁, writer) → (allow, why?) | 协议 `acceptanceJudgeCore`: passes 只认评审 / CI / 服务端 / 主人 |
| `topic.progress.mark` | (改前, 改后, 谁) → progress | 协议 `progressMarkCore`: state, 验收结果, 交付变了才算 |
| `topic.owner.lease` | (议题, now) → (expired, over, to?, apply) | 协议 `leaseCheck`, 影子模式 apply 恒 false, 只进对账送达簿 `shadow` |
| `topic.wait.of` | 议题 → 等主人类别 (review \| external \| null) | 协议 `topicWaitCore`: 读 `state`, 对账, 自动换人共用 |
| `ui.topic.card.chain` | (议题, now) → 证据链各环 | 协议 `topicChain`, Web `TopicChain.tsx` 与安卓 `TopicChainViews.kt` 照它画 |
| `agent.topic.release` | (令牌, 谁, 议题, revoke \| room, issuer, owner) → (allow, reason?) | 协议 `topicReleaseCore`: 只有接入人与群主 (#881) |

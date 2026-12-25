# 用户工作流 (#819)

用户自己编排的工作流: 一张蓝图上放 触发 / Agent 做一步 / 判断 / 发到群 / 等我确认, 每个 Agent 节点选本群经网关接入的云 Agent 并写提示词; 运行时以 "工作流 <名字>" 的身份在群里依次 @ 对应 Agent, 上一步的回复传给下一步。总览 #768, 评审节点 #769 是另一条入口 (PR 事件), 不走这里。

## 数据形状 (协议 `protocol/src/v1/workflow.ts`)

- 图 `FlowGraph` 与 HX-UI `@hx/ui/blueprint` 的图 JSON 同构: 节点 `{ id, type, x, y, title?, values? }`, 连线 `{ id, from: { node, pin }, to: { node, pin } }`; 编辑器直接读写, 服务端用 `parseFlowGraph` 在边界解析 (恰好一个触发, 连线从出口连到进线)
- 节点种类表 `FLOW_KINDS` (进线, 出口, 默认参数), 编辑器节点库与服务端推进都按它; 参数放 `values`, `flowSpec` 读成有类型的说明
  - `wf.trigger`: `mode` manual / keyword, `keyword`
  - `wf.agent`: `agent` (外接令牌 id), `prompt` (可含 `{{输入}}` 上一步输出, `{{触发}}` 触发那句话), `session` resume (接着它在本群的对话) / fresh (新开对话)
  - `wf.judge`: `pass` / `changes` 关键词 (都出现取最后出现的), `maxLoops` 需改回线上限; 出口 pass / changes / other
  - `wf.post`: `text`; `wf.confirm`: `text`
- 工作流 `Flow`: 名字, 群, 创建者 (只有他改), 开关, 图
- 运行 `FlowRun` 是状态机: running (一个 Agent 步骤在等回合) → waiting (停在等我确认) → done / failed / stopped; 每步 `FlowStep` 记 节点, 状态, 谁做 (令牌 id), 群里那条的 seq, 出口, 输出, 起止时间

## 推进

- 手动 (`POST /api/v1/flows/{id}/run`, 创建者, 开着, 起跑前检查 Agent 都在本群且是桥接) 或关键词 (落库后人说的话含关键词, 同一工作流同时只跑一次) 进 `workflow.run.start`
- 从触发往下走: 发到群与判断当场做完继续; Agent 步骤过 `workflow.step.dispatch` (core 以工作流身份在群里发 `@<Agent> <提示词>`, 消息带 `data.flow` 标记), 先把运行写成 "等 seq", 再交给桥接转发 (`CtxService.onSaved(ev, true)`, 落库时不转带标记的消息), 之后照常出回合卡
- 回合落定 (定稿, 出错, 转发失败) 时 `CtxService` 调 `flowSettled`: 按 seq 索引认领 (条件更新, 重复落定认领不到), 过 `workflow.step.done` 取最后一段回复当输出, 往下走
- 判断回线超上限, 没有可走的出口, 步数超 `FLOW_STEPS_MAX`, Agent 出错时运行落定为 failed, 并以工作流身份在群里说明为什么停
- 等我确认: 经切点 `workflow.confirm.card` 在群里发一张卡 (`data.flow.confirm`: 等确认 / 已继续 / 已停止, 能点的人, 提示), 运行停在 waiting; 创建者在卡上 (或运行记录里) 点 继续 (`POST /api/v1/flow-runs/{id}/continue`) 或 停止 (`.../stop`), 谁能点过 `workflow.confirm.answer`; 点了之后卡按去重键 `flow-confirm:<运行>:<节点>` 同 id 重发换成 已继续 / 已停止。安卓先显示卡的文字 (没有按钮), 按钮跟进

## 接口 (只有创建者改, 看得到那个群的人能看)

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/flows?channel=<群>` | 本群的工作流; 不带 channel 是我建的全部 |
| POST | `/api/v1/flows` | `{ name, channel }` 新建, 画布上只有手动触发 |
| GET / PUT / DELETE | `/api/v1/flows/{id}` | 读 (带最近 20 次运行与节点库种类 `kinds`, 经 `workflow.node.kinds`) / 存 `{ name?, enabled?, graph? }` / 删 (运行记录一起删) |
| POST | `/api/v1/flows/{id}/run` | 手动运行, `{ text? }` 当 `{{触发}}` |
| POST | `/api/v1/flow-runs/{id}/stop` \| `continue` | 停止开着的运行 / 继续停在确认的运行 |

## 存储与 CF 额度

两张表在工作流自己的 D1 (`WORKFLOW_DB`, #1440): `aioa_flow` (一行一个工作流, 按群与创建者建索引) 与 `aioa_flow_run` (一行一次运行, 按工作流与 `wait` 建索引), 建表推迟到第一次用, 同时把 Hub 里的旧表一次搬过来; 同一工作流同时只跑一次由插入语句自己判。写入只在: 存工作流 1 行, 运行开始 1 行, 每个 Agent 步骤派出与落定各 1 行, 停在确认 1 行, 落定 1 行; 发到群与判断不单独写。不轮询: 推进只由手动运行, 群消息 (关键词) 与桥接回合落定唤醒; 关键词表按群缓存在内存, 每条群消息不读库。

## 界面 (Web)

- 群资料 → 工作流 (`#/chat/<群>/info/workflows`): 本群列表, 新建 (取名, 群是本群)
- 设置 → 工作流 (`#/me/workflows`): 我建的全部, 新建时选群; 编排器 `#/me/workflows/<id>`: 左节点库 (按住拖到画布, 放在松手处; 点一下接在选中节点后面并连上它的空出口, 没选放在视口中央, 加完选中并滚进视口), 中间蓝图画布 (节点头按种类分色, 节点体上直接看 Agent 节点谁做, 触发怎么触发; 打开时缩放不低于 85%) (连线, Ctrl+Z), 右节点详情 (Agent 下拉只列本群桥接云 Agent, 提示词框可插 `{{输入}}` / `{{触发}}`, 对话 接着上次 / 新开); 顶栏 开关, 运行记录 (抽屉, `?runs=1`, 点一步跳到群里那条), 删除, 保存 (未保存标点), 运行
- 安卓在第二个 PR 做 (列表, 开关, 手动运行, 运行记录)

## 切点

- 服务端: `workflow.run.start` (开始一次运行), `workflow.step.dispatch` (一步怎么派: core 在群里 @), `workflow.step.done` (一步落定取输出), `workflow.trigger.match` (关键词触发怎么匹配), `workflow.judge.exit` (判断选哪个出口), `workflow.confirm.card` (确认卡发与换状态), `workflow.confirm.answer` (谁能点 继续 / 停止), `workflow.post.send` (发到群), `workflow.node.kinds` (节点库有哪些种类); 登记在 `server/src/ctx/grant-points.ts` 的 `GrantPoints`, 后六个的契约在协议 `AOP_POINTS`, `core:` 在 `server/src/workflow/flow-points.ts`, 表见 `docs/design/aop.md` 第 4 节。`agent.mention.forward` 入参多了 `fresh` (新开对话)
- 界面部位 (`data-point`): `ui.workflow.list` `ui.workflow.palette` `ui.workflow.canvas` `ui.workflow.details` `ui.workflow.runs` `ui.chat.card.flow-confirm`

## 后续

- 定时触发, 并行分支, 本地 Agent 当执行者 (#819 不做)
- 节点库加新种类: `workflow.node.kinds` 现在能删减改名, 加种类要先有节点执行切点
- 编排器在设置里打开时全宽 (现在设置导航占着左边)
- 安卓: 群资料与设置的列表, 开关, 手动运行, 运行记录, 群里确认卡的 继续 / 停止 按钮
- 评审节点 (#769) 的运行记录原来在 #813 的工作流页, 那页去掉后暂时没有界面

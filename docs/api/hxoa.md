# hxoa 管理接口

内置插件 `hengxin666.hxoa` (#97, #104), 代码在本仓库, 上架清单在主人的私有源 `HengXin666/aioa-private-plugins` (#124), 随部署清单是它的同版本副本 `server/src/hxoa/manifest.json` (#1357, `plugin.ts` import 它; 两份要一起改; 活动页的 `budget.viewPoll` 5 秒只随代码合进, 不进上架清单, 因为市场要求不小于 60 秒)。#200 起按账号独享: 每个账号 (主人与子号) 自己启用, 自己的接入只有自己看得到; 调用者账号没启用时整组 404; 只有账号本人能调 (Agent 的 key 返回 403)。表 `p_hengxin666_hxoa_conn` 带账号列 `u`, #200 前的接入归主人。hxoa 的表都用插件前缀 `p_hengxin666_hxoa_` (与 `ctx.table` 同一规则, #1442 前叫 `hxoa_*`, 唤醒时 `ALTER TABLE RENAME` 一次迁过来), 行读写在 `GET /api/v1/cf/sql` 的 `plugins` 里按表前缀归到这个插件。

每条接入存 hxoa 的**管理令牌** (`hxadm_` 开头, 在 hxoa 面板 "远程管理" 里建, hxoa 2.4.1+), 在服务端用 `TOKEN_SECRET` (没有时用 `AUTH_TOKEN`) 派生的密钥 AES-GCM 加密落库 (表 `p_hengxin666_hxoa_conn`, `kind = admin`), 任何接口都不返回它。服务端带它转发到 hxoa 的 `<base>/v1/admin/*` (见 hxoa 的 `docs/PROTOCOL.md`)。

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/hxoa` | `{conns: HxoaConn[]}`; 每条并行打一次 `/v1/admin/hello` (5 秒超时), 连上的带 `hello` (`server`, `admin`, `publicUrl`), 连不上的带 `error`; `kind` 为 `agent` 的是 #97 旧版存的工作区令牌, 只能删除重接 |
| `POST /api/v1/hxoa` | `{name, base, token}` 新接入, token 必须是管理令牌; 先 hello 验证; 最多 20 条 |
| `PATCH /api/v1/hxoa/{id}` | `{name}` 改名 |
| `DELETE /api/v1/hxoa/{id}` | 删接入 (管理令牌要在 hxoa 面板删) |
| `GET /api/v1/hxoa/{id}/state` | `HxoaState`: `server`, `publicUrl`, `tunnel?`, `workspaces` (含 `home` 关联的 home 库 id, `homeLib` 是否登记过的 home 库 (hxoa 2.10.0+); 连接令牌的身份名, 在线, 最近访问, 操作数, worker 状态, `home` 配对的 home 库令牌, `auto` 是否配对时自动建的; **不含**令牌密钥) |
| `GET /api/v1/hxoa/{id}/activity` | `HxoaActivity` (#438): 连到这台 hxoa 的每个 Agent (令牌 + 子 Agent 名) 的状态, 正在跑的命令, 计划进度, 最近检查点, 改过的文件, 最近操作与 30 分钟走势, 形状同 hxoa 的 `/v1/admin/activity` (HengXin666/hxoa#14), 经 `parseHxoaActivity` 校验; hxoa 低于 2.14.0 (`HXOA_ACTIVITY_SINCE`) 回 404, `code` 为 `hxoa_old` |
| `GET /api/v1/hxoa/{id}/browse?path=` | 目录选择: `{path, parent, dirs, git}`, path 为空时是 hxoa 用户的家目录 |
| `POST /api/v1/hxoa/{id}/mkdir` | `{parent, name}` 在 parent 下新建一个文件夹 → `{path}` |
| `POST /api/v1/hxoa/{id}/workspaces` | `{name?, path, workers?, exec?}` 添加工作区 (exec 默认 true) → `{id}` |
| `PATCH /api/v1/hxoa/{id}/workspaces/{ws}` | `{name?, workers?, exec?, home?, homeLib?}`; `home` 是另一个工作区的 id, `""` 取消关联 (hxoa 2.9.0+); `homeLib` 登记 / 改回 home 库 (2.10.0+, 转发成 hxoa 的 `home_lib`) |
| `POST /api/v1/hxoa/{id}/workspaces/{ws}/home` | `{name}` 给工作区新建 home 库并关联 → `{id, path}`: 在它的同级目录建文件夹 `name` (已有同名文件夹就直接用), 登记成 home 库 (`home_lib`, 不开 workers, 允许执行), 再关联; 关联失败时删掉刚加的工作区 (目录不删) (hxoa 2.9.0+) |
| `DELETE /api/v1/hxoa/{id}/workspaces/{ws}` | 删除工作区 (它的连接令牌一并失效) |
| `POST /api/v1/hxoa/{id}/workspaces/{ws}/tokens` | `{label}` 新建连接令牌 → `{token, prompt}`, prompt 就是要发给 AI 的连接提示 |
| `GET /api/v1/hxoa/{id}/tokens/{tok}/prompt` | `{prompt}` 连接提示 (含令牌) |
| `POST /api/v1/hxoa/{id}/tokens/{tok}/merge` | 合并该连接的 worker 分支 → `{output}` |
| `DELETE /api/v1/hxoa/{id}/tokens/{tok}` | 删除连接令牌 |

`base` 必须是 https (本机调试可用 `http://localhost` / `http://127.0.0.1`), 不带账号和参数。`{ws}` / `{tok}` 只收十六进制 id。hxoa 的 400 / 401 / 403 / 404 / 409 / 429 原样透传 (错误信息带 `hxoa <状态>:` 前缀), 其余为 502, `code` 为 `hxoa`; 旧版接入的操作返回 409。

关联 home 库 (hxoa 2.9.0+): 工作区关联一个 home 库后, 它的每个连接令牌在 home 库里自动配一个同名令牌 (`auto`), 连接提示 (`prompt`) 同时带上两条登录; 规则同 hxoa: 不能关联自己, 被别人当 home 库的不能再关联, 已关联 home 库的不能当别人的 home 库 (`hxoaHomeChoices`)。只有一个工作区时也能用上面的接口一键新建 (默认名 `<工作区名>-home`, `hxoaHomeDefault`)。hxoa 插件页只在 `hello.server` 不低于 `HXOA_HOME_SINCE` 时给这个选项, 自动建的令牌不单独列出, 在配对的连接上标注。

停用时带 `?purge=1` 清空全部接入。

home 库单独登记 (hxoa 2.10.0+, `HXOA_HOMELIB_SINCE`): 只有 `homeLib` 的工作区能被关联, home 库自己不能再关联, 还被关联着的不能改回; 2.10.0 之前被关联的工作区由 hxoa 启动时自动登记。两端与 hxoa 面板一样把项目工作区与 home 库分开列 (`hxoaSplit`), 收起的工作区行上直接标 "home: <名字>" 或 "home 库 · n 个项目"。添加工作区时 `POST .../workspaces` 可带 `homeLib: true`。

管理界面 (#216, #628): `server/src/hxoa/view.ts` 拼 plugin-view (`HXOA_VIEW`), 清单挂到 `app.page` (`HXOA_PAGE_MOUNT`), 两端用 AIOA Kit 画, 对齐 hxoa 本机面板: 工作区行的值是我的令牌 "n 在线 / 共 m"; Agent 临时工作区 (#1063, `hxoaSplitTokens`: AIOA 颁发给 Agent 的令牌, 即 `p_hengxin666_hxoa_links` 与待补删的 `p_hengxin666_hxoa_unrevoked`, 加上只为它们配对自动建的 home 库令牌) 不计入, 行上只标 "Agent 临时 n", 点开后收在默认收起的一组里 (`tree` 节点 `open: false`, 不用嵌套 section: home 库段里再嵌会超 plugin-view 4 层上限, 整页 500); hxoad 自己标了 `temp` (hxoa#87) 的令牌同样算临时, 标了 `temp` 的工作区收进工作区列表下方同样收起的 "Agent 临时工作区 · n 个"; 令牌行的 连接提示 / 合并 (worker 分支领先或有未提交, 且不是只读连接时才有) / 删除常显在行尾 (`pin`), 合并与删除先确认; 次行是 worker 分支 · 领先 · 落后 · 未提交, 标签有这个令牌的 Agent 现在的状态词 (取活动, 取不到不标), hxoad 回报了 `ro` / `paths` (hxoa#29) 时标 "只读" 与 "限 n 个路径", 目录列在小事实 "只开放" 里 (pin 行不展开)。动作 `prompt` / `addToken` 先从服务端 (Cloudflare 上, 本来就在公网) 像 hxoa 客户端那样不带令牌请求 `<公网地址>/v1/hello` (公网地址取 hxoad 回包的 `reach.url`, 老版本用接入地址; 健康的 hxoad 回 401 + `code`): 通了才回 `ViewReply.copy` 并提示用时; 不通回一屏红色提示与原因, 只有 "返回" (左) 与 "仍然复制" (`promptAnyway`, 右); 用时是真实耗时, 等满 8 秒没回写 "超时 (8 秒)", 没测出用时不写。hxoad 自己最近一次公网自测不通 (`state.reach.last.ok = false`) 时接入段顶上给黄色提示, 隧道进程在跑时标题写 "隧道在跑, 但公网自检失败", 不和下面的 "隧道 running" 打架。

活动页与提醒 (#438, #628): `server/src/hxoa/activity-view.ts` 拼活动界面 (`HXOA_ACTIVITY_VIEW`), 清单挂第二个 `app.page` (`HXOA_ACTIVITY_MOUNT`), 页面可见时每 5 秒重取, 一眼版 (#1739, 回答 #438 的 "谁在干什么, 干到哪一步, 并行有哪些"): 顶上 KPI 是并行在做几个 (带每分钟操作数), 下面按 需要你看 / 在做 / 等你 / 已结束 四组 (空组不画), 一个 Agent 一行 (`list`): 名字 · 会话名, 次行是此刻在干什么 (需要你看写原因, 在做写正在跑或刚做的动作, 等你写停在哪, 已结束写最后一句), 小事实是 issue (结构化计划声明的优先, 否则最近提到的 issue / PR, 有标题写标题)、第 n/m 步 · 步骤名 (同进度卡口径, `laneDigest`)、停了 / 已跑 / 动过多久, 右侧做完几步; 点开是计划各项 (做完带说明)、原始操作流与改过的文件。分组规则 (`placeOf`): hxoad 的 `fate` 优先, 归档 / 主人移除 / 做完超过 30 分钟的只计数不列 (老 hxoad 没有 fate 按同样阈值推); 没动过手 (没有计划, 检查点, 写入, 命令) 的连接只计数; 事件类原因 (命令失败, 提交检查未过, 跳过检查, 被 pstack 拒绝) 只在之后没再动过时进需要你看, 它自己接着干了就回原组并带 "...过" 标, 命令跑太久一直在, 计划停住了归等你; 10 分钟内动过是在做, 否则等你。多台 hxoa 时每台一段。页面放不下时先裁每行展开里的操作流与文件, 再按组只列最近动过的几行并写明还有几个。 "上次查看" 是从 hxoad 活动算出的派生态, 不存 Hub (#1442): 存在这条接入那台 hxoad 的插件派生态存储 (`/v1/admin/pstore/aioa-hxoa-seen`, HengXin666/hxoa#120), key `<账号>/<lane>`, 值 `{at, ack, started, ckpts, fails, writes}` (at / ack 是 hxoa 的时钟), 保留 90 天, DO 内存缓存, 和活动并行取; hxoad 没有 pstore 时只记内存 (10 分钟后再试), #1442 前的 Hub 表 `hxoa_seen` 只读兜底, 连上有 pstore 的 hxoad 时补过去后删掉。只在一台 hxoa 第一次打开 (记基线, 不算新, 失败仍开着) 和 "标为已看" (`seen` / `seenAll`) 时写, 轮询不写; 同一个 Agent 重新开始 (`started` 变了) 从零算。提醒器 (`server/src/hxoa/watch.ts`) 用插件闹钟约 30 秒拉一轮开着提醒的接入, 经 `ctx.notify` 推给账号本人: 新计划, 阶段含 verify / 验证 或 ship / pr 的检查点, 一条命令跑过 10 分钟 (每条一次), 连续两轮连不上 (`hxoa <名字> 连不上了`, 恢复时 `已恢复` 带断了多久)。去重靠 hxoa 时钟上的窗口与内存里发过的键; 断线开始时刻与是否提醒过记在 `p_hengxin666_hxoa_conn` 的 `down_at` / `down_sent`, 只在断开, 提醒, 恢复时写。每条接入可在活动页 "关闭提醒" (`watch` 列), 点通知直达活动页 (跳转目标 `plugin` 的第一段是挂载 id)。

## 工作区映射 (#612 P4, 设计 `docs/design/workspace-mapping.md`)

项目, 域或群对应哪些 hxoa 工作区 (#700 起一层可绑多个, 最多 `MAPPING_BINDS_MAX` 8 个, 可来自不同接入, 每个可带一句用途 `note`); 群 > 域 > 项目, 近的整层覆盖远的 (`resolveMapping`, 不跨层合并)。记录存在建映射账号名下 (表 `p_hengxin666_hxoa_mapping`, 一个范围一条, `binds` 是全部绑定, `conn` / `ws` 是第一个, 给旧客户端读; #700 前的行启动时补成单元素 `binds`), 读状态用他的管理令牌, 别人只拿到只读状态, 不含接入地址与任何令牌。`{scope}` 是 `mappingScopeKey`: 项目 `j:...`, 域 `d:<域 id>`, 群 `r:<群 id>`; 工作区 (`w:`) 层不挂映射。只有账号本人 (主人或子号) 能调, Agent 的 key 返回 403。

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/mappings/{scope}` | `MappingRead`: `mapping` 是这一层自己的, `effective` 是按继承生效的 (`{mapping, level}`); 看不到这个范围 403 (看法同颁发外接令牌) |
| `PUT /api/v1/mappings/{scope}` | `{binds: [{conn, ws, note?}]}` 建或替换整张列表 → `{mapping}` (旧客户端的 `{conn, ws}` 照收, 当一个绑定); 1 到 8 个, 同一个工作区不能绑两次, `note` 最多 `WS_BIND_NOTE_MAX` 60 字 (否则 400); 服务端给每个绑定记下工作区名, 路径与接入名 (`name` `path` `host`, 注入 Agent 上下文用); 项目与域要项目管理员, 群要群管理员 (主人是群主); 每个 `conn` 必须是调用者自己的管理令牌接入 (否则 400), `ws` 必须在那台 hxoa 上 (否则 404) 且开了 workers (否则 400); 要调用者自己启用 hxoa |
| `DELETE /api/v1/mappings/{scope}` | 删这一层的映射 → `{ok}`, 权限同 PUT, 不要求自己启用 hxoa |
| `GET /api/v1/chats/{channel}/workspace` | `ChatWorkspace`: 没有映射 `{mapping: null}`; 有则 `{mapping, level, status}`, 建映射的人已看不到这个范围 (退出项目或被移出群) 时多 `ownerGone: true` (映射照用, 群主或管理员可删或改成自己的)。`status.wsName` 是第一个工作区在 hxoa 上的名字, `status.binds` 是每个绑定 (`conn` `ws` `name` `host` `note` `online`), `online` 是至少一个在线。`status` 按绑定并行读 hxoa 的 `state` 与 `activity`, 只留映射工作区的连接令牌, 每个一行 (带所在的 `conn` `ws`) (`MappedAgent`: 身份名, 状态 在做 / 等待 / 空闲 / 已结束 (同 hxoa 本机面板), 计划第几步 / 共几步, 最近检查点, 分支, 最后活动, `online` 为 hxoa 算的 3 分钟内有请求, 经映射接入的带 `grant` 与主人点的 `product`, Hark 这类适配器 `manual` 为真的产品界面标 "在 Hark 对话里发需求, 它在那里回复"); `state` 读不到或工作区没了 `online: false`; activity 读不到只少计划与检查点。同一映射 5 秒内只读一次 hxoa; 看不到这个群 403 |
| `DELETE /api/v1/chats/{channel}/workspace/agents/{tok}` | 吊销一个 Agent → `WorkspaceRevoke {ok, pending}`; 映射主人或该授权 (`hxoa_link`) 的颁发人可调。先删 hxoa 连接令牌 (之后它调 hxoa 得 401), 再删关联的外接令牌并断开它的长连; hxoa 连不上时外接令牌照删, 连接令牌记进 `p_hengxin666_hxoa_unrevoked`, 回 `pending: true`, 下次读到在线时补删, 补删前不再列出 |

| `GET /api/v1/chats/{channel}/workspace/agents/{tok}/session` | 经映射接入的云 Agent 的会话 (#612 P12) → `AgentSessionRead {via, state, gen, initVersion, version, ended, current, history}`: `state` 已初始化 / 待初始化 / 待补说明, `gen` 第几轮 (没派过活为 0), `history` 全部轮次新的在前 (旧的一律保留, 网关会话带 `accountId` `projectId` 可切回去看); 看不到这个群 403, 不是经映射接入的 404 |
| `POST /api/v1/chats/{channel}/workspace/agents/{tok}/reset` | 重置会话 (切点 `agent.session.reset`) → `AgentSessionReset {session, manual?}`: 新开一轮 (`gen + 1`, `resetAt`), 网关接入的在同一账号下新开对话, 只发初始化提示 (提示词 `agent-init`); Hark 这类手动产品不发, 回 `manual {line: "新开一个对话, 发这段初始化提示", text}`。旧对话与旧记录不删不归档。映射主人或该授权的颁发人可调 (否则 403), 没派过活或已吊销 409 |

`p_hengxin666_hxoa_links` (`AgentLink`: 外接令牌 id → 接入 + 工作区 + 连接令牌 id, 连同用外接令牌明文封好的密钥; #700 起每个绑定一行, 旧表 `hxoa_link` `hxoa_login` 启动时并进来, 工作区记空 = 映射的第一个) 由一句话接入 (P7) 颁发时写, 映射绑了几个工作区就建几把连接令牌, 哪把建失败就收回已建的与外接令牌; 授权颁发后才加的绑定 (只算它授权范围解析到的那条映射) 在下次初始化时补发一把: 网页指引, 派活会话的初始化提示 (切点 `workspace.context` 的 `mint`), 新令牌的登录随那次带上, 网页指引补的照颁发封好, 初始化提示补的只给这一次; 群里 @ 转发与同一对话里再派活不补 (#854), Agent 用 `hxaioa workspaces` 拿; 令牌页, `ctx done` 与每日清理三条吊销路的级联也在 P7。删账号时清掉他建的映射, 关联与待删。

会话 (P12, 表 `p_hengxin666_hxoa_session`, 主键 外接令牌 + `gen`, 每轮一行): 派活走服务端函数 `dispatchSession` (切点 `agent.session.dispatch`, 派活闭环 P11 调), 没有派活接口。第一次派活把初始化提示与活拼成一条: 网关接入的发到 Agent 当前对话 (要给 `target {gateway, agentId}`, 网关得是颁发人自己的), 记下回来的 `accountId` `projectId`; 之后都发到这个对话, 只带活本身 (后加的工作区也不补, #854); 初始化提示版本 (`AGENT_INIT_VERSION`) 升了只补一段 `agent-init-delta`。发送经切点 `agent.session.send` (云 Agent 插件接自己登记的网关)。发失败不记已初始化。吊销外接令牌时最新一轮标 `endedAt`, 记录都留着。群的工作区状态里经映射接入的 Agent 行带 `session` 与 `gen`。

## 逻辑工作区与全局机器顺序 (#749)

- 同一工作区按 git 远端认: hxoad 状态里工作区的 `remotes` (容错读字符串列表, `{name, url}` 列表或 `{名: 地址}` 对象; 老版本不给就当没有远端) 取 `origin`, 没有取第一个, 归一成 `host/owner/repo` 小写当键 (`plugin-hxoa-pick.ts` `hxoaRemoteKey`, scp 写法用户名可省); 没有远端的工作区自成一组, 不跨机器合并。读进来时地址就去掉 userinfo 与查询串 (`hxoaSafeRemote`), 接口与 `hxaioa workspaces --json` 都不带凭据。绑定的键记在映射里 (`WsBind.key`, 建映射与读到那台时写), 那台离线或服务端重启后照样认得出同仓的别的机器。
- 按 Agent 单独授权 (切片 2): `GET / PUT /api/v1/hxoa/agent-ws/{gateway}/{account}` (`hxoaAgentWsPath`, 账号本人登录态), 读写这个网关账号上自己颁发, 没过期的用户触发云 Agent 外接令牌直授的远端键; GET 回 `HxoaAgentWsRead` (`grants` 空表示这个账号还没接入过; `workspaces` 是账号全部机器上的工作区按远端合并, 按机器顺序选机, `on` 直授, `mapped` 经映射已能用; 直授了但这次一台都没读到的按快照补一项; `order` 机器顺序与这次读到没有; `guide` 提示词 `agent-workspaces-guide`), PUT `{keys}` 整份替换 (这次读不到也没存过的键 400), 之后当场收回不再能用的连接令牌并回新的 `HxoaAgentWsRead`。`GET /api/v1/ctx/workspaces` 的可用集合是映射与直授的并集。
- 按一把令牌补授 (#1692): `GET / PUT /api/v1/hxoa/grant-ws/{id}` (`hxoaGrantWsPath`, 账号本人登录态), 读写的直授与回包同上一条, 只是对象换成这一把外接令牌: 调度方桥接进来没接网关账号的 (上一条按账号找不到它) 与接入后映射才加的工作区都在这里补, 不用重接。只有账号本人且是这把令牌的颁发人 (同 `PATCH /ctx-grants/{id}`), 令牌没过期, 种类能接工作区 (`AGENT_KIND_CAPS[kind].workspace`); 别人的, 过期的, 不存在的一律 404, 不是账号本人的 (群密钥 403, 外接令牌本来进不了这类接口) 一律拒, 所以 Agent 不能给自己授权。只能勾颁发人自己机器上读到的工作区。Web 入口: 群资料 → 群里的 Agent → 点它 (或点消息里它的头像) → 管理 → 工作区 (`BotManage.tsx` 的 `HxoaGrantSection`, 只有颁发人看得到)。安卓暂无入口 (跟进见 #1692)。
- hxoa 插件页: 两台以上接入时最前一段 "机器顺序" (`order.ts` 的 `orderSection`), 每台一行 pin 行, 上移 / 下移 (`orderMove`, `{conn, by: -1 | 1}`) 即存, 下面各台按这个顺序排。
- 全局机器顺序: 每个账号一行 (`p_hengxin666_hxoa_order`, 接入 id 列表), `GET / PUT /api/v1/hxoa/order` (`{conns}`, 只能是自己的接入, 账号本人登录态); 没设过或没列进去的接入按添加先后排在后面 (主人最早接的是本机, 所以默认本机优先)。不提供按工作区覆盖。
- 外接令牌的 `GET /api/v1/ctx/workspaces` (切点 `agent.workspaces`, `server/src/hxoa/logical.ts`): 用映射主人的管理令牌把他全部接入的状态各读一次 (每台最多等 6 秒; 读不到时记下原因 (超时或 hxoa 的原话), 离线提示与开通的 409 带上每台的原因; 读不到但这台的推送心跳新鲜且报了绑定的工作区时, 按映射快照补的候选算在线, #1260: vps 上 104 个 worker 时 hxoad 的 state 要 12 秒), 可用集合是授权范围解析到的映射绑定换成键, 并上主人直授的 (切片 2; 直授的用颁发人的机器, 与映射主人不是同一人时各自一组); 每项在线候选里取顺序最靠前的; 登录只给颁发人本人直授的项 (#1316: 远端键相同或同接入同工作区在 `p_hengxin666_hxoa_grant_ws` 里; #1383: 直授行记账人 `u` 与那组机器主人都要是外接令牌颁发人 `grant.uid`, 记在别人名下的同样只列名称, 网页指引 `workspace.context` 同一条规则; 只经映射解析到的项只列名称与状态, `note` 用提示词 `agent-workspace-notes` 的 `undirect` 段; 这把外接令牌封存过 (清单或网页指引能解出明文, 算已暴露) 却落在非直授项上的连接令牌当场吊销, 正连着的也收 (#1327: 旧的不能再用); 插件唤醒时 `sweepExposed` 把名下没有任何直授的外接令牌封存过的连接令牌一次收完 (每次最多 20 把, 收完记标记 `exposed:swept:1327`), 不等它再查清单; 没封存的派活补发那把不动); 接入时开了工作区的授权 (授权上的 `workspace` 标记, 颁发时写; 标记之前颁发的有关联就算, 顺手补上) 在挑中的机器上, 直授项没有连接令牌就建一把, 记进 `p_hengxin666_hxoa_links` (照颁发用外接令牌明文封好), 吊销外接令牌时一起收; 关联的 (接入, 工作区) 既不是现有绑定也不在任何可用项的候选里, 且这次读到了那台的状态时, 才在新令牌落下之后收回; 读不到 (离线, 超时, 报错) 的那台一律保留; 这次一把登录都没给出 (新机器离线, 建令牌失败) 时不把关联删空, 留最后一把等下次。关联里没封存的那把 (派活初始化时补发, #854 前也有转发补的) 只在 hxoad 看它不在线时才换新的, 在线时不换 (换了会断掉正在跑的会话, 新令牌的身份名与工作树分支也会变), `note` 说明。绑定没记远端键 (#749 之前的映射) 而那台没读到时自成一组, 不按名字猜 (猜错会给没授权过的仓库建可写登录); 读到那台时按它现在的远端写回映射。同一台上两个同远端的工作区先选绑定的那个。建令牌时外接令牌刚好被吊销, 新的那把当场收回。封存的密钥解不开时不换新的, 这一项不给登录并在 `note` 说明 (提示词 `agent-workspace-notes`)。`order` 只列候选里出现过的机器。和映射补发同一条队, 同时查不重复建。

## hxoad 推送 (#612 P10, #620)

hxoa 侧见 HengXin666/hxoa#28 (`PUT /v1/admin/push`, 心跳与令牌事件)。建映射 (`PUT /api/v1/mappings/{scope}`) 时, 给这条接入生成一把 64 位十六进制签名密钥 (每个账号每台 hxoad 一把, 和管理令牌同法加密落库, 表 `p_hengxin666_hxoa_push`), 调 hxoad `PUT /v1/admin/push {url, secret, every: 60}`; hxoad 回 404 (版本没有推送) 记 `old`, 一天后再试; 其他失败记 `error`, 10 分钟后读状态时再试; 失败都不影响建映射, 状态照旧轮询。最后一条用这个接入的映射删掉时发 `{url: ""}` 关推送并删本地登记。

| 方法 路径 | 说明 |
| --- | --- |
| `POST /api/v1/hxoa/{id}/push` | hxoad 调, 不认 bearer。`X-Hxoa-Signature: sha256=<hex HMAC-SHA256(密钥, 原始请求体)>`, 常量时间比对, 不对 401; `X-Hxoa-Event` 要与体里的 `type` 一致; 体经 `parseHxoaPushBody` 校验, 不合格 400; 合批体 (#1994) `{"type":"batch","msgs":[...]}` (`X-Hxoa-Event: batch`, 1–64 条, 不嵌套) 验签一次, 按批内顺序逐条走同一套处理, 全是重放才回 `ignored`; Worker 记着这台时逐条判吞, 有一条要进 Hub 就整批原样进一次; 登记推送下发 `keepalive: 600` 与 `batch: 3`, 心跳不带其中之一时在这次请求里同一把密钥再登记一次 (每个实例每条接入每小时最多一次, 只记内存); 接入不存在, 没登记或账号没启用 404; 超过 256 KB 413。心跳的 `at` 不比上一次新, 或与服务端时间差超过 5 分钟, 回 `{ok: true, ignored: "replay"}` 不生效; 令牌事件同样有 5 分钟时间窗, 并按 (接入, `at`, 事件, 令牌) 在内存去重 (每条接入最近 256 个), 重复的同样回 `ignored`, 不落库 (#1355) |
| `GET /api/v1/hxoa/{id}/audit?before=&limit=` | `HxoaAudit`: `push` (`state`: `on` / `pending` / `old` / `error` / `off`, `tried` 最近登记时刻, `error`, `beatAt` 最近收到心跳的服务端时刻, `presence`: `online` / `offline` / `unknown`), `frozen: true`, `direct` (hxoad 直连路径 `/v1/overview/audit`), `events` 冻结前的令牌事件新的在前 (只读兜底, #1355 起不再新增; 新事件存 hxoad 本地, 主人带总览令牌 `audit` 声明直连读, 契约见 HengXin666/hxoa#108) (`created` `deleted` `connected` `bye` `offline`, 令牌 id, 身份名, 工作区, 对方 IP), `more`; `limit` 默认 50 最多 100, `before` 是上一页最后一条的 `id`。只有接入主人本人 (别人 404, Agent 的 key 403); 不含密钥与推送地址 |

心跳与在线不落库 (AGENTS.md 第 6 节), 只在内存: 读群的工作区 (`GET /api/v1/chats/{channel}/workspace`) 时, 新鲜期内收到过心跳且有令牌名单就用推送拼状态, 不打 hxoad (`checkedAt` 是收到心跳的时刻); 新鲜期是心跳带的保活秒数加 3 分钟 (`staleMsOf`, 按登记下发的 `keepalive: 600` 即 13 分钟; 不带保活的旧 hxoad 是 3 分钟 `HXOA_PUSH_OFFLINE_MS`), 过了没心跳 `online: false` (`presenceOf`); 断了超过 max(10 分钟, 新鲜期 + 3 分钟) 忘掉推送状态回到轮询 (hxoad 关了推送或丢了密钥时不一直显示离线); 服务重启后或从没收到心跳照旧轮询。心跳不带令牌身份名与分支, 名单取最近一次轮询, 令牌事件 `created` / `deleted` 增删, `connected` / `bye` / `offline` 改在线。有待补删的连接令牌时照旧轮询, 趁在线补删。令牌事件不落表 (#1355): `p_hengxin666_hxoa_push_audit` 冻结只读, 删账号时连同登记一起清。

## 插件派生态存 hxoad (#1439)

切点 `cloud-agent.runs.store` 上 hxoa 插件的一层 (`server/src/hxoa/run-store.ts`): 云 Agent 发送登记交给这个账号推送开着且在线的 hxoad (挑法同 `cloud-agent.bridge.watch`), 调 hxoad `PUT/GET/DELETE /v1/admin/pstore/cloud-agent.runs` (HengXin666/hxoa#120), 键 `<账号>/<接入>/<消息 id>`, 值是整行, `ttl_s` 7 天; 连不上或老版本 (404) 换下一台, 都不行交给 core (Hub 表)。`list` 与 Hub 表里还没迁走的行合并 (hxoad 为准), `drop` 两边都删。账号第一次存成功时把 Hub 表近 7 天的行一次搬过去, 全搬成才删 Hub 行。

## 总览只读令牌 (#1115)

- `GET /api/v1/overview/token` (账号本人登录态, Agent 的 key 403) → `OverviewTokenReply {token, exp, hosts}`: 浏览器直连 hxoad 读总览用的只读令牌 (`hxov1.` 开头, 24 小时), 只含自己的接入, 主机只列推送已登记总览公钥的接入; 带 `audit` 声明 (直连读令牌事件审计, #1355)。实现 `server/src/hxoa/overview-token.ts`, 直连见 [github-direct.md](github-direct.md)。
- 外接令牌版 `GET /api/v1/ctx/overview/token` (op `read.overview-token`): 只给它本来就能用的工作区, 1 小时有效。

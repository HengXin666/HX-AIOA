# hxoa 管理接口

内置插件 `hengxin666.hxoa` (#97, #104), 代码在本仓库, 清单在主人的私有源 `HengXin666/aioa-private-plugins` (#124)。#200 起按账号独享: 每个账号 (主人与子号) 自己启用, 自己的接入只有自己看得到; 调用者账号没启用时整组 404; 只有账号本人能调 (Agent 的 key 返回 403)。表 `hxoa_conn` 带账号列 `u`, #200 前的接入归主人。

每条接入存 hxoa 的**管理令牌** (`hxadm_` 开头, 在 hxoa 面板 "远程管理" 里建, hxoa 2.4.1+), 在服务端用 `TOKEN_SECRET` (没有时用 `AUTH_TOKEN`) 派生的密钥 AES-GCM 加密落库 (表 `hxoa_conn`, `kind = admin`), 任何接口都不返回它。服务端带它转发到 hxoa 的 `<base>/v1/admin/*` (见 hxoa 的 `docs/PROTOCOL.md`)。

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

关联 home 库 (hxoa 2.9.0+): 工作区关联一个 home 库后, 它的每个连接令牌在 home 库里自动配一个同名令牌 (`auto`), 连接提示 (`prompt`) 同时带上两条登录; 规则同 hxoa: 不能关联自己, 被别人当 home 库的不能再关联, 已关联 home 库的不能当别人的 home 库 (`hxoaHomeChoices`)。只有一个工作区时也能用上面的接口一键新建 (默认名 `<工作区名>-home`, `hxoaHomeDefault`)。两端 (资源页的 hxoa 与云 Agent 对话里的 "本机工作区") 只在 `hello.server` 不低于 `HXOA_HOME_SINCE` 时给这个选项, 自动建的令牌不单独列出, 在配对的连接上标注。

停用时带 `?purge=1` 清空全部接入。

home 库单独登记 (hxoa 2.10.0+, `HXOA_HOMELIB_SINCE`): 只有 `homeLib` 的工作区能被关联, home 库自己不能再关联, 还被关联着的不能改回; 2.10.0 之前被关联的工作区由 hxoa 启动时自动登记。两端与 hxoa 面板一样把项目工作区与 home 库分开列 (`hxoaSplit`), 收起的工作区行上直接标 "home: <名字>" 或 "home 库 · n 个项目"。添加工作区时 `POST .../workspaces` 可带 `homeLib: true`。

管理界面 (#216, #628): `server/src/hxoa/view.ts` 拼 plugin-view (`HXOA_VIEW`), 清单挂到 `app.page` (`HXOA_PAGE_MOUNT`), 两端用 AIOA Kit 画, 对齐 hxoa 本机面板: 工作区行的值是 "n 在线 / 共 m"; 令牌行的 连接提示 / 合并 (worker 分支领先或有未提交, 且不是只读连接时才有) / 删除常显在行尾 (`pin`), 合并与删除先确认; 次行是 worker 分支 · 领先 · 落后 · 未提交, 标签有这个令牌的 Agent 现在的状态词 (取活动, 取不到不标), hxoad 回报了 `ro` / `paths` (hxoa#29) 时标 "只读" 与 "限 n 个路径", 目录列在小事实 "只开放" 里 (pin 行不展开)。动作 `prompt` / `addToken` 先从服务端 (Cloudflare 上, 本来就在公网) 像 hxoa 客户端那样不带令牌请求 `<公网地址>/v1/hello` (公网地址取 hxoad 回包的 `reach.url`, 老版本用接入地址; 健康的 hxoad 回 401 + `code`): 通了才回 `ViewReply.copy` 并提示用时; 不通回一屏红色提示与原因, 只有 "返回" (左) 与 "仍然复制" (`promptAnyway`, 右); 用时是真实耗时, 等满 8 秒没回写 "超时 (8 秒)", 没测出用时不写。hxoad 自己最近一次公网自测不通 (`state.reach.last.ok = false`) 时接入段顶上给黄色提示, 隧道进程在跑时标题写 "隧道在跑, 但公网自检失败", 不和下面的 "隧道 running" 打架。

活动页与提醒 (#438, #628): `server/src/hxoa/activity-view.ts` 拼活动界面 (`HXOA_ACTIVITY_VIEW`), 清单挂第二个 `app.page` (`HXOA_ACTIVITY_MOUNT`), 页面可见时每 5 秒重取, 对齐 hxoa 本机面板: 最上 "需要你看" (每个 Agent 还开着的原因, 最早的在前; 命令失败, 提交检查未过, 跳过提交检查, 被 pstack 拒绝在 "标为已看" 后消失, 命令跑太久, 计划停住了一直在), 一条 "自上次查看以来" (新检查点, 失败, 文件改动, 来自几个 Agent, "全部标为已看"), 再按工作区分组的 Agent 卡片 (状态词 在做 / 等待 / 空闲 / 已结束, 新变化, 计划第几步, 检查点, 正在做或上一步, 最后错误, 收起的原始操作流与改过的文件); 多台 hxoa 时每台一段。"上次查看" 存在表 `hxoa_seen (u, conn, lane, at, ack, started, ckpts, fails, writes)` (at / ack 是 hxoa 的时钟), 只在一台 hxoa 第一次打开 (记基线, 不算新, 失败仍开着) 和 "标为已看" (`seen` / `seenAll`) 时写, 轮询不写; 同一个 Agent 重新开始 (`started` 变了) 从零算。提醒器 (`server/src/hxoa/watch.ts`) 用插件闹钟约 30 秒拉一轮开着提醒的接入, 经 `ctx.notify` 推给账号本人: 新计划, 阶段含 verify / 验证 或 ship / pr 的检查点, 一条命令跑过 10 分钟 (每条一次), 连续两轮连不上 (`hxoa <名字> 连不上了`, 恢复时 `已恢复` 带断了多久)。去重靠 hxoa 时钟上的窗口与内存里发过的键; 断线开始时刻与是否提醒过记在 `hxoa_conn` 的 `down_at` / `down_sent`, 只在断开, 提醒, 恢复时写。每条接入可在活动页 "关闭提醒" (`watch` 列), 点通知直达活动页 (跳转目标 `plugin` 的第一段是挂载 id)。

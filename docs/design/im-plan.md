# 消息 (IM) 改造计划

目标: 把 "消息" 做成自部署的企业微信 / Telegram 式体验: 本地库为准, 秒开, 增量, 实时。

## 模型

- 群 = 事件的 `channel` (推送方决定); 没写按来源名; 本人设备发的归 "备忘"。
- 层级 (#259): 工作区 → 项目 → 域 → 群, 详见 [projects.md](../api/projects.md)。
  - 工作区: 目录树的根, 像文件夹; 人按工作区归类, 一人可属多个; 内置 "新手村" 人人都在。
  - 项目: 只属于一个工作区, 可见性 `public` / `workspace` / `invite`; 看得到即可读可发, 发言或点加入成为成员, 成员才收推送。
  - 域: 项目内的固定划分, 全员看到同一结构, 不嵌套。
  - 群: 在域里或平铺在项目下, 只在一处; 没位置的是 "未归类"; `dm:*` 归内置 "私聊" 项目 (`j:dm`, 不存库)。
- 消息唯一标识 = 服务端 `seq` (单调递增), 客户端一切缓存以它为键。

### 存储 (主库 SQL)

```sql
workspace         (id TEXT PK, name, create_project TEXT 'anyone'|'approval'|'admin'|'none', builtin INTEGER, created, ord)
workspace_member  (workspace, member, role TEXT 'admin'|'member', joined, PRIMARY KEY (workspace, member))  -- 索引 member
project           (id TEXT PK, workspace, name, access TEXT 'public'|'workspace'|'invite', status TEXT 'active'|'pending', created_by, created, ord)
project_member    (project, member, role TEXT 'admin'|'member', joined, PRIMARY KEY (project, member))      -- 索引 member
project_invite    (hash TEXT PK, project, expires, uses, max)     -- hxp_ 码的哈希
domain            (id TEXT PK, project, name, ord)
chat_place        (channel TEXT PK, project, domain NULL, ord)   -- 没有行 = 未归类
chat_pref         (grp, uid, prefs, PRIMARY KEY (grp, uid))       -- 只经项目进群的人的置顶
notify_pref       (uid, target, mode TEXT 'mute'|'all'|'default', PRIMARY KEY (uid, target))  -- target = 群或 d:<域>
```

- `project.status = 'pending'` 是等审批的项目, 只有发起人, 系统管理员与本工作区管理员看得到。
- `chat_pref (grp, uid, prefs)`: 只经项目进群的人的置顶; 他们没有 `room_member` 行, 不能写进那里, 否则会变成直接成员。
- 全局 "所有消息都提醒" 是个人设置键 `notifyAll`; 星标是个人的, 放每人 KV `projectStars:<userId>`。
- 不物化成员: 加入项目不往 `room_member` 写行, `RoomStore.members` / `roomsOf` 用一条 `UNION ALL ... GROUP BY` 合并 `room_member` 与项目成员, 推送扇出等调用点不用改。加入, 退出项目各只写一行, 不随群数放大写入。
- 下发: `projects` 帧按人计算, 前台连接在 `welcome` 后推整份, 之后按项目推 upsert / remove 增量, 同一人约 400ms 内的变化合并一帧, 只推给受影响且在线的人。
- 迁移: `chatFolders` 里的群平铺进系统建的邀请制项目 "我的项目", 迁移跑过后删掉 `chatFolders`; 旧 `muted` 迁入 `notify_pref`, 群资料只给 `notify`。

### 为什么不用一个 KV 存整棵树

- 权限: 整棵树广播给所有人, 邀请制项目会泄露给非成员; 按人裁剪就得每次读全树再过滤, 不如 SQL 按 `canSee` 查。
- 大小: 成员名单放进树, 单个 KV 值塞不进 16 KB 上限。
- 写入: 改一个群的位置或加一个成员不该重写整棵树; 分表后每次只写一行, 也省免费额度的行写入。

## 阶段

### P0 修复与美化 (已完成)

- 修进群白屏: 列表键改用 `seq` (原来时间分隔按时间戳做键, 来源时间乱序时会重复导致崩溃); 打开群时去重合并。
- 聊天页重做: 倒序 LazyColumn (新消息不用滚动, 自带插入动画), 连续消息合并成串, 日期胶囊, 时间放气泡内, 字母头像按名字固定配色, 长按菜单 (先有复制)。
- Markdown: 自带轻量解析 (段落, 标题, 引用, 列表, 代码块, 行内代码, 粗斜删除, 链接, 裸链接), 按文本缓存解析结果; 群列表摘要去掉标记。
- 崩溃记录: 崩溃时写本地, 下次连上后作为备忘发出, 便于排查。

### P1 引用, 收藏, 转发 (已完成)

- 消息体加 `reply`: `{ seq, src, excerpt }`。引用时把被引用消息的摘要快照一起存进新消息 (原消息被清理后引用仍可显示), 点击按 `seq` 跳转, 本地没有则按需拉取 `GET /api/v1/events/seq/{seq}` (`PATH_EVENT_BY_SEQ`)。
- 收藏: 每个账号一张 `fav` 表 `(seq PK, ts, saved, body 快照)`; `GET /api/v1/favorites?since=` 增量, `PUT/DELETE /api/v1/favorites/{seq}`; 本地镜像一张表, 乐观更新。
- 转发: `POST /api/v1/messages/forward { seqs, to: channel | "memo" }`, 新消息带 `fwd: { src, ts }` 快照; 多选转发合并成一条。现状: 没有这个接口, 逐条转发是 WS `send` 帧带 `fwd: <原 seq>` (服务端补 "转发自"), 合并转发带 `bundle: { from, seqs }` (#132), 见 `client/web/src/core/msg-actions.ts`。
- WS `send` 帧支持 `reply` 与 `channel`, 让各群也能发言 (发到群里由该群的 agent / 来源处理, 先只落库)。

### P2 头像与群资料 (已完成)

- `chats` 表: `channel PK, title, avatar, pinned, updated` (原 `muted` 列已迁进 `notify_pref`, 群资料只给 `notify`, 见 #259); `GET /api/v1/chats?since=` 增量, `PATCH /api/v1/chats/{channel}`。
- 头像: 客户端裁成 256px WebP 上传 `PUT /api/v1/avatars` (≤64KB, 存 DO SQLite), 返回内容哈希 id; `GET /api/v1/avatars/{id}` 带 `Cache-Control: immutable`, 客户端按 id 永久磁盘缓存。本人头像存在用户资料里。
- 置顶随群资料同步; 提醒 (免打扰 / 全部 / 默认) 按 群 > 域 > 全局 存 `notify_pref`, 群资料带 `notify` (#259)。

### P3 缓存优先, 增量动画 (已完成: 群, 收藏, GitHub, 数据源, 账号设置走 ApiCache; 列表项 animateItem)

- 通用 `CachedResource`: 页面打开先读磁盘缓存立刻显示, 后台带 `If-None-Match` 刷新, 304 不动, 有变化只替换变化的项 (按稳定键 diff), 列表项用 `animateItem` 过渡。
- GitHub, 数据源, 资源, Agent 等页面全部改走它; 服务端 GET 接口统一返回 `ETag`。
- 状态持有者 (State 类) 跟随 ViewModel 存活, 切栏不重建; 只有首次或缓存过期才转圈。

### P4 性能与实时 (已完成: 分页, 乐观上屏与重发, 已读同步, 引用跳转)

- 消息分页: 打开群只读最近一页, 上滑按 `seq` 向前翻页; 跳到引用时按需加载附近一段。
- 发送乐观上屏: 本地先插一条 `pending` (以 `cid` 为键), 收到 `sent` 帧后换成正式 `seq`, 失败可重发。
- 断线补齐: 重连带 `since=本地最大 seq` (已有), 群列表摘要由本地库增量维护, 不整表重算。
- 已读多端同步: 每群已读位置存服务端, 其它设备收到后更新未读数。

### P5 群内 Agent (已完成)

- 可以新建群 (只建资料, 没消息也显示)。
- 每个群可接多个 Agent: 接入时服务端新建来源 (默认发到本群) 与专用 key, 返回完整接入提示词, 一键复制。
- 使唤提示词存服务端; Agent 挂了点 "重新接入" 作废旧 key 拿新提示词。
- 可授权 Agent 读别的群 (`events:read` + 群白名单), 用来做精选; 群可标成日报 / 周报, 长按消息可 "收录" 进去。
- 免打扰的群照常收消息但不响铃: :link 进程读界面进程写的 `notify-rules.json` (`NotifyRulesStore`), 判定同协议 `notifyOf` / `pushNotifies` (#259); 角标是灰色数字, 不计入总数 (`docs/design/chat-rules.md` 第 6 条)。
- 接口见 `docs/api/chat.md`。

## 验收

- 进任意群不崩, 千条消息滚动不掉帧。
- 页面二次打开无转圈, 数据变化有插入 / 更新动画。
- 引用, 收藏, 转发在另一台设备上同步可见。

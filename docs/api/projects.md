# 工作区与项目接口 (v1, #259)

> 状态: 已实现, 安卓与 Web 都已接入 (`client/web/src/ui/project/`, 安卓 `ui/bus/Project*.kt`)。类型以 `protocol/src/v1/projects.ts` 为准, 服务端实现在 `server/src/projects/`。总契约见 [v1.md](v1.md), 群本身的接口与提醒规则见 [chat.md](chat.md)。

## 1. 模型

层级: 工作区 → 项目 → 域 → 群。

| 层 | 是什么 | 约束 |
| --- | --- | --- |
| 工作区 (`w:` 开头) | 切换弹层里目录树的根, 像文件夹 | 所有人看得到所有工作区; 只有系统管理员能建 |
| 新手村 (`w:novice`) | 内置工作区, `builtin: true` | 所有账号都在, 不能移出, 不能删; `createProject` 固定 `none`, 谁都不能在里面新建项目 |
| 项目 (`j:` 开头) | 一个项目只属于一个工作区 | 可见性 `access` 由能管理项目的人设置; 建的人自动是项目管理员 |
| 域 (`d_` 开头) | 项目内的固定划分 | 所有人看到同样的结构; 不能嵌套 |
| 群 | 一个 `channel` | 在某个域里, 或平铺在项目下; 一个群只在一处; 没有位置的是 "未归类" |
| 私聊 (`j:dm`) | 内置项目, 不存库 | `dm:*` 按前缀归入, 不能放进普通项目, 普通群也不能放进它 |

- 人按所属工作区归类 (成员列表, 选人, @ 选择器按工作区分组)。一个人可以属于多个工作区, 每个工作区下各出现一次。每个账号至少在新手村。
- 账号自己的通知群 (`self:*`) 不能放进项目。
- 星标是个人的, 只收项目, 域, 群 (`{ k: "project" | "domain" | "chat", id }`), 存每人 KV `projectStars:<userId>`, 最多 200 个。插件不进树, 也没有星标。
- 告警与数据消息不在树里, 走铃铛 (#270)。

## 2. 身份

从高到低:

| 身份 | 能做什么 |
| --- | --- |
| 系统管理员 (母号) | 全部工作区与项目的全部权限; 建, 改名, 删工作区, 任命或撤销工作区管理员 |
| 工作区管理员 | 看得到并管理本工作区下所有项目 (含邀请制与待审批); 把普通成员加进或移出本工作区; 改 `createProject`, 审批建项目申请 |
| 项目管理员 (创建者自动是) | 拉人, 任命项目管理员, 踢人, 建域, 在项目里建群, 移动群, 改名与可见性, 发项目邀请, 删项目 |
| 普通成员 | 读写项目下所有域和群 (含以后新加的) |

- "能管理项目" (`canManageProject`, 帧里的 `manage`) = 系统管理员 ∨ 本工作区管理员 ∨ 项目管理员, 不必是成员。
- 系统管理员与工作区管理员 "看得到" 不等于 "是成员": 不收推送与未读, 想收就加入。

## 3. 可见性与建项目

项目 `access`:

| 值 | 谁看得见并能进 |
| --- | --- |
| `public` | 本实例所有账号 |
| `workspace` (建项目时的默认) | 属于该项目所在工作区的人 |
| `invite` | 只有项目成员; 非成员在列表里看不到, 只能凭项目邀请码加入 |

`canSee(project, viewer)` = 系统管理员 ∨ 本工作区管理员 ∨ 项目成员 ∨ `access=public` ∨ (`access=workspace` ∧ 属于该工作区); 待审批 (`status: "pending"`) 的项目只有发起人, 系统管理员与本工作区管理员看得到。

- 看得到即可读可发: 读群消息不必先加入; 在看得到但没加入的项目里发言, 服务端先把发言人加为项目成员 (`member`) 再收消息。点 "加入" 同样成为成员。只有成员收推送与未读。
- 退出项目即失去其下全部群; 项目新加的群, 成员立即可见。
- 看不到的项目在项目接口 (`/projects/{id}` 及其成员, 邀请, 域, 加入) 一律返回 404 `项目不存在`, 和不存在一样, 不泄露邀请制项目; 看得到但没权限才返回 403。

工作区 `createProject` (谁能在本工作区建项目), 判定函数 `createOption` / `canCreateProject`:

| 值 | 规则 |
| --- | --- |
| `anyone` (默认) | 本工作区任何成员都能建, 直接生效 |
| `approval` | 成员发起, 项目建成 `pending`; 工作区管理员通过后才生效 |
| `admin` | 只有工作区管理员能建 |
| `none` | 只用于新手村, 谁都不能建, 也不能改成别的值; 普通工作区不能设成 `none` |

## 4. 权限表

"推送" 指收提醒与未读。

| 身份 | 看见项目 | 读群 | 发言 | 管理项目 | 收推送 |
| --- | --- | --- | --- | --- | --- |
| 系统管理员 | 全部 (含 `invite`, `pending`) | 是 | 是 (发言即加入) | 是 | 只在加入后 |
| 工作区管理员 (本工作区) | 本工作区全部 (含 `invite`, `pending`) | 是 | 是 (发言即加入) | 是 (含审批, `createProject`) | 只在加入后 |
| 项目管理员 | 是 | 是 | 是 | 是 | 是 |
| 项目成员 | 是 | 是 | 是 | 否 | 是 |
| 非成员, `access=public` | 是 | 是 | 是, 发言后成为成员 | 否 | 加入后 |
| 非成员, `access=workspace`, 属于本工作区 | 是 | 是 | 是, 发言后成为成员 | 否 | 加入后 |
| 非成员, `access=workspace`, 不属于本工作区 | 否 | 403 | 403 | 项目接口 404 | 否 |
| 非成员, `access=invite` | 否 (列表里没有) | 403 | 403 | 项目接口 404 | 否 |

群接口 (读消息, 发言) 对不能读的群照旧返回 403; 群 id 本身不带项目信息。

建项目按工作区 `createProject` (`create` 列是 `WorkspaceView.create`):

| 身份 | `anyone` | `approval` | `admin` | `none` (新手村) |
| --- | --- | --- | --- | --- |
| 系统管理员 (不论是否在工作区里) | 建成 (`direct`) | 建成 (`direct`) | 建成 (`direct`) | 403 (`no`) |
| 工作区管理员 | 建成 (`direct`) | 建成 (`direct`) | 建成 (`direct`) | 403 (`no`) |
| 工作区成员 | 建成 (`direct`) | 建成 `pending` (`approval`) | 403 (`no`) | 403 (`no`) |
| 不属于该工作区 | 403 | 403 | 403 | 403 |

群成员 = `room_member` 里的人 ∪ 群所在项目的 `project_member`, 群内角色取两者较高者; `RoomStore.members` / `roomsOf` 读时合并, 加入项目不往 `room_member` 写行。母号本来看全部群, 不算进合并结果。客户端不自行推算权限, 一律以服务端下发为准。

## 5. 接口

路径都在 `/api/v1` 下, 主人与子号都能调 (接入 key 不能碰), 权限按上面的身份判定。请求体必须是 JSON 对象; 名字 1 到 `MAX_TITLE_LENGTH` 字。

### 5.1 工作区

| 接口 | 权限 | 说明 |
| --- | --- | --- |
| `GET /workspaces` | 任何账号 | → `{ workspaces: [WorkspaceView] }` |
| `POST /workspaces` `{ name, createProject? }` | 系统管理员 | → `{ workspace: Workspace }`; 建的人是该工作区管理员; `createProject` 默认 `anyone` |
| `PATCH /workspaces/{id}` `{ name?, ord?, createProject?, icon? }` | `name` / `ord` 只有系统管理员; `createProject` 与 `icon` 系统管理员或本工作区管理员 | → `{ workspace }`; 新手村改 `createProject` 返回 403; `icon` (#399) 与空间图标同格式 (组件库图标名, 或 `img:` / `svg:` 加 `PUT /avatars` 得到的 id, 协议 `isIconRef`), 格式不对 400, `null` 清掉 |
| `DELETE /workspaces/{id}` | 系统管理员 | 新手村 403, 里面还有项目 409; → `{ ok: true }` |
| `GET /workspaces/{id}/members` | 任何账号 | → `{ members: [{ member, role, joined }] }`, 用于按工作区给人分组 |
| `PUT /workspaces/{id}/members` `{ user, role? }` | 系统管理员或本工作区管理员 | 加人或改身份, `user` 为用户名或 id; 任命, 降级管理员只有系统管理员; → `{ members }` |
| `DELETE /workspaces/{id}/members/{uid}` | 系统管理员或本工作区管理员 | 移出; 移出管理员只有系统管理员; 新手村 403; → `{ members }` |

`role` 不是 `admin` 时一律按 `member`。不存在的工作区 404, 停用或不存在的账号 404 `没有这个账号`。

### 5.2 项目

| 接口 | 权限 | 说明 |
| --- | --- | --- |
| `GET /projects` | 任何账号 | → `ProjectsView` (与 `projects` 整份帧同形, 见第 6 节) |
| `POST /projects` `{ workspace, name, access? }` | 按 `createProject` (第 3 节) | 建成 `active` 或 `pending`, 不能建 403; 建的人是项目管理员; → `{ project: ProjectView }` |
| `PATCH /projects/{id}` `{ name?, access?, ord?, icon? }` | 能管理项目 | → `{ project }`; `icon` (#411) 与工作区图标同格式 (协议 `isIconRef`), 格式不对 400, `null` 清掉 |
| `DELETE /projects/{id}` | 能管理项目 | 连同成员, 域, 域的提醒设置与项目邀请一起删, 群回到未归类; → `{ ok: true }` |
| `POST /projects/{id}/approve` | 系统管理员或本工作区管理员 | 通过待审批项目; 不在待审批 409; → `{ project }` |
| `DELETE /projects/{id}/approve` | 系统管理员或本工作区管理员 | 驳回, 等于删掉这个待审批项目; → `{ ok: true }` |
| `POST /projects/{id}/join` `{ code? }` | 不带码: 看得到的人; 带码: 持有该项目的 `hxp_` 邀请码 | 加入为 `member`, 已是成员不变; 待审批项目 409; → `{ project }` |
| `POST /projects/{id}/invites` `{ ttlHours?, maxUses? }` | 能管理项目, 项目要 `active` | → `{ code, project, expires, maxUses }` |

- 项目邀请码以 `hxp_` 开头, 库里只存哈希; 有效期的默认值与上限同群邀请, 次数上限同群邀请, `maxUses` 不给时取上限。码不属于这个项目 404 `项目邀请无效`, 过期或用满 410。邀请制项目只能凭码加入。
- 项目邀请码只能用于 `POST /projects/{id}/join`, 不能注册账号, 也不返回 `link` / `appLink`。
- 加入或退出项目时, 服务端除了推项目增量, 还给本人推这些群的 `chat_sync` (退出时不带资料, 客户端据此去掉)。
- 待审批卡 (#259, 铃铛协作道 #270): 项目建成 `pending` 时, 本工作区每个管理员 (工作区没有管理员时给系统管理员, 发起人除外) 自己的通知群 `self:<uid>:project-approval` (群名 "待审批项目") 收到一条 `priority: need_me` 的事件, 来源 `system:project-approval`, `by` 为发起人, 去重键 `<项目 id>:<审批人>`; 母号走推送, 子号只走长连。通过, 驳回或发起人删掉后, 同一条原地改成 `resolved` 并在标题后写 (已通过 / 已驳回 / 发起人已撤回), 静默不响, 两端据此移出铃铛。

### 5.3 项目成员

| 接口 | 权限 | 说明 |
| --- | --- | --- |
| `GET /projects/{id}/members` | 看得到项目 | → `{ members: [{ member, role, joined }] }` |
| `POST /projects/{id}/members` `{ user, role? }` | 能管理项目 | 拉人或改身份, 被拉的人立即拿到项目下全部群; → `{ members }` |
| `PATCH /projects/{id}/members/{uid}` `{ role }` | 能管理项目 | 不是成员 404 |
| `DELETE /projects/{id}/members/{uid}` | 能管理项目; 删自己即退出 (看得到就行) | 非系统管理员不能踢系统管理员 |

### 5.4 域与群位置

| 接口 | 权限 | 说明 |
| --- | --- | --- |
| `POST /projects/{id}/domains` `{ name }` | 能管理项目 | → `{ domain, project }`, 新域排在最后 |
| `PATCH /projects/{id}/domains/{domain}` `{ name?, ord?, icon? }` | 能管理项目 | 域不属于该项目 404; → `{ project }`; `icon` (#457) 与项目图标同格式 (协议 `isIconRef`), 格式不对 400, `null` 清掉 |
| `DELETE /projects/{id}/domains/{domain}` | 能管理项目 | 域里的群平铺到项目下, 域的提醒设置一并删; → `{ project }` |
| `PUT /chats/{channel}/place` `{ project, domain?, ord? }` | 见下 | → `{ place: ChatPlace \| null }` |

`PUT /chats/{channel}/place`:

- `project` 为项目 id 时放进该项目 (带 `domain` 时放进其中的域), 为 `null` 时移出成未归类。群不存在或已删 404。
- 要能管理目标项目; 群已在别的项目里时还要能管理原项目; 群还未归类时要是系统管理员或该群的群主 / 群管理员。
- 校验 (`checkPlace`) 失败返回 400: 单聊不能放, 私聊项目不能放群, 个人通知群 (`self:*`) 不能放, 域必须属于该项目。
- `ord` 不给时, 同项目内保留原顺序, 换项目时排在最后。
- 换位置后群资料推给现在的成员, 因此失去这个群的人收到不带资料的 `chat_sync`。

`POST /chats` `{ title, project?, domain? }`: 带 `project` 时要能管理该项目, 群建好直接放进去, 返回请求者视图下的 `{ chat }`; 不带时仍只有母号能建。

### 5.5 星标

- `GET /stars` → `{ stars: [StarRef] }`。
- `PUT /stars` body 为 `[StarRef]` 或 `{ stars: [StarRef] }`, 整份覆盖, 按 `k + id` 去重, 最多 200 个 → `{ stars }`。
- 只返回看得到的: 项目与域跟着项目的可见性走; 群要么在看得到的项目里, 要么我本来就是群成员 (母号是看得到的群)。
- 改了以后本人在线连接收到带 `stars` 的增量帧。

### 5.6 提醒

`PUT /me/notify` `{ target, mode }` → 原样返回 `{ target, mode }`:

- `target` 为群 channel, 或 `d:<域 id>`; `mode` 为 `mute` | `all` | `default`, 或 `null` 删掉这一层的设置 (跟上一级)。显式写的 `default` 会存下并盖住上一级。
- 域: 域不存在或看不到它的项目 404, 不是项目成员 403; 变化随 `projects` 增量帧 (`DomainView.notify`, 没设不写) 下发。
- 群: 要是群成员 (含经项目进来的); 母号对放在项目里的群要是项目成员; 否则 403。变化随 `chat_sync` (`ChatMeta.notify`) 只发给本人。
- 形状不对 400。判定规则见 [chat.md](chat.md) 的 "提醒"。

### 5.7 邀请账号

- `POST /invites` 加 `workspaces: string[]` (`InviteRequest.workspaces`): 新账号注册后加入哪些工作区 (`InviteInfo.workspaces`), 新手村总在, 不用传, 传了也忽略。
- 可选的工作区: 系统管理员可选全部; 工作区管理员只能选自己管理的。只管工作区的普通账号也能发账号邀请, 但只能邀 `member`, 不能带 `groups`; 既不是账号管理员也不管任何工作区的 403。选了不存在或无权的工作区 400。
- 群邀请码 `hxr_` 注册新账号时, 归入该群所在项目的工作区; 群在新手村的项目里时只在新手村。
- 群未归类时由发码人指定: `POST /chats/{channel}/invites` 可带 `workspaces: string[]`, 可选范围同账号邀请 (系统管理员全部, 工作区管理员只能选自己管理的, 其余只能是新手村), 新手村传了也忽略; 无权或不存在 400, 群已在项目里还带工作区 400。返回带上 `workspaces` (非空时)。用这个码注册的新账号加入这些工作区; 已有账号用码进群不变。
- 新账号注册 (任何方式) 都自动加入新手村; 删号时退出所有工作区与项目, 提醒设置一并删。

## 6. 下发

`projects` 帧与 `GET /projects` 同形, 按收帧人计算, 权限相关的布尔都由服务端算, 客户端只据此显示入口:

```ts
type ProjectsView = { workspaces: WorkspaceView[]; projects: ProjectView[]; stars: StarRef[] };
type WorkspaceView = { id; name; builtin; ord;
  icon?: string;                         // 自选图标 (#399), 只有用户设了才写; 没设时两端画同一个中性图形 (ui-kit.ts PLACE_GLYPH), 不配图, 不画首字母
  member: boolean;                       // 我属于本工作区
  manage: boolean;                       // 系统管理员 ∨ 本工作区管理员
  create: "direct" | "approval" | "no";  // 我点 "新建项目" 会怎样
  createProject?: CreateProjectMode };   // 只在 manage 时给
type ProjectView = { id; workspace; name; access; status; createdBy; created; ord;
  icon?: string;                         // 自选图标 (#411), 同工作区图标
  builtin?: "dm"; role?: "admin" | "member";  // 没有 role = 未加入
  manage: boolean;
  domains: { id; name; ord; icon?; notify?: NotifyMode }[];  // icon (#457) 同工作区图标; notify 没设不写 (跟上一级); 显式 default 也给
  chats: { channel; domain?; ord; title?; avatar? }[] };  // title/avatar 只在我未加入时给
```

- `workspaces` 是全部工作区; `projects` 第一项固定是私聊项目 (`j:dm`, `builtin: "dm"`, `workspace` 为空串, `role: member`, `chats` 为空, 单聊由客户端按 `dm:` 前缀归进来), 之后是我看得到的项目 (含我发起的或我能审批的待审批项目)。
- 群资料不进本帧: 群名, 头像, 已读, 提醒继续走 `chat_sync` / `chat_read`。未加入的人在 `GET /chats` 里没有这些群, 靠 `chats[].title/avatar` 显示。
- 整份: 前台 v1 连接在 `welcome` 之后收到 `{ t: "projects", full: ProjectsView }`; 每次连接 (含重连与 `resync`) 都推。安卓 `:link` 后台连接不推整份。
- 增量: `{ t: "projects", upsert?: { workspaces?, projects? }, remove?: { workspaces?, projects? }, stars? }`。项目内任何变化整条重发该项目; 失去可见性或项目被删 = `remove.projects`; 工作区被删 = `remove.workspaces`; 删群 (`DELETE /chats/{channel}`) 重发它所在的项目。只发给受影响且在线的人, 同一人约 400ms 内的变化合并成一帧。没有 `rev`, 断线后靠重连的整份对齐。

## 7. 迁移

服务端启动时跑, 各用 `ev_meta` 的键守着只跑一次; 还没有母号时不跑, 母号初始化后补跑。

- `projects_v1`: 建新手村, 现有全部账号加入, 母号为管理员; 建邀请制项目 "我的项目" (`j:mine`) 放进新手村, 成员只有母号 (管理员); 旧 `chatFolders` 里的群按出现顺序平铺进去 (单聊与 `self:*` 跳过)。
- `projects_v1` 跑过后, 启动时删掉设置里残留的 `chatFolders` (守卫键不变)。
- `room_member` 不动, 迁移后每个人看得到的群不变。
- `notify_v1`: 子号成员行与 `chat_pref` 的 `prefs.muted`, 母号群资料里的 `muted`, 为 `true` 的迁成 `notify_pref` 的 `mute`, 三处的 `muted` 字段都删掉。群资料与 `PATCH /chats` 不再有 `muted`。
- 只经项目进群的人没有 `room_member` 行, 他们的置顶落 `chat_pref (grp, uid, prefs)`; 已读照旧在已读表。

### 7.1 域并入项目 (#2426 清单, #2541 写库)

域将并入项目 (迁成项目, 或项目内标签, 由主人在 #2426 选), 导航已不画域。写库前只读出清单:

- `GET /api/v1/converge/inventory` (仅主人): 回 `{ inventory: ConvergeInventory, line, plan? }`。`inventory` 数 域, 挂在域下的群, 星标 (`k: "domain"`), 提醒目标 (`d:<域 id>`), 看板行 (`b.` 开头且有 `leadId` 的待办) 与其中能匹配议题的 (有 `topic` 或标题写 `议题#N` 且议题在), 评审件, 另有 `byDomain` 每域一行; `line` 是与 issue 验收同格式的一句。带 `?mode=project|tag` 时多给 `plan` (按这种方式迁的计划, 经切点 `migrate.domain`), 不写库; 其他 `mode` 回 400。类型 `protocol/src/v1/converge.ts`。
- 写库 (#2541, 迁成项目): 每个域建一个同名项目 (同工作区, 沿用原项目的可见性, 创建人与成员), 域里的群按原顺序搬过去, 提醒没有项目一级, 域上的提醒 (`d:<域 id>`) 下放到搬走的每个群 (群自己设过的不盖) 后删掉, 星标 `k: "domain"` 改指新项目, 最后删域。类型与纯函数 `protocol/src/v1/converge-migrate.ts` (`domainMigrationPlan` 出步骤, `rollbackOf` 出倒序反向步骤), 写库 `server/src/converge/migrate.ts`。
  - `GET /api/v1/converge/migrate` (仅主人): 回 `{ plan, line, runs }`, `plan` 是 dry-run 步骤, 回滚步骤, 数量 (`counts`: 域, 项目, 群, 提醒, 星标) 与每域一行 (`byDomain`) 及跳过的域 (`skipped`), 不写库; `runs` 是最近 5 次执行记录 (存 DO KV `converge_migrate_runs`, 不含回滚步骤正文, 只给 `undoSteps` 步数)。
  - `POST /api/v1/converge/migrate` (仅主人) `{ apply: true, steps }`: `steps` 写主人刚看到的步数, 与现在的计划不等回 409 (先刷新); 没有要迁的域 400。步骤先过切点 `migrate.domain.apply` (core 原样放行, 插件可删步或 `deny`, deny 回 409), 再逐步写; 某步失败就把已写的按倒序反向还原, 记录状态 `failed`。回 `{ run }` (`state`: `applying` / `applied` / `failed` / `rolled_back`)。
  - `POST /api/v1/converge/migrate/rollback` (仅主人): 回滚最近一次还有回滚步骤的执行 (已迁, 或写库中途实例没了; 执行前先记一条 `applying` 带整份回滚步骤), 没有 400; 回滚某步失败就停, 剩下的留在记录里可再点一次; 同一实例里迁移与回滚一次只跑一个, 撞上回 409。回滚只还原迁移写过的东西: 迁移后对新项目做的设置 (改名, 加成员) 随项目删除丢掉。
  - 两端入口: Web 我的 → 维护 → 域迁成项目, 安卓 我 → 维护 → 域迁成项目 (#2601) (切点 `ui.settings.converge`): 计划数量与每域一行, 执行 (二次确认), 最近的执行结果与回滚。脚本 `tools/converge-migrate.mjs` 走同一组接口, 默认 dry-run, `--apply` 才写, `--rollback` 回滚。

## 8. 还没定或没做

- 待审批项目给工作区管理员的铃铛卡随 #270 做; 之前客户端按 `status: "pending"` 自己数。
- 项目邀请的分享链接 (`link` / `appLink`) 与用项目邀请码注册账号。
- 子号的离线推送 (见 [chat.md](chat.md) 的 "提醒")。

# 工作区与项目接口 (v1, #259)

> 状态: 草案。模型已定, 接口路径与字段 (标 "草案" 的) 在服务端 PR 落地前还可能变; 以 `protocol/src/v1/projects.ts` 与服务端实现为准。总契约见 [v1.md](v1.md), 群本身的接口见 [chat.md](chat.md)。

## 1. 模型

层级: 工作区 → 项目 → 域 → 群。

| 层 | 是什么 | 约束 |
| --- | --- | --- |
| 工作区 | 切换弹层里目录树的根, 像文件夹 | 所有人看得到所有工作区 (只有名字); 只有系统管理员能建 |
| 新手村 | 内置默认工作区 (`builtin`) | 所有账号都在, 不能退出; `createProject` 固定为 `none`, 谁都不能在里面新建项目 (系统内置的除外) |
| 项目 | 一个项目只属于一个工作区 | 可见性 `access` 由项目管理员设置; 建的人自动是项目管理员 |
| 域 | 项目内的固定划分 | 所有人看到同样的结构; 不能嵌套 |
| 群 | 一个 `channel` | 在某个域里, 或平铺在项目下; 一个群只在一处; 没有位置的是 "未归类" |
| 私聊 | `dm:*` | 全部归内置 "私聊" 项目, 不能放进普通项目 |

- 人按所属工作区归类 (成员列表, 选人, @ 选择器按工作区分组)。一个人可以属于多个工作区, 每个工作区下各出现一次。每个账号至少属于一个工作区 (新手村)。
- 星标是个人的, 只收项目, 域, 群, 存每人 KV `projectStars:<userId>`。插件不进树, 也没有星标。
- 告警与数据消息不在树里, 走铃铛 (#270)。

## 2. 身份

从高到低:

| 身份 | 能做什么 |
| --- | --- |
| 系统管理员 (母号) | 全部工作区与项目的全部权限; 建工作区, 指定工作区管理员 |
| 工作区管理员 | 看得到并管理本工作区下所有项目 (含邀请制); 把人加进或移出本工作区; 设置 `createProject`, 审批建项目申请 |
| 项目管理员 (创建者自动是) | 邀请他人为项目管理员或成员, 踢人, 建域, 在项目里建群, 移动群, 改可见性 |
| 普通成员 | 读写项目下所有域和群 (含以后新加的) |

系统管理员与工作区管理员 "看得到" 不等于 "是成员": 不自动收推送与未读, 想收就加入。

## 3. 可见性与建项目

项目 `access`:

| 值 | 谁看得见并能进 |
| --- | --- |
| `public` | 本实例所有账号 |
| `workspace` | 属于该项目所在工作区的人 |
| `invite` | 只有被邀请的项目成员; 非成员在列表里也看不到 |

`canSee(uid, project)` = 系统管理员 ∨ 本工作区管理员 ∨ 项目成员 ∨ `access=public` ∨ (`access=workspace` ∧ uid 属于该工作区)。看得到即可读可发; 在 `public` / `workspace` 项目里点 "加入" 或发言就成为项目成员, 只有成员收推送与未读。退出项目即失去其下全部群; 项目新加的群, 成员立即可见。

工作区 `createProject` (谁能在本工作区建项目):

| 值 | 规则 |
| --- | --- |
| `anyone` (默认) | 本工作区任何成员都能建, 直接生效 |
| `approval` | 成员发起, 项目建成 `status: "pending"`, 只有发起人与工作区管理员看得到; 工作区管理员通过后才生效 |
| `admin` | 只有工作区管理员能建, 成员建返回 403 |
| `none` | 只用于新手村, 谁都不能建, 也不能改成别的值 |

## 4. 权限表

"推送" 指收提醒与未读。项目在 `access` 不同时, 非成员一列按下表的说明取值; 其它列与 `access` 无关。

| 身份 | 看见项目 | 读群 | 发言 | 管理项目 | 收推送 |
| --- | --- | --- | --- | --- | --- |
| 系统管理员 | 全部 (含 `invite`, `pending`) | 是 | 是 (发言即加入) | 是 | 只在加入后 |
| 工作区管理员 (本工作区) | 本工作区全部 (含 `invite`, `pending`) | 是 | 是 (发言即加入) | 是 (含审批, `createProject`) | 只在加入后 |
| 项目管理员 | 是 | 是 | 是 | 是 (成员, 域, 群, 可见性) | 是 |
| 项目成员 | 是 | 是 | 是 | 否 | 是 |
| 非成员, `access=public` | 是 | 是 | 是, 发言后成为成员 | 否 | 加入后 |
| 非成员, `access=workspace`, 属于本工作区 | 是 | 是 | 是, 发言后成为成员 | 否 | 加入后 |
| 非成员, `access=workspace`, 不属于本工作区 | 否 | 403 | 403 | 否 | 否 |
| 非成员, `access=invite` | 否 (列表里没有) | 403 | 403 | 否 | 否 |

建项目按工作区 `createProject`:

| 身份 | `anyone` | `approval` | `admin` | `none` (新手村) |
| --- | --- | --- | --- | --- |
| 系统管理员 | 建成 | 建成 | 建成 | 403 |
| 工作区管理员 | 建成 | 建成 | 建成 | 403 |
| 工作区成员 | 建成 | 建成 `pending` | 403 | 403 |
| 不属于该工作区 | 403 | 403 | 403 | 403 |

群内角色取 `room_member.role` 与项目角色的较高者。服务端 `RoomStore.members(grp)` / `roomsOf(uid)` 合并 `room_member` 与群所在项目的 `project_member`, 加入项目不往 `room_member` 写行。客户端不自行推算权限, 一律以服务端下发为准。

## 5. 接口 (草案)

路径都在 `/api/v1` 下。

### 5.1 工作区

- `GET /workspaces` → `{ workspaces: [Workspace] }`: 全部工作区, 非成员只拿到名字。
- `POST /workspaces` (系统管理员) `{ name, createProject? }` → `{ workspace }`。
- `PATCH /workspaces/{id}` `{ name?, createProject? }`: 改名只有系统管理员; 改 `createProject` 系统管理员或本工作区管理员; 新手村改 `createProject` 返回 403。
- `DELETE /workspaces/{id}` (系统管理员): 新手村不能删 (草案)。
- `GET /workspaces/{id}/members` → `{ members: [{ id, role, joined }] }` (系统管理员, 本工作区管理员)。
- `PUT /workspaces/{id}/members` `{ user, role }` 加人或改角色, `DELETE /workspaces/{id}/members` `{ user }` 移出 (系统管理员, 本工作区管理员; 只有系统管理员能设工作区管理员; 新手村不能移出)。

`Workspace` (草案): `{ id, name, createProject: "anyone" | "approval" | "admin" | "none", builtin, role? }`, `role` 是我在其中的身份, 不在其中时没有。

### 5.2 项目

- `GET /projects` → `{ projects: [ProjectView] }`: 我看得到的项目, 带 `joined` 与 `role`。
- `POST /projects` `{ workspace, name, access? }` → `{ project }`: 按工作区 `createProject` 判定 (见第 4 节), `approval` 时建成 `pending`。`access` 默认 `workspace` (草案)。
- `POST /projects/{id}/approve` (工作区管理员): 通过; 对 `pending` 项目 `DELETE /projects/{id}` 即驳回。
- `PATCH /projects/{id}` `{ name?, access?, ord? }` (项目管理员以上); `DELETE /projects/{id}` (项目管理员以上)。
- `POST /projects/{id}/join`: 看得到的人加入为成员; `invite` 项目只能经邀请。
- `POST /projects/{id}/invites` `{ ttlHours?, maxUses? }` (项目管理员) → `{ code, link, appLink, expires, maxUses }`, 形状同群邀请 (草案)。
- `GET /projects/{id}/members` (看得到项目的人); `POST /projects/{id}/members` `{ user, role }` 拉人, `PATCH /projects/{id}/members/{uid}` `{ role }`, `DELETE /projects/{id}/members/{uid}` 踢人或退出 (项目管理员; 删自己就是退出)。

`ProjectView` 的展示字段 (排序, 图标或颜色, 未读与 @ 汇总, 待审批数, 空态信息) 由前端在协议 PR 里定, 本文不列。

### 5.3 域与群位置

- `POST /projects/{id}/domains` `{ name }` → `{ domain }`; `PATCH /projects/{id}/domains/{did}` `{ name?, ord? }`; `DELETE /projects/{id}/domains/{did}`: 域里的群回到项目下平铺 (草案)。都要项目管理员。
- `PUT /chats/{channel}/place` `{ project, domain?, ord? }` (项目管理员): 群放进项目或其中的域; `domain` 必须属于 `project`; `dm:` 群返回 400。群在项目之间移动时源项目与目标项目都要是管理员 (草案)。
- `POST /chats` 加可选 `project` / `domain`: 项目管理员可以直接在项目里建群; 不带项目时仍只有系统管理员能建。

### 5.4 邀请账号

- `POST /invites` 加 `workspaces: string[]`: 新账号属于哪些工作区, 新手村总是包含, 不用传; 不传就是只在新手村。
- 群邀请码 `hxr_` 注册新账号时, 归入该群所在项目的工作区; 群未归类时由发码人指定 (草案)。

### 5.5 提醒偏好

- `PUT /me/notify` `{ target, mode }` (草案): `target` 是群 channel 或 `d:<域 id>`, `mode` 为 `mute` | `all` | `default`。规则见 [chat.md](chat.md) 的 "提醒"。

## 6. 下发

长连接 `projects` 帧按人计算: 全部工作区 (只名字) + 我看得到的项目 (带 `joined`, `role`) 及其域与群位置。变化只推给受影响的人。帧形状随协议 PR 定, 见 [stream.md](stream.md)。

## 7. 迁移

- 建内置工作区 "新手村" (`createProject: none`), 现有全部账号加入, 母号为管理员; 新账号注册时自动加入。
- 系统在新手村建邀请制项目 "我的项目", 成员只有母号; 旧 `chatFolders` 里的群平铺进去, 之后删除 `chatFolders`。
- `room_member` 不动, 迁移后每个人看得到的群不变。现有群资料的 `muted` 迁入 `notify_pref`。

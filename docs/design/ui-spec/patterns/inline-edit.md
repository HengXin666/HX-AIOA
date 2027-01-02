# 就地编辑与表单 (inline-edit, #535 #536)

改名字, 改单个字段 (群名, 群公告, 项目 / 工作区 / 域名, 标签名, 文件名, 账号 / 分组 / 接入名) 都按这里做。

## 一条规则

名字在哪里显示, 就在哪里改: 点名字 (或菜单里的 "重命名" / F2) 原地变成输入框, 不弹对话框, 不绕去设置页。新建时还没有名字可点, 才用一个取名对话框。

## 一个件

| | Web (`client/web/src/ui/kit/inline-edit.tsx`) | 安卓 (HX-UI-KT `KitInlineEdit.kt`) |
| --- | --- | --- |
| 改名 / 改字段 | `KitInlineEdit` | `KitInlineEdit` |
| 新建取名 | `KitNameDialog` | `KitNameDialog` (套 `TextDialog`) |
| 提交规则 | `inlineCommit` (`inline-edit-model.ts`) | `inlineCommit` |

`KitInlineEdit` 参数 (两端同名):

- `value`, `onSave(v)`: onSave 抛错 = 保存失败, 留在输入框里显示原因。
- `editing` + `onEditingChange`: 受控, 给菜单 "重命名" / F2 / 长按菜单打开; 不给就自己管。
- `open`: 怎么进入编辑。`click` (默认, 点名字) / `dblclick` (Web) / `none` (行本身点了要跳转, 如会话行, 树行, 标签页, 只能从菜单进)。安卓是 `InlineOpen.Tap` / `None`。
- `validate(v)`: 返回错误文案就留在编辑里, 如文件名不能含 `/`。
- `multiline` (安卓 `singleLine = false`) 与 `allowEmpty`: 群公告这类可多行, 可清空的字段。
- `placeholder`, `label`, `maxLength` (默认 80), `disabled` / `enabled` (没有权限时只显示)。

`KitNameDialog` 另有 `description` (框里一行说明, 如 "建在 X 下"); 安卓多一个 `initial` (建议的默认名, 如新建 home 库)。

## 同一套行为

- 进入: 输入框拿到焦点并全选。
- 保存: Enter (多行是 Ctrl/⌘+Enter), 失焦, 安卓再加完成键与行尾 ✓。
- 取消: Esc; 去掉首尾空白后没变, 或为空 (除非 `allowEmpty`) 都算取消, 不发请求。
- 失败: 校验不过或服务端报错, 原因写在输入框下, 留在编辑态; 不再弹 toast 代替。保存类字段 (群名, 群公告) 用乐观保存 (Web `optimistic`, 安卓状态层先改本地): 先显示新值, 失败退回旧值并 toast 原因 + "重试" ([feedback.md](feedback.md))。
- 在链接行 / 树行里: 输入框的点击, 按键不往外冒, 不触发跳转与树的打字跳转。
- 安卓: 设置页的值行 (`KitRow` 显示当前值) 点了原地换成 `KitInlineEdit`, 行标题变成输入框的标签。

## 主流做法

- 飞书 / Slack: 群名, 频道名, 文档标题点了就地改, 失焦即存。
- Telegram: 资料页字段原地变输入框, 右上 ✓ 保存。
- 微信: 群聊名称, 群公告在群信息里点那一行改; 不从列表长按改名。安卓长按 "重命名" 因此直达群资料并让名字行进编辑态 (`ChatGroups.editName`)。
- VS Code / Finder: 树里 F2 或菜单 "重命名" 就地改, Enter 存, Esc 撤。

## 守卫

`pnpm run check:kit` 跑 `tools/check-inline-edit.ts`: 页面里自写 `NameDialog` / `RenameDialog` / `TextAsk` 这类名字对话框, 或弹 "改名" / "重命名" 对话框都报错; `LEGACY` 表已清空, 只减不增。

## 迁移状态

Web:

- [x] Agent GUI 左栏树改名 (`SessionTree`, F2 / 菜单)
- [x] 终端标签页双击改名 (`TabStrip`), 终端文件树改名 (`FileTree`); 新建文件夹 -> `KitNameDialog`
- [x] 项目名, 工作区名, 域名 (项目设置); 新建域 / 工作区 / 凭码加入 -> `KitNameDialog`, 删掉 `project/parts` 的 `NameDialog`
- [x] 群名: 消息列表与侧栏 "最近" 的菜单 "重命名" 在行上就地改; 群资料页群名与群公告 (删掉自写的铅笔 + 保存表单)
- [x] 标签管理里改标签名; 新建群 / 标签 -> `KitNameDialog`, 删掉 `chat-list/dialogs` 的 `NameDialog`
- [x] 云 Agent 账号名, 分组名, 接入名; 新建分组 / 项目对话 -> `KitNameDialog`, 删掉 `cloudagent/TextDialog`
- [x] 网盘改名 (表格与格子); 新建目录 -> `KitNameDialog`, 删掉 `drive` 的 `NameDialog`
- [x] Issue 存视图取名 (`SavedViews`)
- [x] 发送者 名字 + 头像 编辑表 (`chat/SenderEdit.tsx`, 名字在资料头上就地改), Agent 接入表单的名字 (`chat/access/AgentBasics.tsx`, 删掉自写的停手自动保存输入框)

安卓:

- [x] 项目名, 工作区名, 域名 (设置页值行原地改, 删掉对应 `TextDialog`)
- [x] 群名 / 备注名 (群资料 `GiEdit`); 长按 "重命名" 直达群资料, 删掉 `GsDialogs.RenameDialog` 与 `ChatGroupList.NameDialog`; 新建群 / 标签 -> `KitNameDialog`
- [x] 云 Agent 账号 / 分组改名: 长按菜单 "改名" 让列表那一行就地改 (`CaAccountList` 的 `CaRename`); 网关改名: 管理接入里点名字或铅笔就地改 (`CloudAgentManage`); 新建分组 / 项目对话 -> `KitNameDialog`, 删掉 `CloudAgentParts.TextAsk`
- [x] 网盘改名 (列表行与格子就地改, `drive/DriveParts` 的 `NodeRename`), 终端文件改名 (`term/TermFiles` 行内); 新建文件夹 / 新建 home 库 -> `KitNameDialog` (带说明与默认名), 删掉 `hxoa/HxoaWorkspace.InputDialog`
- [x] 群公告 (全文在行的次行, 群主 / 管理员点了多行就地改, 删掉 `GsDialogs.NoticeDialog`), 发送者改名 (`chat/Senders` 名字行), 外接令牌过滤器名 (`ctx/CtxFilters` 名称行, 改的是草稿, 页头保存)

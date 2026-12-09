# 弹窗, 抽屉与返回关闭 (#535 #536)

什么时候读: 要开一个叠在页面上的东西 (对话框, 侧边抽屉, 底部弹层, 整页叠加), 或者改它怎么关, 怎么回到上一页。二次确认另见 confirm 模式, 菜单另见右键菜单模式。

## 一条规则

叠加层只用一个件 `KitOverlay`, 关法处处一样: 右上 X, 点遮罩, Esc (Web), 安卓返回键, 底部 取消, 五条路都关, 关了回到打开它的那一页原处。唯一例外是误触代价高的流程, 用 `xOnly` 只剩 X; 目前只有 #534 接入 Agent 大模态 (Web `chat/connect/AgentConnect.tsx`, 安卓群资料子页 `AgentConnectPage`, 返回键也不关)。新加例外先改本文件。

## 件

| | Web `KitOverlay` (`client/web/src/ui/kit/overlay.tsx`) | 安卓 `KitOverlay` (`kit/KitOverlay.kt`) |
| --- | --- | --- |
| 打开 / 关 | `open`, `onClose` | 调用处 `if (open)`, `onClose` (先放退场动画) |
| 形态 | `kind`: `dialog` 居中 (默认) / `drawer` 右侧抽屉 | `kind`: `Dialog` 居中琉璃卡 / `Sheet` 底部弹层 (手机上的抽屉) |
| 宽度 | `size`: `sm` 单字段 / `md` 默认 / `lg` 编辑器, 列表 / `full` 看图, 预览 | 跟屏宽, 不给 |
| 头 | `title` 必填, `description` 可选 (一句后果或说明) | 内容自排 (`SheetHeader` / `Text`) |
| 底 | `action` = 取消 (ghost, 左) + 主按钮 (右, `danger` 变红); 有 `onSubmit` 时整块是表单, 回车提交; 特殊底部才给 `footer` | 内容里放 `HxButton` |
| 例外 | `xOnly` | `xOnly` (返回键, 遮罩不关) |

- 页面不直接引 HX-UI `Dialog` / `Sheet` / `Drawer`, 安卓页面不直接用 compose `Dialog` 与 `GlassDialog`。
- 不自定宽度类名, 不藏 X, 不在弹窗里再开第二层弹窗 (要选东西用菜单或页内切换)。
- Web 只做电脑宽度: 不写 `narrow ? "bottom" : "right"` 这类手机分支 (终端页除外)。
- 整页叠加 (周报, 终端, 看图) 一律左上返回或右上 X + 返回键关, 不改外壳导航状态; 迁到 KitOverlay 的整页形态是下一期。

## 主流做法

- 微信 / Telegram: 弹层点空白或下滑就关, 安卓返回键先关最上层; 只有付款, 授权这类才必须点按钮。
- 飞书 / Slack (桌面): 对话框右上 X + Esc + 点遮罩, 底部 取消 在左, 主按钮在右, 回车提交。
- 同一个功能只有一条进入路径, 同一种弹窗同宽同位置。

## 迁移状态

守卫 `tools/check-overlays.ts` (在 `pnpm run check:kit` 里): 页面直接引 Dialog / Sheet 报错, 存量在 `LEGACY` 里 (`迁移中 #535`), 只减不增。

- [x] Web: 改密码票据 `term/TicketDialog.tsx`, 云 Agent 改名 `cloudagent/TextDialog.tsx`, 快捷键 `agent/gui/Keys.tsx`, 合并转发 `chat/BundleView.tsx`, 接入 Agent `chat/connect/AgentConnect.tsx` (xOnly)
- [x] 安卓: 订阅标签 `feed/FeedTagsEditor.kt`
- [ ] Web 剩 38 个文件: 对话框 (项目, 网盘, 插件, 探针, 待办, Agent GUI), 抽屉 (`Inspector`, `EventSheet`, `Favorites`, `TodoSheet`, `ClientGuide`, `CloudAgentSpace` 有手机分支要删), 看图 (`ImageViewer`, `MessageParts`, `drive/Preview` 等 image 模式的 KitImageViewer), 选人选图 (picker 模式)
- [ ] Web `chat/AgentPage.tsx` 也只能点 X 关, 不在例外里, 迁移时放开
- [ ] 安卓剩 14 个文件: 13 个整页 `Dialog(... decorFitsSystemWindows = false)` (加 KitOverlay 整页形态后迁), `agents/AgentAccessUi.kt` 的 GlassDialog
- [ ] 安卓 `Sheet` / `ActionSheet` / `AlertDialog` 直接调用 (约 70 处) 换成 `KitOverlay(kind = Sheet / Dialog)`, 迁完收进守卫

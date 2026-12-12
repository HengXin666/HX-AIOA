# 确认与危险操作 (confirm)

什么时候读: 要弹二次确认, 或做删除, 退出, 移出, 吊销, 清空, 解散, 卸载, 放弃修改这类操作。

## 规则

一种操作一个确认框, 两端同一个件 `KitConfirm`, 同一种写法:

1. 只在不能撤销, 或会让人 / Agent 失去访问时确认。能撤销的 (移到回收站, 取消置顶, 标已读) 直接做, 不弹框。
2. 标题 = `动词 对象?`, 对象用用户认得的名字: `删除群 "产品组"?` `移出 小明?` `吊销 Codex?`。不写 "确认执行?" "确定吗?"。
3. 说明只写后果一句: 会丢什么, 谁受影响, 能不能恢复 (`不能恢复。` 放句末)。不复述标题。
4. 按钮两个: 左 `取消` (文字固定), 右是标题里的同一个动词 (`删除` / `退出` / `移出`), 不写 `确定` / `确认` / `OK`。
5. 危险 (`danger`) 时右键是 destructive 红色; 其他确认 (开始迁移, 合并, 恢复默认) 用主色。红色只在确认键上, 不在标题与说明。
6. 删整个群 / 项目 / 工作区这类最重的操作, 再要求输入名字 (`confirmText`, 仅 Web; 安卓待补)。
7. 提交中两个键停用, 确认键转圈; 失败留在框里显示原因, 可重试; 成功自动关。不另弹 toast 报错。
8. 入口: 菜单项 / 设置底部危险行用红字, 点了才弹框; 行内不常驻红色按钮, 例外是群里的 Agent 里自己接入的令牌行尾 "结束" (#600, 两端 destructive 小按钮, 仍先弹框)。插件界面行的常显动作 (`pin`, #612) 里的删除是中性小按钮, 红色只在确认键上; 插件动作的 `confirm` 写成 "动词 对象? 后果", 两端按协议 `confirmParts` 拆成标题与说明。

## 件

| | Web | 安卓 |
| --- | --- | --- |
| 名字 | `KitConfirm` (`client/web/src/ui/kit/confirm.tsx`) | `KitConfirm` (`kit/KitConfirm.kt`) |
| 打开 | `trigger` (按钮) 或 `open` + `onOpenChange` | `open` + `onDismiss` |
| 标题 / 说明 | `title` / `description` (可放勾选等少量节点) | `title` / `description` |
| 动词 | `action` (必填) | `action` (必填) |
| 危险 | `danger` | `danger` |
| 输名字确认 | `confirmText` | 无 |
| 提交 | `onConfirm` 返回 Promise, 抛错留在框里 | `onConfirm` 挂起函数, 抛错留在框里 |

底层是 HX-UI `ConfirmDialog` (Web 直接包一层, 安卓按它的行为与琉璃对话框卡实现)。画廊与截图用安卓 `KitConfirmPreview`。

不许: `window.confirm()`, 直接引 `@hx/ui/ui/confirm-dialog`, 用 `Dialog` / `AlertDialog` 自拼带红色确认键的框, 改 `取消` 的文字。`pnpm run check:kit` 里的 `tools/check-confirm.ts` 守, 存量只减不增 (`ALLOW`, 注释 `迁移中 #535`)。

## 主流 IM 怎么做

- 微信: 群信息底部红字 "删除并退出" / "解散群聊", 点了弹框, 标题写后果, 红色动词键。
- Telegram: `Delete chat?` / `Leave group?`, 说明一句, 右侧红色动词键 (Delete / Leave), 删消息时框里带 "同时为对方删除" 勾选。
- Slack: `Leave #channel?` 模态, 取消在左, 红色 `Leave` 在右。
- 飞书: 退出群组 / 解散群组同样是 "动词 对象" 标题 + 红色动词键。

共同点: 动词标题, 一句后果, 取消在左, 同一个动词红色在右, 能撤销的不问。

## 迁移状态

- [x] Web: HX-UI `ConfirmDialog` 直接引用 47 处 → `KitConfirm`
- [x] Web: `confirm()` 3 处 (Agent 实例, 已配对设备, 快捷键恢复默认) → `KitConfirm`
- [x] Web: 消息列表自拼 `Confirm` (删除群, 退出群) → `KitConfirm`, 删掉副本
- [x] Web: 回收站 "彻底删除" 原来不确认 → `KitConfirm`
- [x] 安卓: `ConfirmDialog` + `ConfirmTone` 改名 `KitConfirm` + `danger`, 调用 26 处
- [x] 安卓: `AlertDialog` 自拼确认 18 处 (含群信息 `Confirm` 副本) → `KitConfirm`
- [x] Web `agent/gui/Rewind.tsx`: 还原前列出会改的文件放进 `KitConfirm` 的说明, 自拼 Dialog 删掉; `ALLOW` 清空
- [ ] 安卓网盘删除是 "移到回收站", 按规则 1 不该弹框 (Web 已不弹); 安卓回收站 "彻底删除" 还没确认
- [ ] 安卓 `KitConfirm` 补 `confirmText` (解散群, 删项目要输名字, Web 已有)
- [ ] 同一个群操作两端措辞统一: 列表菜单 "删除群" 与群信息 "解散群聊"
- [ ] 邀请码展示 (Web 项目邀请码, 安卓成员 / 项目邀请) 借用 `KitConfirm` 当 "复制" 框, 不是确认, 应换成展示用的件

# 反馈与复制分享 (feedback)

什么时候读: 做完一个操作要告诉用户结果 (成功, 失败, 可撤销), 或要放一个复制 / 分享入口 (消息, 链接, 邀请码, 验证码, 命令, 接入语)。

## 规则

一种反馈一个件, 两端同名同参:

1. 成功: `kitToast` 轻量提示, 底部居中, 2 秒自动消失, 一句话 ("已保存" "已复制"), 不带按钮。
2. 失败: toast 写原因并带 "重试" (`retry`); 带按钮的 toast 停 5 秒。
3. 可撤销的操作 (删除消息, 移出成员): 成功 toast 带 "撤销" (`undo`), 不弹确认框 (见 [confirm.md](confirm.md))。
4. 表单字段的错 (空名字, 文件名含 /) 写在字段下方, 不弹 toast; 确认框里的失败留在框里 (KitConfirm)。
5. 保存类操作乐观更新: 先显示新值, 失败退回旧值并 toast 原因 + "重试"; 与头像规范 ([image.md](image.md)) 一致。
6. 复制: 统一 `KitCopy` 按钮 (图标 + 可选文字), 点了图标变对勾, 文字变 "已复制" 1.5 秒后复原; 反馈只这一处, 不另弹 toast (#572: 主流 IM 只给一处); 复制失败仍 toast 原因。
7. 长文本 (命令, 链接, 接入语, 密钥): 只读等宽框 + 右侧复制按钮 (`KitCopy field`), 与 Agent 接入弹窗的一行命令同一个样子; 复制后按钮变 "已复制", 框上流光扫过一次 (`KitGlow` once, 见 [glow.md](glow.md)), 边框不换成功色, 同样不弹 toast。
8. 菜单项里的复制 (消息右键 "复制", 复制群号 / 路径): 用 `kitCopy(文本, 提示)`, 菜单一点就收起, 没有按钮可变, 所以由它 toast "已复制" (或带对象的 "邀请码已复制")。
9. 分享: 安卓走系统分享面板, Web 优先 `navigator.share` (`kitShare`), 不支持时退回复制。
10. 不在按钮旁写一行字当反馈, 不让复制没有反馈, 不改业务文案。

## 件

| | Web (`client/web/src/ui/kit/feedback.tsx`) | 安卓 (`kit/KitFeedback.kt`) |
| --- | --- | --- |
| 提示 | `kitToast(文本)` / `.success` / `.error(原因, { retry })` / `.success(文本, { undo })` | `kitToast(文本, error, long, retry, undo)`; 页面里 `rememberKitToast()` 的 `success` / `error` |
| 根上 | `<KitToaster />` (`App.tsx`, 截图 harness) | `KitToastHost()` (`WallpaperHost` 里) |
| 复制按钮 | `<KitCopy value label? />` | `KitCopy(value, label = "")` |
| 长文本复制 | `<KitCopy field value title? multiline? masked? />` | `KitCopy(value, field = true, multiline = true)` |
| 菜单项复制 | `kitCopy(文本, 提示)` | `rememberKitCopy()(文本, 提示)`; Compose 外 `clipCopy(context, 文本, 提示)` (`app/.../ui/Clip.kt`) |
| 分享 | `kitShare({ title, text, url })` | 系统分享 `Intent.ACTION_SEND` |
| 乐观保存 | `KitInlineEdit optimistic` | 状态层先改本地, 失败退回 + `kitToast(.., error = true, retry)` (如 `ChatDirectory.patch`) |

数字与文案两端同值: 2 秒 (`TOAST_MS` / `KIT_TOAST_MS`), 带按钮 5 秒, 对勾与 "已复制" 1.5 秒, "已复制" "重试" "撤销" "保存失败" (Web `feedback-const.ts`)。
安卓的复制要标敏感 (含密钥的接入语) 时给 `KitCopy(write = { clipWrite(context, it, sensitive = true) })`, 反馈不变。

不许: 页面直接调 `navigator.clipboard.writeText` / `execCommand("copy")`, 直接引 `sonner` / `@hx/ui/ui/sonner` / `@hx/ui/ui/copy-field`; 安卓直接 `setPrimaryClip` / `LocalClipboardManager.current`, 系统 `Toast`, 自己画提示胶囊。

## 守卫

`pnpm run check:kit` 跑 `tools/check-feedback.ts` (`--self-test` 先自测规则): 上面 "不许" 的写法报错; 还没迁的旧位置进文件里的 `LEGACY` 表 (注释 `迁移中 #535`), 只准减不准增。实现本身 (Web `ui/kit/feedback.tsx`, 安卓 `kit/KitFeedback.kt` 与 `ui/Clip.kt`) 不算。

## 主流 IM 怎么做

- 微信: 复制消息后屏幕上一个 "已复制" 小提示, 无按钮, 一会儿消失。
- Telegram: 底部一条 "Link copied to clipboard"; 删除消息 / 清空聊天底部带 Undo 与倒计时。
- Slack: 复制链接后按钮短暂变成 "Copied" 对勾; 发送失败给 Retry。
- 飞书: 顶部 / 底部轻提示 "复制成功", 失败写原因。

共同点: 一句话, 自动消失, 可撤销的才给撤销, 失败给原因与重试, 复制有对勾。

## 迁移状态

盘点表见 #549 评论 (改之前: Web 24 个文件直接写剪贴板, 7 个文件用 `CopyField`, 116 个文件直接引 sonner; 安卓 25 个文件写剪贴板, 39 个文件 51 处 `Capsule.show`, 聊天室自带一套 toast)。

- [x] Web: 123 个文件的 sonner `toast` → `kitToast` (codemod), 根上 `Toaster` → `KitToaster` (底部居中, 2 秒)
- [x] Web: 24 个文件的 `navigator.clipboard` → `kitCopy`; 7 个文件的 `CopyField` → `KitCopy field`; 提示词页自拼复制钮 → `KitCopy`
- [x] Web: 群名 / 群公告就地改 → 乐观保存, 失败回滚 + toast 原因与重试
- [x] 安卓: `Capsule` 删除, 51 处 → `kitToast`; 聊天室 `ChatToast` 删除, 并进 `KitToastHost`
- [x] 安卓: 25 个文件的写剪贴板 → `KitCopy` / `rememberKitCopy` / `clipCopy`; Agent 接入一行命令 → `KitCopy field` (仍标敏感)
- [x] 安卓: 群资料改名失败 → 回滚 + toast 原因与重试 (原来是页面一行字且不回滚)
- 白名单剩余: 0 处
- [ ] 可撤销 toast (`undo`) 还没有调用方: 删除消息 / 移出成员目前走确认框或直接做, 改成 "做了 + 撤销" 需要服务端支持恢复, 另开 issue
- [ ] Web 页面里其余 "按钮旁一行字" 的成功提示 (如设置保存后无反馈) 按页迁, 改到时当场换成 `kitToast`

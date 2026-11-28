# 90 Evidence: Agent GUI Web 工作台对齐 t3code (#126)

## 命令

- `npm run typecheck`: protocol, server, web 全过 (退出码 0)。
- `npm run build -w client/web`: 通过, gui 包 148 KB (gzip 48 KB); 600 KB 主包警告是原有的。
- `BASE=origin/main npm run check:plugins`: 合入最新 main 后再跑, 结果见提交说明。

## 截图 (vite dev + `?agmock` 模拟主机, 暗色)

- 电脑 1440: [新会话](shots/1-new.png), [会话 (HX-UI Agent 组件)](shots/2-session.png), [命令面板](shots/3-palette.png), [@ 文件 + 置顶分组](shots/5-mention.png)。
- 手机 390: [会话页](shots/8-mobile.png), [左栏抽屉](shots/9-mobile-sheet.png)。
- 脚本走了: Ctrl+K 开面板 (全局面板没有同时弹出), Ctrl+/ 快捷键一览, Ctrl+Shift+P 置顶, 输入 `@` 列出工作目录, Ctrl+S 暂存, Ctrl+B 收左栏; 页面无报错。

## 第三轮: 照 HX-UI conversation 示例重做, 与外壳对齐 (2026-11-29)

主人打回: 第二轮只拿了 HX-UI 零件自己拼, 没用 `#/ui/conversation` 的成品组合; 内层左栏与顶栏和外壳的侧栏, 顶栏, 主题对不上。

### 参照

- HX-UI 文档站 (本机 5300) `#/ui/conversation` 与整页 `#/ui/conversation/full`, 源码 `site/src/docs/entries/agent/conversation-page.tsx` (MainChat 底部输入区, 顶栏 Tabs, 轨迹 / 上下文视图, 手机 sheet 写法)。
- 外壳: `ui/Shell.tsx` (`SidebarProvider` + inset 侧栏 + `SidebarInset` + `TopBar` h-12), 未改动。
- HX-UI 缺口已提: https://github.com/HengXin666/HX-UI/issues/69 (`COMPOSER_CHIP` 未导出, 缺 `ComposerChip` / `ComposerInput`)。

### 命令 (合入 origin/main 之后的工作树)

- `npm run typecheck`: 退出码 0 (protocol, server, web)。
- `(cd server && npm test)`: 333 通过, 0 失败。
- `(cd cli && npm test)`: 23 通过, 0 失败。
- `BASE=origin/main npm run check:plugins`: 退出码 0。
- `npm run build -w client/web`: 通过; gui 包 346.6 KB (gzip 112 KB), 多出来的是轨迹与上下文视图; 600 KB 主包警告是原有的。

### 截图 (vite dev `?agmock`, 现在套着与线上相同的外壳, ink 皮肤)

- 参照: [HX-UI 示例 1440 暗](shots/r3-hxui-demo-1440d.png), [HX-UI 示例 390 暗](shots/r3-hxui-demo-390d.png); 改前: [会话 1440 暗](shots/r3-before-sess-1440d.png)。
- 1440 暗: [新会话](shots/r3-new-1440d.png), [会话](shots/r3-sess-1440d.png), [运行中 + 工具调用 + 审批卡](shots/r3-run-1440d.png), [轨迹视图](shots/r3-traj-1440d.png), [右栏 (盖在对话上)](shots/r3-right-1440d.png)。
- 1680 暗: [右栏并排停靠](shots/r3-right-1680d.png)。
- 1440 亮: [新会话](shots/r3-new-1440l.png), [会话](shots/r3-sess-1440l.png)。
- 390 暗: [会话](shots/r3-sess-390d.png)。
- 所有截图页面无报错。会话列表顶行, 会话顶栏, 右栏顶栏的底线都在同一条 y 上; 会话列表与对话区同为 `bg-background` (ink 暗色 #000), 外壳侧栏 #0d0d0d, 只用默认 `border` 分隔。

### 还没做到的

- 审批卡 (`WorkPermCard`) 与登录卡仍是本项目自己的卡片, 没换成 HX-UI 工具调用里的 `ApprovalBar` (那个绑在单个工具调用上, 我们的审批来自 ACP `session/request_permission` 与 Hub 收件箱)。
- 运行中的实时 tok/s 只在探针发 `stats.tps` 时有; 模拟主机不发, 截图里是 0。
- 新会话页的目录 / 模型 / 权限模式输入是去边框的 `Input`, 等 HX-UI#69。

## 第四轮 (2026-11-29): 底色与外壳统一, t3code 对等第一批

### 底色
- 原因: 外壳用 HX-UI `Sidebar variant="inset"`, 外框是 `--sidebar` (ink 暗色 #0d0d0d), 内容区卡片是 `--background` (ink 暗色 #000), Agent 页整块落在纯黑卡片里, 贴着灰框。
- 做法: `core/constants.ts` 新增 `SHELL_INSET` = `[--background:var(--sidebar)] md:peer-data-[variant=inset]:border`, 加在 `Shell.tsx` 与 dev 外壳的 `SidebarInset` 上。HX-UI 主题是 `@theme inline`, `bg-background` 直接读 `var(--background)`, 所以内容区里所有用 background 的地方 (Agent 会话列表, 对话区, 右栏, 顶栏, HX-UI 会话组件的渐隐) 都变成与侧栏同一底色; 卡片 / 输入框 / 用户气泡仍用 `card` / `muted` 浮起; 内容区保留圆角加默认边框。总览, 消息等页同样受益。已告知 oa_1 (外壳认领人)。
- 截图: [会话 1440 暗](shots/r4-sess-1440d.png), [新会话 1440 暗](shots/r4-new-1440d.png), [会话 1440 亮](shots/r4-sess-1440l.png), [git 菜单](shots/r4-git-1440d.png), [终端抽屉](shots/r4-term-1440d.png), [HX-UI 示例全屏](shots/r4-hxui-full-1440d.png)。

### t3code 对等第一批
- 会话顶栏 `GitActions`: 分支 + 改动, 查看改动, 终端; 提交 / 推送 / 建 PR / 在编辑器打开禁用并写明缺的探针接口。
- `mod+j` 终端抽屉 `Terminal.tsx`: 探针无 PTY, 用 HX-UI `Empty` 写明要补的 `term/*`。
- 对等矩阵见 `docs/design/agent-gui-t3code.md` 第 3 节。

### 验证
- npm run typecheck 通过; server 测试 pass 333 fail 0; cli 测试 pass 23 fail 0; check:plugins 通过; npm run build -w client/web 通过。
- 部署: Phase A run 46180785829 success, version.json {"web":143,"sha":"3fddbef"}。

### 还没做到的
- 审批卡仍是自己的 `WorkPermCard`: HX-UI `ApprovalBar` 绑在单个工具调用 (`ToolViewProps`) 上, 要把 ACP `session/request_permission` 映射成工具调用的审批态才能换, 下一轮做。
- 外壳顶栏与 Agent 会话顶栏是两条 48px, t3code 只有一条; 外壳 `TopBar` 有 `extra` 槽但 `Shell.tsx` 未开放给栏, 需与 oa_1 商量。

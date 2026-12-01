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

## 第五轮 (2026-11-29): 左栏文件夹树 (一项做满)

### 做了什么
- 左栏会话区换成文件夹树 (`SidebarTree.tsx` + `SessionTree.tsx` + `TreeMenu.tsx`, 逻辑 `agentgui/tree-model.ts`, 存储 `agentgui/tree.ts`): 项目按 cwd 自动成组, 自建文件夹多级嵌套, 会话与文件夹都能拖放移动 / 排序, 文件夹能拖进文件夹; 右键 / 手机长按 / ContextMenu 键 / Shift+F10 / 行尾 ··· 同一个菜单; F2 就地改名, Del 删除 (先确认), Alt+上下 同级挪动, "移动到" 子菜单。
- 结构存账号设置 `agTree:<主机>`: protocol `agent-tree.ts` 校验, 服务端 `config.ts` 只存规整后的值, 别的设备经 `settings` 帧同步。
- 新会话从文件夹里开: 建好后自动挂进那个文件夹。
- HX-UI 缺 ContextMenu 与 Tree 拖放 / 行级钩子 / 就地改名: HengXin666/HX-UI#72。

### 截图 (dev `?agmock`, 页面无报错)
- [文件夹树 1440 暗](shots/r5-tree-dark.png), [会话右键菜单 1440 暗](shots/r5-menu-dark.png), [键盘 Shift+F10 菜单](shots/r5-kbdmenu-dark.png)
- [拖动中 (放进 "本周") 1440 暗](shots/r5-drag-dark.png), [拖动中 1440 亮](shots/r5-drag-light.png), [文件夹右键菜单 1440 亮](shots/r5-foldermenu-light.png), [删除文件夹确认](shots/r5-confirm-dark.png)
- [手机 390 暗 左栏](shots/r5-mobile-tree.png), [手机长按菜单](shots/r5-mobile-menu.png)

### 交互自测 (playwright, 真实鼠标 / 键盘 / 触摸)
- 右键会话: 菜单 10 项 (新会话 / 置顶 / 归档 / 重命名 / 标为已读 / 移动到 / 复制 / 恢复 / 结束 / 删除)。
- 空白处右键 -> 新建文件夹 -> 就地输入 "常用" Enter: 出现在顶层第一位。
- 鼠标拖 "整理周报" 进 "常用", 拖项目 "HX-UI" 进 "常用": 层级 1/2/3 正确, 空项目 "notes" 隐藏。
- Alt+下 下移一格, F2 改名后焦点回到该行, Shift+F10 打开菜单。
- 刷新后结构不变 (本地缓存; 线上走账号设置)。
- 触屏长按 500 ms 打开同一菜单。

### 验证
- `npm run typecheck` 通过; server 测试 pass 342 fail 0 (新增 `server/test/agent-tree.test.ts` 3 项); cli 测试 pass 23 fail 0; `BASE=origin/main npm run check:plugins` 通过; `npm run build -w client/web` 通过; `node --import tsx client/web/src/agentgui/tree.check.ts` 15 项通过。

## 第五轮第 2 项 (2026-11-29): 探针 git 与终端, 顶栏 git 菜单与终端抽屉接通

### 做了什么
- 探针: `tools/probe-agent-git.mjs` (`git/branches`, `git/checkout`, `git/commit`, `git/push`, `git/pull`, `git/pr` 走 gh, `editor/open`), `tools/probe-agent-term.mjs` (工作台终端复用 `probe-term.mjs` PTY, 开在会话 cwd, 只回给开它的直连, 断开即关, 主机 `AIOA_SHELL=1` 才开); `git/status` 加 upstream / ahead / behind; ready 帧带 `caps` ({git, term})。
- 协议: `protocol/src/v1/agent-gui.ts` 加 `AgCaps`, `AgTermFrame`, `AgTermExit`, git 结果类型与新 hx 方法。
- 安装: `server/public/install.sh` 的 Agent 文件清单补上 `probe-agent-git.mjs`, `probe-agent-term.mjs` (不补的话重装后的探针 import 失败)。
- 网页: 顶栏 Git 菜单 (提交 / 推送 / 拉取 / 建 PR / 切分支 / 在编辑器打开) 接通; Ctrl+J 终端抽屉换成 xterm.js (多标签, 拖动改高, 随主题换色, 尺寸跟随); 旧探针 (没有 caps) 显示 "重装探针" 提示; dev 模拟主机 `dev-mock-shell.ts` 模拟 git 与终端。
- HX-UI 缺终端组件: https://github.com/HengXin666/HX-UI/issues/73 (代码注释 `Terminal.tsx` 已指向 #73)。

### 用户要做的
- 已装主机重装探针: `curl -fsSL -A hx-aioa-agent/1 https://aioa.woa.qzz.io/install.sh | sh -s -- --agent` (root 装的用 `sudo sh`)。
- 终端还要 `AIOA_SHELL=1` (装时加 `--shell`)。

### 截图 (dev `?agmock`, 页面无报错)
- [Git 菜单 1440 暗](shots/r5-git-dark-1440.png), [Git 菜单 1440 亮](shots/r5-git-light-1440.png), [终端抽屉 1440 暗](shots/r5-term-dark-1440.png), [终端抽屉 手机 390 暗](shots/r5-term-dark-390.png)

### 验证 (合入 origin/main 前)
- `npm run typecheck`: 退出码 0 (protocol, server, web)。
- `(cd server && npm test)`: tests 342, pass 342, fail 0。
- `(cd cli && npm test)`: tests 23, pass 23, fail 0。
- `node tools/e2e-agent-gui.mjs`: 79 项通过, 0 项失败。
- `node tools/e2e-agent-gui-git.mjs`: 20 项通过, 0 项失败 (真实 git 仓库: 状态 / 领先落后, 分支切换, 提交, 推送到本地裸仓库, 拉取, 终端开 / 写 / 改尺寸 / 关, 断开即关)。
- `BASE=origin/main npm run check:plugins`: 退出码 0。
- `npm run build -w client/web`: 通过, gui 包 388.4 KB (gzip 127.5 KB, 多出的是 xterm.js); 600 KB 主包警告是原有的。

## 第六轮 (2026-11-29): 真机选择器, 搜索与状态去重, 控件审计

### 用户反馈 (线上 loli + Codex 新会话页)
1. 外壳顶栏 "搜索会话与页面 Ctrl K" 与左栏 "搜索会话 Ctrl F" 两个搜索。
2. 外壳顶栏 "Agent ● 已连接" 与左栏 "loli ● 本机" 两个状态, 外加两条 48px 顶栏叠着。
3. 新会话页 模型 / 权限模式 / 项目目录 / 额度 在真主机上选不了。

### 选择器选不了的根因
- 网页: 新会话页的 "模型 (默认)" "权限模式 (默认)" "项目目录" 是去了边框的文本输入框, 不是下拉; Agent 只在 `session/new` 之后公布模型与权限 (ACP configOptions / modes), 建会话前网页手里没有任何选项。
- 主机: loli 上 `npx @agentclientprotocol/codex-acp` 的缓存不完整 (`@openai/codex-linux-x64` 的 vendor 为空, 下载被打断), Codex 适配器一启动就退出: `Missing optional dependency @openai/codex-linux-x64`。所以 Codex 在这台主机上连会话都建不起来。已把坏缓存挪到 `~/.npm/_npx/<hash>.broken-oa3`, npx 重新下载后 Codex `initialize` + `session/new` 正常 (11.7 s); 探针遇到这条错误改成说清楚怎么修。
- 真机探测 (initialize 前没有模型; session/new 后): Codex 回 `configOptions` = model (14 项), reasoning_effort (thought_level: low / high / max), mode (read-only / workspace-write / agent / agent-full-access), collaboration_mode; Claude Code 回 model (19 项), effort (thought_level: default..max), ultracode, mode (default / acceptEdits / plan / auto / bypassPermissions)。两者都不在 ACP 上报计划额度或速率限制。

### 做了什么
- 探针 `tools/probe-agent-opts.mjs` (已进 install.sh 清单): `agent/options { instance, refresh? }` 按实例缓存最近一次 session/new 的 configOptions / modes / models (存 `instance-opts.json`), 没有缓存就起一次轻量探测 (initialize + session/new 后结束进程, 同实例并发只探一次); `dirs/list { path }` 列一层子目录。`session/create` 新增 `config: { configId: value }` (只认 Agent 公布过的选项), 用来带推理强度。协议 `AgAgentOptions`, `AgDirList`。
- 新会话页: 框里左边权限模式 `ComposerSelect`, 右边 `ComposerModelMenu` (客户端 = Agent 实例, 模型 + 推理强度档位条), 框下项目目录 `ComposerSelect` (最近目录 + "浏览其他目录…") 与目录对话框 `DirPicker` (逐层进入, 上一级, 主目录, 筛选, 手输路径回车); 右下角重新读取。旧探针没有 `agent/options` 时隐藏选择器, 写明 "探针版本旧, 重装后可选模型与权限"。原来的 Agent 实例下拉与模型菜单里的客户端重复, 去掉; 框下的主机下拉与顶栏主机选择器重复, 去掉。
- 一条顶栏: `core/topbar.ts` + 外壳 `TopBar` 槽 (与 oa_1 确认过), Agent 栏的 侧栏开关 · 主机选择器 · 页面标题 / 会话顶栏 (项目 › 标题, git, 视图, 右栏) 都 portal 进外壳顶栏; 左栏顶上那行与主区顶栏删掉。
- 一个状态: 主机选择器 = 直连状态 (路由徽标点色 + 文字, 悬停说原因); 外壳的 Hub 状态在 Agent 栏只在不在线时显示。
- 一个搜索: 外壳顶栏的搜索按钮在 Agent 栏打开工作台命令面板 (会话 + 命令 + 页面), `mod+k` / `mod+f` 同一个面板, 左栏搜索框删掉。

### 审计 (新会话, 会话, 左栏, 右栏, git 菜单, 终端, 设置)
- 修了: 新会话 模型 / 权限 / 目录 是输入框 (死控件); Agent 实例下拉与模型菜单客户端重复; 新会话框下主机下拉与顶栏重复; 左栏搜索与 Ctrl K 重复; 外壳搜索按钮与 Agent `mod+k` 打开的是两个不同面板; 两条 48px 顶栏; Hub 状态与主机状态重复; 左栏空状态两句 ("暂无内容" + 提示) 只留提示。
- 隐藏: 额度 / 计划用量 (ACP 适配器不报); 单会话 token / 上下文 / 速率已在输入框下方与上下文视图。
- 还剩: 会话里的模型菜单换实例会跳到新会话页但不带上选的模型; git 菜单与终端仍要求重装探针 (线上 loli 装的探针缺 git / term / opts 模块); 设置页只过了一遍可见按钮, 没发现死控件; checkpoint, 项目脚本, worktree 仍未做。

### 真机联调 (tools/dev-agent-real.mjs: 本机起一个连真 Agent 的探针, 数据放临时目录, 不动正在跑的探针; web dev `?agmock&agpair=http://127.0.0.1:7852`)
- 主机 loli, 实例沿用本机 instances.json (Claude Code, Codex, DSH)。Claude Code 选项自动读出 (Auto / Opus (1M context) / 19 个模型 / 强度); 模型菜单里点 Codex 组 -> 读 Codex 选项 -> 触发器变 "DeepSeek V4.1 Flash · woa 高"; 选 "hark · hark反代", 权限选 Read-only, 目录对话框输入 /tmp/oa3/proj 前往 -> 用这个目录, 发消息: 会话建在 Codex 上, 输入框显示 Read-only · hark · hark反代 · 高 (选择都生效), 页面无报错。
- 截图: [顶栏去重后](shots/r6-header.png), [模型菜单 (Codex, 真机)](shots/r6-model-open.png), [模型菜单 (Claude Code, 真机)](shots/r6-model-claude.png), [权限模式 (Codex, 真机)](shots/r6-perm-open.png), [目录选择](shots/r6-dir-open.png), [选好后](shots/r6-ready.png), [真机会话](shots/r6-session.png)。dev 没有 Hub, 所以顶栏 Hub 状态是 "准备连接"; 线上在线时不显示。

### 验证
- `npm run typecheck`: 退出码 0; `(cd server && npm test)`: tests 342, pass 342, fail 0; `(cd cli && npm test)`: tests 23, pass 23, fail 0; `node tools/e2e-agent-gui.mjs`: 79 项通过, 0 项失败; `node tools/e2e-agent-gui-git.mjs`: 20 项通过, 0 项失败, 退出码 0; `BASE=origin/main npm run check:plugins`: 退出码 0; `npm run build -w client/web`: 通过。

### 用户要做的
- 重装探针才有新会话的模型 / 权限选择 (`agent/options`, `dirs/list`) 以及 R5 的 git 与终端: `curl -fsSL -A hx-aioa-agent/1 https://aioa.woa.qzz.io/install.sh | sh -s -- --agent --shell`。

## 第七轮 B (2026-11-29): 继续已有会话被拒

### 根因 (真机 loli 查证)
- 主机 14:26 重启过, 探针 (`~/.local/share/hx-aioa-probe`, 与仓库 tools 逐文件一致, 不是旧版) 启动时把所有会话记为 `closed` (`probe-agent.mjs` 载入索引那段)。唯一的会话 `s42202798c3` (Claude Code, acpSid d4c7fc3b…, cwd ~/Loli/code/HXLoLis) 就是 closed。
- 网页会话页 `send()` 直接发 `session/prompt`, 探针在 `fromClient` 里见进程没跑就回 `Agent 未运行, 先恢复会话`; 恢复只藏在左栏右键 "恢复 (重新载入)" 里, 所以在会话里接着打字 = 被拒并报错。
- 探针本身的恢复没问题: 真机直接用 `Session` 恢复该会话并追问, Claude Code 走 `session/resume` 1.4 s 恢复, 回答正常; Codex 同样声明 `sessionCapabilities.resume` 与 `loadSession`。
- 顺带两个恢复问题: 恢复时用实例缺省模型而不是会话选过的模型 (Codex 提示 "This session was recorded with model workbuddy/… but is resuming with woa/…"); Codex 恢复时把配置警告当 `agent_message_chunk` 吐出, 拼在上一轮回答后面。
- Codex 缺省模型 `woa/deepseek-v4.1-flash` 走本机 magpie (127.0.0.1:3425) 再转 127.0.0.1:15721, 重启后 15721 没起, 所以缺省模型会一直 "Reconnecting… n/5"; 这是主机代理问题, 测试用 `workbuddy/deepseek-v4.1-flash`。

### 修复
- 网页 `agentgui/resume.ts`: 会话 `closed` / `error` 时先 `session/resume` (同一会话并发只恢复一次, 提示 "会话已结束, 正在恢复后发送") 再发 prompt; 会话页发送与排队都走它。不用重装探针, 部署网页即生效。
- 探针: 恢复沿用会话自己的模型与权限模式 (`probe-agent.mjs`); `session/resume` 期间适配器的通知不记进日志 (`probe-agent-session.mjs`)。这两项要重装探针。
- 回归: `client/web/src/agentgui/resume.check.ts` (5 项, 含 "不恢复直接发会被拒"); `tools/e2e-agent-gui.mjs` 新增 "恢复沿用会话的模型与模式" (80 项通过); 真机 `tools/e2e-agent-resume-real.mjs` (新建 -> 结束进程 -> 恢复 -> 追问, 回答要带上一轮口令)。

### 真机结果
- `AIOA_E2E_MODEL=workbuddy/deepseek-v4.1-flash node tools/e2e-agent-resume-real.mjs claude codex`: Claude Code 通过 (追问回 "蓝鲸342"), Codex 通过 (追问回 "蓝鲸468")。
- 浏览器 (vite dev + `tools/dev-agent-real.mjs`, playwright): 建 Claude Code 会话 "记住口令: 银杏73" 与 Codex 会话 "记住口令: 松鼠58", 杀掉探针重启 (会话全变 closed), 刷新, 在会话里直接追问: 出 "会话已结束, 正在恢复后发送", Claude Code 回 "银杏73", Codex 回 "松鼠58", 页面无报错。
- 截图: [Claude Code 恢复后追问 1440 暗](shots/r7-resume-claude-1440d.png), [Codex 恢复后追问 1440 暗](shots/r7-resume-codex-1440d.png), [Codex 1440 亮](shots/r7-resume-codex-1440l.png), [Claude Code 390 暗](shots/r7-resume-claude-390d.png)。Codex 那张里上一轮回答后的两段 Warning 是修复前探针 (旧进程) 记下的。

### 验证
- `npm run typecheck` 0; server tests 342 pass 342 fail 0; cli tests 23 pass 23 fail 0; `node tools/e2e-agent-gui.mjs` 80 通过 0 失败; `node tools/e2e-agent-gui-git.mjs` 20 通过 0 失败; `BASE=origin/main npm run check:plugins` 0; `npm run build -w client/web` 通过; resume.check 5 项通过。

### 用户要做的
- 网页部署后在会话里直接发就会自动恢复, 不用做什么。想让恢复保留会话选过的模型, 并去掉 Codex 恢复时的警告串行, 重装探针: `curl -fsSL -A hx-aioa-agent/1 https://aioa.woa.qzz.io/install.sh | sh -s -- --agent --shell`。
- 主机上 Codex 的缺省模型 (woa) 依赖 127.0.0.1:15721 的代理, 重启后没起来; 起代理或在模型菜单里换一个可用模型。

## 第七轮 C (2026-11-29): Agent 客户端品牌图标, 回合失败后不再一直 "工作中"

### 品牌图标 (455d959)
- `client/web/src/agentgui/brands.ts`: Simple Icons 16.39 (CC0-1.0; GitHub Copilot 标注 MIT) 的 Claude Code, Codex, Gemini CLI, GitHub Copilot, Qwen Code, DeepSeek, Mistral Vibe; 按实例 id / 种类 / 名字 / 命令 / 参数认品牌 (DSH = DeepSeek), 认不出返回 null。
- `client/web/src/ui/agent/gui/ClientIcon.tsx`: 认得出用品牌标志 (有品牌色用品牌色, 黑白标志用 currentColor), 认不出用 lucide `Bot`。用在模型菜单分组头, 左栏会话行, 会话顶栏, 新会话, 设置实例, 命令面板, 审批; 删掉 `AgentGlyph`。dev 模拟探针加了一个 "自建 ACP" 实例看兜底。
- HX-UI 没有品牌图标集, 已开 issue (见下)。自测 `brands.check.ts` 9 项。
- 截图: [模型菜单 + 左栏 1440 亮 (真机)](shots/r7-icons-menu-1440l.png), [1440 暗 (真机)](shots/r7-icons-menu-1440d.png), [手机左栏 390 暗 (真机)](shots/r7-icons-sidebar-390d.png), [通用兜底 (模拟探针 "自建 ACP")](shots/r7-icons-generic-1440d.png)。

### 回合失败 (90b1fe9)
- 现象: 回合失败 (DSH 余额不足 `Internal error: turn failed: Insufficient Balance`, 会话 state `error`) 后会话页还显示 "工作中"。
- 查证: 真机 DSH 的日志里 prompt 的 JSON-RPC 错误回包是有的, 归约器按回包能结束这一轮; 但只要这一轮的回包没到 (探针重启 / 进程被杀时 onExit 没跑, 断线丢帧, 历史窗口里只有 prompt), 轮就一直 `running`, 而会话页的 "工作中" 只看轮, 不看探针已经报的会话状态, 错误也只在时间线里一条红字, 没有重试入口。
- 修复 `client/web/src/agentgui/turn.ts`: `turnRunning` 在会话被探针记为 `error` / `closed` 且晚于这一轮开始时判这一轮结束; `settle` 给时间线补上结束与会话的 err (不重复已有错误项); `turnError` 给出失败原因 (额度类单独标题 "额度不足, 这一轮没有完成", 去掉 `usage_limit:` 前缀; 未登录交给登录卡)。会话页输入框上方用 HX-UI `Alert` (destructive) + `AlertAction` 的 "重试", 重试走恢复后发送 (`resume.ts`)。
- 自测 `client/web/src/agentgui/turn.check.ts` 19 项 (含真实余额不足日志回放, 回包丢失 + 会话 error / closed, 旧 error 不结束新一轮, 未登录不报)。
- 真机 (vite dev + `tools/dev-agent-real.mjs`, playwright): 新建 DSH 会话发 "用一句话回答: 1+1=?", 0.5 秒失败, 输入框上方出现 "额度不足, 这一轮没有完成" + 原文 + (-32603) + 重试, 没有 "工作中", 页面无报错。截图: [失败状态 1440 暗](shots/r7-error-1440d.png)。

### 验证
- `npm run typecheck` 0; `(cd server && npm test)` tests 344 pass 344 fail 0; `(cd cli && npm test)` tests 23 pass 23 fail 0; `node tools/e2e-agent-gui.mjs` 80 通过 0 失败; `node tools/e2e-agent-gui-git.mjs` 20 通过 0 失败; `BASE=origin/main npm run check:plugins` 0; `npm run build -w client/web` 通过; turn.check 19, brands.check 9, reduce.check 20, resume.check 5, tree.check 15 全过。

### 用户要做的
- 图标与失败状态是网页改动, 部署后生效。恢复沿用模型等探针侧改动要重装探针: `curl -fsSL -A hx-aioa-agent/1 https://aioa.woa.qzz.io/install.sh | sh -s -- --agent --shell`。

## 第八轮 (R8): 模型读全, 切换不回默认, 强度拖动轨道, 权限模式中文, 全局连接状态

主人真机反馈 (2026-11-29 21:25): OMP 模型一个都读不出; 选了 Agent 再点模型跳回默认推荐; 没输入时选不了权限模式且是英文; 状态不同步, 看不出走的哪种连接; 强度拖动丢了, 变成 "WiFi 信号柱"。

### 根因
- OMP: `~/.local/bin/omp` 是 `#!/usr/bin/env bun` 脚本, 探针以 systemd 服务运行时 PATH 不含 `~/.local/bin`, 子进程报 `env: 'bun': No such file or directory`; 网页预读失败又被静默吞掉, 只剩一个假的 "默认模型"。在 `env -i PATH=/usr/bin:/bin` 下复现, 修后 `omp --version` 正常。
- 跳回默认: 新会话页换 Agent 时先 `setInstance` 再 `setModel`, 随后 "实例变了就重置为实例默认模型" 的 effect 把刚选的模型冲掉; 会话里选别的 Agent 的模型去新会话页时选择没带过去。选择器打开时又优先停在 "收藏与最近"。
- 权限模式: 新会话页没用会话页的 `MODE_ZH` 中文表; Agent 选项没读到时整个控件不出现。
- 强度: 电脑端右侧一列是 EffortBadge 单选 (信号柱), HX-UI 的 EffortTrack 拖动轨道只在手机弹层里用。

### 改动
- 探针 `tools/probe-agent-acp.mjs`: 子进程 PATH 补登录 shell 的 PATH、命令所在目录与常见用户 bin 目录 (重装探针生效)。
- `agentgui/opts.ts`: 每个实例记读取状态与失败原因, 进新会话页预读全部实例, `reloadOpts` 重试。
- `ModelPicker.tsx`: 打开停在当前 Agent; 读不到模型的 Agent 不再禁用, 点进去显示原因和重试; 底部换成 EffortTrack 拖动轨道 (档位越高越亮, 流光越快), 触发器只留档名色彩不画柱。
- `NewSession.tsx`: 每个 Agent 各记一份 模型 / 强度 / 权限 选择; 会话里跨 Agent 选模型带到新会话页; 权限模式中文, 读取中占位。
- `reduce.ts`: 会话中途换模型 / 强度 / 权限模式, 时间线记一条 "已切换模型: X" (回放也有)。
- `ConnStatus.tsx`: 顶栏连接徽标可点开: 本机 / 局域网 / 内网穿透 / Hub 中继四种连法逐条状态与原因, Hub 是否在线, 各 Agent 模型数与读取失败原因, 重连。外壳顶栏不再另画一份 Hub 状态。

### 验证
- `npm run typecheck` 0; `npm test` 通过; `BASE=origin/main npm run check:plugins` 0; `npm run build -w client/web` 通过; `agentgui/*.check.ts` 6 个全过 (reduce 新增 3 项切换记录)。
- 截图 (1600x1000 暗色, `?agmock`, 模拟探针新增 `agent/options`, 自建 ACP 模拟 bun 缺失): `shots/r8-picker-1600d.png` (强度轨道), `r8-picker2-1600d.png` (选 Codex 模型后再开停在 Codex, 权限显示 "只读"), `r8-broken-1600d.png` (读不到模型的原因与重试), `r8-conn-1600d.png` (连接面板)。
- 未在真机复测 OMP: 需要重装探针。

## 第八轮补 (R8.1): 排队与插话 (#193), 计划显示 (#195)

- 排队: `agentgui/queue.ts` 按 主机/会话 存本机, 刷新或切会话不丢; 每条可 "插话", 可编辑 (放回输入框), 可移出; 快捷键 Ctrl+Shift+Enter (第一条插话), Alt+↑ (编辑最后一条)。
- 插话: Agent 在 initialize 里声明 `_meta.steering.supported` 时, 探针记成 `caps.steering`, 网页调 ACP 扩展 `_session/steering` 不打断地注入 (真机 OMP 19.0.1 实测返回 `{"outcome":"injected"}`); 回 `promptRequired` 就按普通消息发; 不支持或失败时退回打断重发。插话会在时间线留 "插话: ..."。探针把 `_session/` 开头的方法也换成真实 sessionId。
- 计划: 本机已有会话日志里没有任何 ACP `plan` 更新 (只有工具调用), 所以 "看不到 To Do" 主要是 Agent 用待办工具但没发 plan。现在 rawInput 带 `todos` 或 `plan` 数组的工具渲染成计划卡 (输入框上方计划条也认), 计划模式提交的方案 (rawInput.plan 为 markdown) 当正文显示; 计划条运行中自动展开。
- 验证: typecheck 0; reduce.check 26 项通过; 截图 `shots/r8-queue-1600d.png`, `shots/r8-steer-1600d.png`; 刷新后排队仍在 (脚本输出 `after reload queued: 1`)。

## R9 会话中途换 Agent 不再开新会话 (2026-11-29 22:00 主人反馈)

主人反馈: 发出消息后换模型, 页面回到首页, 时间线没有切换记录, 后面的消息又开了个新会话。根因: 会话里的模型菜单选了别的 Agent 的模型时, 旧逻辑是跳到新会话页 (`STORAGE_NEW_INSTANCE`), 所以 "回到首页" 和 "新开对话" 是同一件事; 切换记录也没有, 因为根本没在原会话里换。

- 对标 t3code 的 provider 交接 (`ProviderSwitchService` + `ContextHandoffService`): 新增 hx `session/switch` (`tools/probe-agent-handoff.mjs`)。同一会话, 同一日志; 关旧 Agent, 在同一目录起新 Agent, 按所选模型做初始设置; 日志记 `_hx/handoff`; 下一条消息前加一块 `_meta.hxHandoff` 的之前对话记录 (上限 4 万字, 超出丢最早的), 新 Agent 接着做。起不来时退回原 Agent。
- 网页: `ModelPanel.tsx` 换 Agent 调 `session/switch`, 留在原会话; 运行中不让换 (先等或打断); 旧探针 (未知方法) 才退回开新会话。
- 时间线: `已从 A 换到 B, 下一条消息会带上前面的对话`; 轮结束后才记的切换行单独成一条系统消息 (以前折进 "思考过程" 看不见); 探针自己发的初始设置 (id 以 h 开头) 不记; 强度用中文档名 (低 / 高); 交接块不显示、不算用户原话 (本地占位去重与标题都跳过它); Codex 等回显 user_message_chunk 的 Agent 不再重复显示用户消息。
- 真机联调 (`tools/dev-agent-real.mjs` + `?agmock&agpair`, 免费模型, 一次性目录 /tmp/oa3-agtest):
  - 新会话发送 1.5 到 2 秒后跳进会话 (Claude Code 与 OMP 各一次), 追问留在同一会话。
  - 会话里换强度: 时间线出 "已切换推理强度: 低"。
  - Claude Code 说 "记住暗号: 橙子" -> 换到 Codex: 地址不变, 出交接行 -> 问暗号, Codex 答 "橙子"; 交接记录没漏到界面与标题。截图 `shots/r9-switch-1600d.png`, `shots/r9-handoff-1600d.png`。
  - OMP 用这个免费模型回 `400 numes.ai: max_tokens is outside the allowed range`: OMP 请求带 `max_completion_tokens: 384000`, 来自本机 OMP 的 models.yml, 与网页无关 (主人 22:01 的 OMP 会话也是这个错)。
- 新会话页 "发送后不跳转" 在 dev 真探针上复现不了 (两种 Agent 都 2 秒内跳进去), 推断主人看到的 "回到首页" 是换 Agent 时旧逻辑跳的新会话页。
- 验证: typecheck 0; `npm test` 0; reduce.check 33 项通过; `node tools/e2e-agent-gui.mjs` 80 项通过; `BASE=origin/main npm run check:plugins` 0; `npm run build -w client/web` 0。

### R9.1 盲审修正 (2026-11-29 22:45 起)
独立盲审 (只读) 找出 4 个 P0 与若干 P1, 本轮修了:
- 换 Agent 失败: 先记 `_hx/handoff_start`, 起不来时整套退回 (instance / acpSid / model / modes / models / caps), 状态回 closed, 记 `_hx/handoff_failed`; 网页按它把选项换回旧 Agent 的, 时间线写 "换到 X 没成功, 仍是 Y: 原因"。
- 交接记录在带它的那条 prompt 成功回包后才清 (`handoffDone`), 发送失败下一条会再带。
- 新 Agent 要登录: 不退回, 留进程等登录卡, 交接照样挂上。
- 换 Agent 带上当前权限模式 (同 id 或同中文名), 新 Agent 没有同样的模式时提示 "已用它的默认模式"。
- 普通恢复会话不再清配置 (只在 `_hx/handoff_start` 之后的第一份回包整套替换); 交接后只忽略新 Agent 起的第一个标题或含交接标记的标题; user_message_chunk 只在是刚发出的原话时跳过。
- 常量: `STEER_METHOD`, `HANDOFF` 提到 `agentgui/constants.ts` 与 `tools/probe-agent-const.mjs`。
- 本机 OMP: 喜鹊网关上这个免费模型的输出上限实测 131072 能过, 163840 以上 400; 把 `~/.omp/agent/models.yml` 里它的 maxTokens 从 384000 改成 131072 (备份 models.yml.bak-oa3)。改后 OMP 能正常回答。
- 真机复测 (dev 真探针, 免费模型, /tmp 一次性仓库): Claude Code -> OMP 与 Claude Code -> Codex 各一次, 地址不变, 出交接行, 新 Agent 答出暗号 "橙子", 交接记录没漏到界面。
- 未修 (记入 #126 清单): 排队跨设备 (#193 原要求), 编辑排队丢附件, 换回旧 Agent 不复用它的原生会话, 交接记录不剔除取消 / 出错的轮次, `loginShellPath` 同步执行, 手机分支残留与原生 button。
- 上一提交 e31105a 标题 85 字超过 commit-lint 的 72 字上限 (推送后报告, 无法改写), 之后的标题控制在 72 字内。

## R10 并行补齐 t3code (2026-11-29 23:21 起, 三个并行工作线, oa_3 整合)
- 会话内查找 (t3code ThreadFindBar): Ctrl/Cmd+F 查找条, 第 n / 共 m 处, Enter / Shift+Enter, Esc; CSS Highlight 不改 DOM。只搜已加载、已展开的内容。截图 `shots/r10-find-1600d.png`。
- 提示词历史 (composerPromptHistory): 空输入框 ↑ / ↓ 翻本会话发过的话。
- 重新生成标题: 左栏右键, 取第一条用户消息第一行 (≤40 字), 不调模型 (对等表记部分)。截图 `shots/r10-retitle-1600d.png`。
- 文件模糊搜索 (ProjectFilePicker + searchRanking): Ctrl+P, 探针 `fs/files` (git ls-files, 尊重 .gitignore), Ctrl+回车插入 @路径。截图 `shots/r10-filefinder-1600d.png`。
- 全文搜索 (ProjectContentSearch, git grep / rg): 探针 `fs/search` (rg 优先, 退回 git grep, 200 处 / 2 秒上限), 右栏 "搜索" 页, 点行跳到文件对应行; Ctrl+Shift+F 打开。截图 `shots/r10-search-1600d.png`, `shots/r10-search-jump-1600d.png`。
- 排队存探针 (#193 重开; t3code queued_turn): 探针 `queue/*` 与 `queue` 帧, 每会话 `<sid>.queue.json`, 多设备一致; 这一轮正常结束由探针发队首 (没开网页也发), 网页只在探针不发 (会话已关 / 旧探针) 时自己发。截图 `shots/r10-queue-probe-1600d.png`, `shots/r10-queue-dispatch-1600d.png`。
- 验证: typecheck 0; check 全过 (find 17, queue 8, reduce 36, search 15 ...); `npm test` 0; check:plugins 0; e2e-agent-gui 82, e2e-agent-queue 22, e2e-agent-search 26, e2e-agent-gui-git 23 全过; build 0。
- 新探针文件 probe-agent-queue.mjs, probe-agent-search.mjs 已进 install.sh FILES (自测通过)。生效需部署后重装探针。

## R10 第二批 (2026-11-29 23:44 起)
- 每轮快照与 "回到这一轮之前" (t3code captureCheckpoint / restoreCheckpoint): 探针 `tools/probe-agent-ckpt.mjs`, 每轮开始前把工作区 (含未跟踪, 不动暂存区) 存成 `refs/hx-aioa/ckpt/<sid>/<seq>`; `ckpt/list`, `ckpt/revert` (运行中拒绝, 回退前存 undo); 用户消息悬停按钮, 确认框列出文件。只还原文件, 不回滚对话。截图 `shots/r10-ckpt*-1600d.png`。
- 改动面板 (t3code DiffPanel): 分支改动 / 未提交 / 最新一轮 / 某一轮; 目录文件树; 忽略空白; PR 预填标题与提交列表, 顶栏显示 PR 号与状态。探针 `git/changes`, `git/prinfo`, `git/pr` 加 base / draft。截图 `shots/r10-diff-*`, `shots/r10-pr-*`。
- 设置子页 (t3code settings): 常规 / 外观 / 对话 / 键位 / Agent 实例 / 设备与配对 / 诊断; 字号, 正文宽度, 发送键三档, 工具调用显示四档, 改键带冲突提示 (只存本机); 用量页补重置时间, 按类型环图, 按时间明细。截图 `shots/r10-settings-*`, `shots/r10-usage*`。
- 验证: typecheck 0; check 全过 (changes 21, ckpt 12, settings 32 ...); `npm test` 0; check:plugins 0; e2e gui 82, queue 22, search 26, git 32, ckpt 25 全过; build 0。

## R12 界面收尾 (2026-11-30 20:03 起, oa_3)
- 每轮一处标题: 结束的轮只在轮次头 (HX-UI TurnHeader) 显示 "已处理 n 秒 · n 次调用" 或 "已停止"; 活动分组标题里重复的 "已处理 n 秒", 轮次头下面重复的 "已停止", 以及正文已有错误原文时底部那条不带原因的 "这一轮出错了" 都藏掉 (`Timeline.tsx` `ONE_TURN_TITLE`; HX-UI 加开关后改属性)。轮与轮之间 gap-6 改 gap-3。
- 累计费用: `Session.tsx` `useMaxCost` 按 主机/会话 取看到过的最大值, 只增不减 (探针 stats 与 ACP usage_update 交替到达时不再忽大忽小)。
- 时间线状态 (`agentgui/turn.ts` `settle`, 常量 `timeline-const.ts`): `info.stopping` 时最后一轮出 "正在停止", 输入框上方的活动也写 "正在停止"; `conn.lost` 时停掉 "工作中" 计时, 留一行 "与主机的连接断开了, 这一轮的进度暂时看不到, 连回后自动更新", 连回后按真实状态恢复; `_hx/handoff` 带 `reason: "resume_failed"` 时一行 "原会话没能恢复, 已开新会话并带上之前的对话" (不再说成换 Agent)。
- dev 场景 (`agentgui/dev-mock-timeline.ts`, `dev-mock.ts` 只加 import 与一行调用): `t-int` 停止 + 探针重启中断 + 恢复失败, `t-deny` 审批被拒, `t-400` 模型商 HTTP 400 正文, `t-refuse` refusal。
- 浏览器回归 (vite dev `127.0.0.1:5191/?agmock`, playwright + `/usr/sbin/chromium`, 1440x900 暗色, 22 项全过, 页面无报错):
  - 发消息后自动回到底部 (gap 0); 审批卡与计划条出现时仍贴底 (gap 0); 允许后跑完这一轮仍贴底; 在底部时 "回到最新" 隐藏 (opacity 0, tabIndex -1); 展开内容超过一屏后翻到顶 "回到最新" 浮出, 再发消息回到底部并隐藏, 第二张审批卡仍贴底。
  - 四个场景: 结束的轮分组标题不再显示用时; `t-int` 每轮 "已停止" 各一处, 有探针重启与恢复失败两行; `t-deny` 展开后有 "已拒绝 · rm -rf dist .cache"; `t-400` 400 原文显示成错误, 时间线不再重复 "这一轮出错了" (输入框上方错误卡保留); `t-refuse` 只一处 "已停止" + 拒绝原因。
  - 截图: `shots/r12-follow-approve-1440d.png` (审批卡出现时贴底), `shots/r12-follow-approve2-1440d.png` (翻到顶后再发, 第二张审批卡), `shots/r12-turns-1440d.png` (每轮一处标题, 紧凑轮距), `shots/r12-interrupt-1440d.png`, `shots/r12-deny-1440d.png`, `shots/r12-http400-1440d.png`, `shots/r12-refusal-1440d.png`。
- 自测: `npm run typecheck` 0; `turn.check` 25 项 (新增断线 / 正在停止 / 恢复失败 7 项), `reduce.check` 36 项, `timeline.check` 23 项通过。
- 没在浏览器里测的: 断线与 "正在停止" (模拟探针不发 stopping, 也不好模拟断线超时), 只由 `turn.check` 覆盖。断线时还开着的工具行仍显示进行中 (只停了 "工作中" 计时), 连回后按真实状态更新。
- 仍待 HX-UI PR: Conversation 自带 followEnd (删 `follow.ts`); MessageList 支持用户消息操作位 (删 `Timeline.tsx` 里自己渲染的 MessageRows); AssistantMessage / ActivityGroup 的标题去重开关 (删 `ONE_TURN_TITLE`)。

## R13 跨 CLI 编排网页界面 (#192, 2026-11-30 21:40 起, oa_3)

- 对齐 t3code `ProviderSubagentBar.tsx` / `ChildThreadApprovals.tsx` / 子线程 `delegatedFrom`; 数据来自会话 `info.parent`, hx `orch/list` (有子 Agent 在跑时每 3 秒再取), 回流消息 prompt 块 `_meta.hxOrch`。
- 左栏: 子会话挂在父会话下 (`tree-model.ts` `buildTree` 的 `parentOf`, 只挂一层, 父会话不在列表时照常进项目), 父会话行可折叠, 折叠状态与文件夹同存本机。
- 父会话时间线: `spawn_agent` 调用 (任何前缀: `mcp__hx-orch__spawn_agent`, `hx-orch.spawn_agent`) 画成子 Agent 卡片: Agent 名, 标题, 任务, 状态 (运行中 / 等待审批 / 完成 / 出错 / 已停止), 完成时结果第一行, 出错原因, "打开子会话" 跳过去。
- 父会话顶部子 Agent 状态条: 各状态计数 + 每个子 Agent 一枚 (点了跳子会话); 子会话等审批时父会话输入框上方出 "子 Agent 等你批准" 卡 (附着子会话拿 perms, Hub 卡片兜底), 可直接允许 / 拒绝, 不抢父会话自己审批卡的快捷键。
- 回流消息不再显示成用户消息: `reduce.ts` 认出 `_meta.hxOrch` 记成 `turn.orch` (`user: null`, 重试不会把它当用户原话重发), 这一轮开头是 "子 Agent 结果" 卡: 交回的子 Agent 标签 + 结果正文 (探针写的开头去掉, 每段段首改成 "Agent · 标题")。
- 子会话顶部 "由 Codex 派出 · 父会话标题", "回到父会话" 跳回。
- 文件: 新增 `client/web/src/agentgui/orch.ts`, `orch-hooks.ts`, `orch.check.ts`, `dev-mock-orch.ts`, `client/web/src/ui/agent/gui/Orch.tsx`, `OrchApprove.tsx`; 改 `reduce.ts`, `toAgent.ts`, `tree-model.ts`, `Session.tsx`, `Timeline.tsx`, `SessionTree.tsx`, `SidebarTree.tsx`; `dev-mock.ts` 只加 import, 构造里一段场景, `orch/list` 一行改调 `mockOrchList`。
- 验证: `npm run typecheck` 0; `npm run build -w client/web` 0; `orch.check` 32 项, `tree.check` 15, `reduce.check` 37, `timeline.check` 23, `turn.check` 25, `acp.check` 22 全过。
- 浏览器 (vite `127.0.0.1:5191/?agmock`, playwright + `/usr/sbin/chromium`, 1440x900 暗色, 页面无报错): 模拟场景 "上传模块收尾 (编排)" (Codex 派出三个子 Agent: 完成 / 等审批 / 出错, 一条回流): 状态条 "1 等待审批 · 1 出错 · 1 完成", 3 张子 Agent 卡片, 1 张子 Agent 结果卡, 1 张子会话审批卡; 卡片 "打开子会话" 跳到 o3, 顶部 "由 Codex 派出"; "回到父会话" 跳回; 在父会话点 "允许一次" 后状态条变 "1 运行中", 审批卡消失; 左栏方向键左收起父会话 (三层子会话 3 -> 0), 方向键右再展开。
- 截图: `shots/r13-orch-parent.png` (状态条, 子 Agent 结果, 父会话里的子会话审批), `shots/r13-orch-spawn.png` (子 Agent 卡片), `shots/r13-orch-child.png` (子会话 由 X 派出), `shots/r13-orch-approved.png` (父会话里批准后), `shots/r13-orch-folded.png` (左栏收起子会话)。
- 没做 / 限制: 回流那一轮的轮次头把 "子 Agent 结果" 记成 1 次调用; 子会话不能在左栏拖到别处 (始终挂在父会话下); 没用真 Agent 跑 (只模拟探针 + 单测), 真机按 `tools/e2e-agent-orch.mjs` 的格式对过; 子会话被人在父会话外删掉后, 卡片只剩 orch/list 给的状态。

## R14 收尾: 额度横幅, ACP v2 网页侧, 子会话只读, CI 终端与真机拉起 (#126 #192 #183 #190, 2026-12-01 00:00 起, oa_3)

- 接上一轮没存全的改动: `Timeline.tsx` 引用的 `ORCH_LIST_CLASS` 在 `Orch.tsx` 里缺失 (typecheck 报错), `orch.check` 仍按 "结果卡在回答同一条" 断言 (toAgent 已改成单独一条), `e2e-agent-runtime` 的能力断言没算上 ACP v2 能力 (66/67)。三处都已补齐。
- 额度 (#183 #190): `Limits.tsx` 输入框下方额度标签 + 用完时的恢复横幅 (倒计时, 到点 + 5 秒自动重试上一条, 可取消 / 恢复, 现在重试); 新增 `limits.check.ts` 15 项。Claude Code 报 `_claude/rateLimit`, Codex 不报, 只能靠 magpie。
- ACP v2 网页侧: `reduce.ts` 按 terminalId 把 `terminal_output_chunk` / `terminal_update` 并进工具行 (`term-meta.ts` termV2, base64 按 UTF-8 解); 提问表单 `elicit.ts` (schema 转字段: 文字, 数字, 整数, 单选, 多选, 开关; 必填与范围校验) + `Elicit.tsx` (输入框上方卡片, 提交 / 不回答 / 取消), 回包 `conn.acpReply` 原样带 Agent 的请求 id。探针 `probe-agent-acp2.mjs` 的回包 (含停止时的 cancel) 现在记进日志, 各端据此收起卡片并记一行 "已回答 · 问题"。
- 编排 (#192): 子会话输入框换成只读条 (`ChildReadOnly`: 由谁指挥, 状态, 回到父会话, 接管), 接管后本页内可直接发; 回流结果单独一条, 轮次头与操作条由 `ORCH_LIST_CLASS` 藏掉, 不再算 "1 次调用"。
- CI (`agent-xplat.yml`): Windows 装 node-pty (装在 tools/node_modules, 同 install.ps1 -Shell), 三平台跑 `tools/e2e-agent-term.mjs` (真起 PTY, 在 shell 里算 `$((6*7))`, bash / PowerShell 通用); 安装模拟后跑 `tools/e2e-agent-launch.mjs` 用装好的文件与 env 真起探针 (服务端不可达, Agent 数据放临时目录): 直连端口能连上, 3 秒不退出, 停止后整组退出。Linux 也跑 install.sh 模拟。
- 验证 (本机 Linux): `npm run typecheck` 0; `npm run build -w client/web` 0; agentgui 全部 check 通过 (acp 32, orch 32, limits 15, reduce 37, timeline 30, turn 25 等); `npm run e2e:agent` 全过 (runtime 67/67); `e2e-agent-orch` 28/28; `e2e-agent-platform` 51; `e2e-agent-xplat` 38; `e2e-agent-term` 3; `sh tools/e2e-agent-install.sh` (含真机拉起 5 项) 全过; server `npm test` 421/421; `check:plugins` 0。
- 浏览器 (vite 5191 `?agmock`, playwright + `/usr/sbin/chromium`, 1440 暗色, 无页面报错): 提问表单 (空提交提示 必填, 选 预发 提交后卡片收起, 时间线 "已回答 · 这次发到哪个环境?"); 额度横幅 (倒计时, 取消自动重试后文字变化, 标签 "5 小时 已用完"); 子会话只读条, 点接管后出现输入框; 父会话回流结果没有轮次头与操作条。截图 `shots/r14-elicit.png`, `r14-elicit-answered.png`, `r14-limit-banner.png`, `r14-orch-readonly.png`, `r14-orch-result.png`。
- 没做 / 限制: Windows / macOS 的 node-pty 与真机拉起只在 CI 跑, 本机没有; ACP v2 两种终端事件与提问表单目前用的适配器都不发, 只有单测与模拟; 接管状态只存本页内存。探针脚本有改动, 主机要重装探针 (`install.sh --agent`) 才生效。

## R15 工作台终端与终端页共用会话层; 探针自动更新开关 (#126, 2026-12-01 22:10 起, oa_3)

- 对齐: 终端页 (#206) 与工作台抽屉原来只共用探针 PTY 与渲染引擎, 会话层是两套 (抽屉走 hx term/*, 直连一断就关, 没有流控)。现在抽屉也用 `term/session.ts` 的 `TermSession`: 断线显示 "重连中" 并凭凭证接回, 按序号去重补发, `term_ack` 流控。
- 探针 `probe-agent-term.mjs`: 新协议 `term_frame` 原样装 `term_*` 帧, 与终端页同一个 `createTerminals` (流控打开); 会话归开它的已配对设备, 直连断开只脱离, 同一设备凭凭证接回, 别的设备接不回; `term_open` 带 `asid`, cwd 取 Agent 会话目录。旧 hx `term/*` 保留 (旧网页), 同一个会话池。`ready` 帧加 `caps.termAttach`。
- 网页: `TermSession` 加线路接口 `TermTransport` (默认 Hub) 与 `fresh` (无票据开新会话); `agentgui/term-link.ts` 一个 Agent 会话一份线路, 新探针转 `term_frame`, 旧探针翻成 hx `term/*`; 标签 sid 与凭证按 主机 + 会话 记 sessionStorage, 离开会话只脱离, 回来 / 刷新后接回, 接不回的悄悄去掉; 抽屉第一次打开后才挂终端并接回 (藏起来的盒子量不出尺寸)。`ui/term/useTermEngine.tsx` 抽出引擎绑定与 "重连中" 标, 终端页 `TermView` 与抽屉共用。接回回包重复时 `TermSession` 不再把序号退回去 (修了重复补发)。
- 没合并的: 文件树, Docker, 传输, 分栏仍只在终端页; 抽屉标签条没换成终端页的 TabStrip (终端页的和 `termTabs` 全局状态绑在一起)。
- 探针自动更新 (主人要求): Hub 新表 `probe_auto` (`server/src/probe-auto.ts`), `POST /api/v1/probes/<主体>/auto {on}`, 卡片带 `auto`; 开着的主机发 `host` 帧时 `pv` 落后就发 `probe_update`, 同一台隔 6 小时才再试; 刚打开且在线落后的当场发。网页主机详情加 "自动更新" 开关 (`HostAuto.tsx`), 右键菜单 开启 / 关闭自动更新, 卡片标 "已开自动更新"。安卓端没加 (只解析卡片, 多的字段忽略)。
- 验证: `npm run typecheck` 0; `term-link.check` 19 项; `e2e-agent-gui-git` 40 项 (新增 term_frame 9 项: 打开带凭证, 输出带序号在会话 cwd, 别的设备不能写 / 接不回, 直连断开只脱离并从 0 补发, 关掉后接不回, 没开 AIOA_SHELL 拒绝); server `probe-manage.test` 新增自动更新 1 组 (没开不发, 403 / 400 / 404, 打开当场发 1 次, 旧版重连不马上重发, 重启后读回开关, 新版 / 无 pv 不发, 关掉后卡片不带)。
- 浏览器 (vite 5191 `?agmock`, 模拟探针也实现了 `term_frame`, 1400x860): 打开抽屉 `echo r15-before` 得输出; 切到别的会话再回来, 同一个标签, 输出还在且只有一份; 再输 `pwd` 照常回显; 页面无报错。截图 `shots/r15-term-open.png`, `shots/r15-term-reattach.png`。
- `PROBE_VERSION` 5 -> 6 (`tools/probe.mjs` 与 protocol 同步): R14 与这一轮都改了探针, 主机页会标 "可更新", 开了自动更新的上线就换。
- 没测: 自动更新开关的界面没在浏览器里点 (主机页要 Hub 登录, ?agmock 不带), 只有 typecheck 与服务端测试; 真探针上的接回只有 e2e 单机脚本, 没跑真网页 + 真探针。探针脚本有改动, 主机要更新一次探针 (远程更新即可) 才有新协议; 开了自动更新的以后不用再手动点。

## R16 自动更新开关看不到; 探针重启后历史清零; 安卓开关 (2026-12-01 22:35 起, oa_3)

- 网页: 开关原来在主机详情最底下 (图表下面), 要滚到底才看得到; 挪到主机卡片正下方。已是新版的卡片开着时标 "自动更新"。
- 历史清零的原因: 探针的指标走势 (`history`) 与在线记录 (`upTicks`, 在线率与心跳条) 只在内存里, 远程更新或重启就没了。新增 `tools/probe-state.mjs`: 每 5 分钟和退出时写 `.state.json`, 开机读回 24 小时内的, 停机超过一分钟的那段补 "不在线"; 心跳条的起点 (`started`) 也接上。`install.sh` / `install.ps1` / `deploy.yml` 的文件清单加上它, 自检也加载它。`PROBE_VERSION` 6 -> 7, 开了自动更新的主机会自己换上。
- 安卓: `HostCard.auto`, 主机详情加 "自动更新" 开关 (设置里的 `SwitchRow`), 长按菜单 开启 / 关闭自动更新, `setHostAuto` 调同一个接口。本机不能编译, 靠 CI (android.yml)。
- 验证: server `probe-state.test` 2 组 (过期丢弃, 停机补不在线, 起点最多 24 小时, 几秒的重启不补, 坏文件 / 版本不认识当空); 真起两次探针 (服务端不可达, SIGTERM 退出): 第一次写出 1 个点, 第二次读回后 2 个点, 起点不变。

## R17 远程更新 401; 显示探针版本; 兼容性流水线 (2026-12-01 23:20 起, oa_3)

- 原因: 别的 worker 新增 `probe-docker-compose.mjs` 并写进 install.sh 清单, 但 deploy.yml 里另抄的复制列表没加, 服务端没有这个文件, 请求落到 Worker 鉴权返回 401, 远程更新在下载这步失败 (旧版不受影响)。
- 修法: 新增 `tools/probe-files.mjs`, 清单只从 install.sh (加 install.ps1) 算; deploy.yml 改用 `probe-files.mjs copy public/`, 并核对清单闭合 (被导入的模块必须在清单里)。
- 兼容性: `tools/e2e-probe-compat.mjs` + `.github/workflows/probe-compat.yml`。本机 55 项通过: v4 v5 v6 v7 各三种安装, 旧更新器升级成功, probe.mjs 为当前版本, 补齐后文件齐全, 自检过, 只有指标的真起一次正常退出; 另核对 tools 与 protocol 的 PROBE_VERSION 一致。
- 版本显示: 网页主机详情说明行 `探针 vN`; 可更新小标 `探针 vN 可更新到 vM`; 安卓主机面板信息行同样显示。
- 验证: typecheck 0, server 512/512, probe-files check 31 个文件。

## R18 worktree 模式 (对齐 t3code envMode local / worktree) (2026-12-01 23:45 起, oa_3)

- 探针: `tools/probe-agent-worktree.mjs` (`worktreeBases` / `worktreeCreate` / `worktreeRemove` / `worktreeList`)。worktree 建在 `<Agent 数据目录>/worktrees/<仓库名>-<短哈希>/<分支>`, 新分支默认 `aioa/<6 位随机>`, 基分支默认当前分支 (远端分支先 fetch); cwd 在仓库子目录时会话 cwd 对应到 worktree 里同一子目录。只删这个目录下的 worktree; 有没提交的改动时不删, 除非 force; deleteBranch 用 `-d` (没合并的保留), force 时 `-D`。
- `session/create` 带 `worktree: { base?, branch?, fetch? }`: 先建 worktree, 会话信息带 `worktree` 与 `branch`; 会话起不来就删掉刚建的 worktree 与分支。hx `worktree/bases` (按目录), `worktree/list`, `worktree/remove`; `session/delete` 带 `worktree: { force, deleteBranch }` 时先删 worktree, 失败则会话不删。`git/checkout` 后更新 `branch`; 会话启动时上报 `branch` (左栏徽标)。`caps.worktree`。`install.sh` 清单加 `probe-agent-worktree.mjs`。
- 网页: `WorkspaceMode.tsx` (新会话页输入框下方 运行位置 本地 / 新 worktree, 选 worktree 后出现基分支, 非仓库目录说原因), 快捷键 `mod+shift+x` (`composer.workspace`); `WorktreeParts.tsx` (左栏 worktree 徽标, 删除框 "同时删掉 worktree 目录与分支" / "里面没提交的改动也一起丢掉"); worktree 会话归主仓库的项目 (`tree-model.ts projectCwd`)。
- 验证: `tools/e2e-agent-worktree.mjs` 18 项 (已并入 `npm run e2e:agent`); `tree.check` 16 项; 浏览器 (`?agmock`, `/tmp/r18-shot.mjs`) 8 项全过: 运行位置, Ctrl+Shift+X, 基分支, 左栏徽标, 删除框勾选, 有改动报错, 勾丢改动后删掉, 无页面错误。截图 `shots/r18-wt-new.png`, `r18-wt-bases.png`, `r18-wt-session.png`, `r18-wt-delete.png`, `r18-wt-dirty.png`。
- 未做: 自动清理策略 (合并后 / n 天不活跃), worktree setup 脚本, 多仓库 worktree, `mod+shift+l` 上一个 worktree。

## R19 项目脚本 (对齐 t3code ProjectScriptsControl) (2026-12-02 00:10 起, oa_3)

- 探针: `tools/probe-agent-scripts.mjs`, hx `scripts/list` / `scripts/save`。按项目存 (主仓库根; worktree 会话用 `worktree.repo`; 不在仓库就是目录) 在 `<Agent 数据目录>/projects.json`, 不写进仓库。每个脚本 `{ id, name, cmd, icon, setup? }`, 最多 30 个; `pkg` 给出 package.json 的脚本 (按锁文件选 npm / pnpm / yarn / bun)。`caps.scripts`; `install.sh` 清单加文件。
- 网页: 会话顶栏 `ScriptsControl` (▶ 上次跑的脚本 + 下拉全部脚本 / 编辑; 没有时是 + 脚本), `ScriptEditor` 对话框 (名字 + 命令, 图标按名字猜, 从 package.json 一键加, "新建 worktree 会话后自动跑")。运行 = 终端抽屉开新标签, 命令进输入队列 (连上就执行)。新建 worktree 会话后, 会话页把标了 setup 的脚本用 && 连起来跑一次 (`scripts.ts markSetup / takeSetup`)。
- 验证: `e2e-agent-worktree.mjs` 加项目脚本 5 项 (共 23 项); 浏览器 `/tmp/r19-shot.mjs` 7 项全过 (添加, 从 package.json 加, 运行, 再点开新标签, setup 自动跑, 无页面错误)。模拟终端改用 canvas 后页面读不到字, 模拟里加了 `__agMockTerm()` 给测试读输出。截图 `r19-scripts-edit.png`, `r19-scripts-run.png`, `r19-scripts-setup.png`。
- 未做: 脚本快捷键 (#273), setup 进度卡。

## R20 PR 列表 / 详情 / 评审 / 合并 (对齐 t3code PullRequestsPage + PullRequestDetailPanel) (2026-12-02 00:30 起, oa_3)

- 探针: `tools/probe-agent-pr.mjs`, hx `pr/list` (状态 open / merged / closed / all, gh 搜索语法), `pr/view` (检查明细, 评审, 评论, 改动文件, 提交数, 可合并状态), `pr/merge` (merge / squash / rebase, 可删分支, 可 auto), `pr/review` (approve / comment / request_changes, 评论与要求修改必须有内容), `pr/ready`, `pr/checkout`。都走主机 gh, 限定会话 cwd; PR 号只认正整数。`caps.pr`; `probe-agent-git.mjs` 导出 `ghRun`。
- 网页: 右栏新标签 PR (`PrPane.tsx` 列表: 状态筛选, 搜索, 每行 状态 / 作者 / 分支 / 检查 / 评审 / 增删 / 更新时间; `PrDetail.tsx` 详情: 合并 (方式下拉, 记在本机 `aioa.ag.prMerge`, 确认框可删分支; 草稿与有冲突时禁用并说原因), 标为就绪, 签出到本地, 检查列表 (点开 CI 页), 说明 (Markdown), 改动文件, 评审与评论 + 写评审)。git 菜单加 "全部 PR"; 快捷键 `mod+shift+k` 复制当前分支 PR 号。
- 验证: `tools/e2e-agent-pr.mjs` 10 项 (假 gh 看参数与解析); 浏览器 `/tmp/r20-shot.mjs` 10 项全过 (列表, 筛已合并, 搜索, 详情, 合并方式记住, 批准, 合并, 草稿禁合并, 标为就绪, 无页面错误)。截图 `r20-pr-list.png`, `r20-pr-detail.png`, `r20-pr-merge.png`。

## R21 输入框与时间线: 文件附件, 长度校验, 终端选中带入, 引用回答, mod+z (2026-12-02 01:00 起, oa_3)

- 附件 (t3code AttachmentFilePreview / attachmentUploadQueue): `client/web/src/agentgui/attach.ts fileBlock`, 任意文件都能附 (上限 5 MB)。图片 -> image; UTF-8 能解且 ≤512 KB -> `resource.text` (Agent 不收内嵌资源时探针展开成文字); 其余 -> `resource.blob`, 探针 `probe-agent-media.mjs` 落盘 (保留原扩展名) 换成带路径的一句话。resource 的 name 发给 Agent 前去掉。
- 长度校验 (t3code ComposerPromptLengthValidation): 超过 15 万字输入框下出 "n / 200,000 字", 超过 20 万回车不发并说原因。
- 终端选中带入 (t3code ComposerPendingTerminalContexts): 终端抽屉里选中输出, 右上 "带入输入框", 插成 "终端输出" 代码块 (去行尾空白, 最多留尾部 2 万字)。`term/engine.ts` 加 `selection()` / `onSelection()`。
- 引用回答 (t3code AssistantSelectionToolbar): `Quote.tsx`, 时间线里选中文字旁出 "引用", 插 `> ` 引用块。
- `mod+z` (t3code thread.undo): 焦点不在输入框时, 打开最后一条有快照的用户消息的 "回到这一轮之前"; 运行中只提示。
- 验证: `attach.check.ts` 8 项, `e2e-agent-runtime.mjs` 加文件附件 1 项 (68 项), 浏览器 `/tmp/r21-shot.mjs` 10 项全过。截图 `r21-attach.png`, `r21-quote.png`, `r21-term-select.png`, `r21-undo.png`。

## R22 外壳: 右栏最大化, 外观, 会话悬停卡, 主机负载提醒 (2026-12-02 01:20 起, oa_3)

- 右栏最大化 (t3code rightPanel.toggleMaximized, `mod+alt+e`): 右栏头加最大化 / 还原按钮; 并排时会话区藏起, 浮层时盖满工作区; 换会话自动还原。命令面板也有。
- 外观 (t3code CommandPaletteThemeItems + appearance.cycle): 命令面板 "外观" 组 (亮 / 暗 / 跟随系统, 当前项打勾); `mod+alt+shift+a` 轮换并提示。
- 会话悬停卡 (t3code ThreadHoverCard): `SessionHover.tsx`, 左栏标题停 0.6 秒出卡片 (标题, 状态, Agent, 多久前, 待审批, 目录, 分支或 worktree, 改动, 出错原因), 替掉原来的 title 提示。
- 主机负载提醒 (t3code SidebarHostPressureWarning): 探针 `tools/probe-agent-load.mjs` hx `host/load` (两次调用之间的 CPU 占用, 1 分钟负载, 核数, 内存占用), `caps.load`; 左栏底部 `HostPressure.tsx` 每 30 秒取一次, CPU ≥90% 或内存 ≥92% 出提醒。模拟 `?agmock&agload`。
- 顺手: PR 页 "n 分钟" 改成 "n 分钟前"。
- 验证: `e2e-agent-pr.mjs` 加 host/load 1 项 (11 项), 浏览器 `/tmp/r22-shot.mjs` 8 项全过。截图 `r22-hover.png`, `r22-right-max.png`, `r22-dark.png`。

## R23 预览面板 (对齐 t3code 预览) (2026-12-02 01:45 起, oa_3)

- 探针 `tools/probe-agent-preview.mjs`:
  - hx `preview/ports`: 主机上在监听的 TCP 端口 (Linux 读 /proc/net/tcp{,6} 且只列探针同一用户的; macOS lsof; Windows netstat), ≥1024, 不含探针自己, 3000 ~ 9999 排前。
  - hx `preview/open {port}`: 发 12 小时凭证, 返回 `/pv/<凭证>/`。
  - 直连 HTTP 服务 (`probe-agent-ws.mjs startServer` 的 `preview` 钩子): `/pv/<凭证>/...` 去前缀转到 `127.0.0.1:<port>` (Host 改写, 去掉 X-Frame-Options / CSP 以便嵌 iframe), 首次种 `hxpv` cookie; 之后应用用绝对路径 (`/assets`, `/@vite/client`) 与 websocket 升级 (HMR) 按 cookie 转。探针自己的 `/hello`, `/ws` 优先; 凭证不对 403。`caps.preview`。
- 网页: 右栏 "预览" 标签 (`PreviewPane.tsx`): 端口下拉 (主机端口 + 手输), 地址栏 (回车才跳), 刷新, 新标签打开; 端口按会话记在本机。`preview.ts` 判断能不能嵌: https 页面里经 http 局域网直连会被浏览器挡 (本机回环与 https 穿透除外), 这时给 "在新标签打开"。`mod+shift+j` 打开 / 收起预览, 命令面板也有。
- 验证: `tools/e2e-agent-preview.mjs` 11 项 (真起一个开发服务器 + 探针直连服务), `preview.check.ts` 7 项, 浏览器 `/tmp/r23-shot.mjs` 8 项全过。截图 `r23-preview.png`。
- 终端链接在预览打开 (#269): `term/engine.ts` 的链接点击先交给 `onLink`; 工作台终端里点 localhost / 127.0.0.1 / 0.0.0.0 地址时右栏切到预览并打开那个端口与路径, 外部链接仍新标签。`preview.check.ts` 加 4 项 (共 11 项)。
- 未做: 缩放, 开发者工具。

## R24 worktree 自动清理 (对齐 t3code worktreeCleanup) (2026-12-02 02:15 起, oa_3)

- 探针 `tools/probe-agent-wtgc.mjs`: 主机设置加 `worktreeCleanup` (off / merged, 缺省 off) 与 `worktreeIdleDays` (1 ~ 90, 缺省 7)。开了之后探针每小时扫一遍, 删掉 "会话不在跑, 闲了够天数, 分支已并进基分支 (`git merge-base --is-ancestor`), 没有没提交改动" 的 worktree 与分支, 会话留着标 `worktree.removed`。hx `worktree/sweep {dry}` 列出每个 worktree 可清 / 保留及原因, `{now}` 立即按同样条件清 (不管开关)。
- 网页: 设置 常规 新增 "worktree 自动清理" (`settings/WorktreeGc.tsx`): 开关, 闲置天数, "看看会清哪些", "现在清理 n 个", 列表写明原因。
- 验证: `e2e-agent-worktree.mjs` 加清理 4 项 (共 27 项: 预览原因, off 不删, 开了删且标 removed 并删分支, 其余留着), 浏览器 `/tmp/r24-shot.mjs` 6 项全过。截图 `r24-wt-gc.png`。

## R25 键盘与输入框 (2026-12-02 02:40 起, oa_3)

- 运行中 `mod+回车` 插话 (t3code mod+enter 发送替代): 发送键不是 mod+回车时, 运行中按 mod+回车直接插话 (`Session.tsx steerNow` -> `steerInto`), 不进队列; Agent 不支持插话就排到队首并打断, 断线则排队。
- `/model` (t3code 内置命令): 斜杠菜单多一项, 回车打开模型选择, 不发给 Agent; Agent 自己有 /model 时让给它。
- `mod+shift+h` 打开顶栏主机选择, `mod+shift+g` 打开 git 菜单 (切换 / 新建分支); 两处下拉改成受控。
- 验证: 浏览器 `/tmp/r25-shot.mjs` 5 项全过。截图 `r25-model.png`, `r25-steer.png`。

## R26 左栏: 暂停会话与自动归档 (2026-12-02 02:55 起, oa_3)

- 暂停 (t3code snooze): 右键 "暂停到…" (1 小时, 3 小时, 今晚 / 明晚 8 点, 明早 9 点, 下周一早 9 点), 会话从左栏藏起, "显示归档" 里带闹钟图标; 到点回来并标未读 (左栏每分钟检查), 也可 "取消暂停"。存本机 `prefs.snoozed`。
- 自动归档: 设置 常规 "自动归档" 关 / 3 / 7 / 14 / 30 天, 超过天数没动静的会话收进 "显示归档", 置顶与在跑的不算。`snooze.ts hiddenWhy` 统一判断 (手动归档 / 暂停 / 自动)。
- 验证: `snooze.check.ts` 11 项, 浏览器 `/tmp/r26-shot.mjs` 8 项全过。截图 `r26-snooze-menu.png`, `r26-snoozed.png`, `r26-auto-archive.png`。
- 未做: 合并后自动归档, 多选会话。

## R27 Issue 页 (#221, 对齐 t3code IssuesPage / IssueDetailPanel) (2026-12-02 02:20 起, oa_3)

- 探针 `tools/probe-agent-issue.mjs` (hx `issue/*`, 走主机 gh, 限定在会话或页面选的项目目录): repo, list (状态, 指派给我 / 我提的 / 提到我, 标签, 排序, 搜索), view (正文, 里程碑, 评论串), comment, state (关闭为完成 / 不打算做, 重开), edit (标题, 加减标签与指派), create, labels, people。能力位 `caps.issue`, PROBE_VERSION 15。
- 网页 `client/web/src/ui/agent/gui/issue/`: 左栏新入口 Issue (`#/agent/gui/issues/<号>`), 宽屏左列表右详情, 窄屏二选一。状态用 SVG 图标 + 文字 + 颜色一起表达 (打开 = 圆环加点, 完成 = 对勾描线动画, 不打算做 = 虚线圈加斜杠), 标签用仓库标签色。状态切换滑块, 列表进出与选中条用 motion 动画, 评论串竖线描线; 系统减弱动效时直接到终态。加载用同形骨架, 空列表区分 "筛选下没有" 与 "一个都没有", 出错带原因提示与重试。
- 存的视图 (按项目存本机), 标签 / 指派弹层 (`NamePicker`, 可复用的多选弹层), 新建对话框。
- 交给 Agent 做: 新会话页预填 "处理 issue #n: 标题 + 链接 + 正文", 建好后会话与 issue 关联; 会话顶栏显示 #号 (点回详情), 详情列出关联会话。
- 验证: `tools/e2e-agent-issue.mjs` 14 项 (假 gh), `agentgui/issue.check.ts` 16 项, 浏览器 `/tmp/r27-shot.mjs` 16 项全过。截图 `r27-issues-list.png`, `r27-issues-filter.png`, `r27-issue-detail.png`, `r27-issue-dropped.png`, `r27-issue-to-agent.png`, `r27-issues-narrow.png`, `r27-issue-narrow-detail.png`。
- 未做: 输入框 @issue 引用, GitHub 以外的 tracker。

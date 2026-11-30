# 90 Evidence: 终端多标签 / 断线续连 / 文件侧边栏 收尾 (#206, 分支 feat/term-tabs)

## 这一轮做的

- 合入 feat/term-tabs (ad8461f) 与最新 origin/main; `App.tsx` 冲突: 保留窄屏只渲染终端页, main 新增的 `ShareSheetHost` 只在非终端独占时挂。
- 文档: `docs/features/terminal.md` 重写终端部分 (断线不丢会话, 文件侧边栏与传输, 帧表, 字体图标来源与许可, 窄屏, 安卓要点, 测试)。
- 规范: 根 `AGENTS.md` 与 `client/web/AGENTS.md` 写明终端页是 "Web 只做电脑宽度" 的唯一例外, 改它要截 1440 与 390 两种宽度。
- 截图自检发现并修: 文件树标题 "资源管理器" 在默认宽度下折成两行 (改成单行截断)。
- 补齐 issue 里的 Web 待办: 终端内查找 (`ui/term/FindBar.tsx`, Ctrl+Shift+F, 回车 / Shift+回车, Esc 关闭; 快捷键在 xterm 之前截下, 不发给 shell); 文件树状态保持 (`term/tree-state.ts`, 每个标签的根目录与展开目录存 sessionStorage, 刷新后照原样恢复, 关标签时清掉); 失败或取消的上传在会话在线时删掉主机上的 `.hxpart` (`term/transfers.ts`)。

## 命令 (合入 origin/main 4ed912a 之后的工作树)

- `npm run typecheck`: 退出码 0 (protocol, server, web)。
- `npm test -w server`: 465 通过, 0 失败。
- `BASE=origin/main npm run check:plugins`: 退出码 0。
- `npm run build -w client/web`: 通过 (600 KB 主包警告是原有的)。
- `client/web/src/agentgui/*.check.ts`: 全部通过。
- `npm run e2e:agent`: 退出码 0。
- `tools/e2e-term.mjs` (wrangler dev --local, 新数据目录): 29 项通过, 0 项失败 (含断开重连不丢不重, fs 上传下载比对)。
- `.github/scripts/env_doc_check.py`: 一致。
- 改动涉及的 ts / tsx / mjs 文件都不超过 500 行 (`server/src/hub.ts` 499 行, 下次动它要先拆)。仓库没有 Prettier 配置, 按原样行数计。

## 截图 (vite dev 代理到本机 wrangler dev + 本机探针, HOME 指向临时目录, ink 皮肤)

- 1440 暗: [中文 / Nerd 图标 / 框线](shots/t1-desk-1440d.png), [文件树](shots/t2-desk-tree-1440d.png), [刷新后自动接回, 不用再输密码](shots/t5-reload-1440d.png), [查找命中](shots/f1-find-1440d.png), [查找无结果](shots/f2-find-miss-1440d.png), [刷新前展开的目录](shots/t10-tree-before-reload-1440d.png), [刷新后照原样恢复](shots/t11-tree-after-reload-1440d.png)。
- 1440 亮: [终端](shots/t6-desk-1440l.png)。
- 断线: 输出途中 `kill -9` 掉本机 Hub (workerd) 再重启: [重连中](shots/r3-hub-down-1440d.png), [接回后 1 到 15 每行恰好一次](shots/r4-hub-back-1440d.png)。
- 390 暗: [手机宽度入口](shots/n0-gate-390d.png), [终端](shots/t7-narrow-390d.png), [文件树抽屉](shots/t8-narrow-drawer-390d.png), [软键盘弹出 (可视区 480 高) 快捷键行仍在](shots/t9-narrow-kbd-390d.png)。
- Agent GUI 抽屉终端 (`ui/agent/gui/Terminal.tsx`) 在 xterm 6 下: [`?agmock` 打开, 输入, 回显](shots/a1-agent-gui-terminal-1440d.png), 页面无报错。
- 结论: 中文按双宽对齐, Nerd 图标与框线连续, 无乱码; 所有截图页面无 pageerror。

## 没验证到的

- 390 宽度的截图用的是 DOM 渲染器 (`--disable-webgl`): 无头 Chromium 在手机模拟 (is_mobile + DPR 2) 下 swiftshader 的 WebGL 画布是空的, 同样 DPR 2 的电脑宽度与 DPR 1 的窄屏都正常, 判断是无头软件渲染的问题, 真机需要看一眼。
- 浏览器 `context.set_offline` 断不掉已有 WebSocket, 所以断线截图改用杀 Hub 进程。
- 文件夹拖拽上传与 tar.gz 下载只有 e2e 的单文件上传下载覆盖, 页面上的拖拽没有自动化 (Playwright 不能合成带目录的 DataTransfer)。

## 追加: 探针一键更新与更新保护 (2026-12-01)

起因: 主人在主机页点了更新, 开了 Agent 的探针全部起不来。日志: `Cannot find module probe-agent-acp2.mjs imported from probe-agent-runtime.mjs`, systemd 每 5 秒拉起一次又崩 (到 43 次)。旧的远程更新只按本机已有的文件名下载, 新版新增的模块没下, 而且是先换文件再退出, 新版起不来没有回退。本机 loli 已手工补上缺的文件, 恢复在线。

改法见 `docs/features/terminal.md` 的 "远程更新": 下载到 `.update/` → 同一个 node 自检 → 通过才备份到 `.prev/` 再换 → 开机保护连续 3 次起不来换回旧版; 开机按 `install.sh` 清单补齐缺的模块; 终端 / Agent 模块加载失败不拖垮探针。`PROBE_VERSION` 升到 4。

命令 (合入 origin/main 之后):

- `npm run typecheck`, `BASE=origin/main npm run check:plugins`, `npm run build -w client/web`, env 总表: 全过。
- `npm test -w server`: 491 通过, 0 失败 (新增 `probe-update.test.ts` 4 项: 自检失败不动文件, 通过才换上, 开机补齐, 开机保护回退)。
- `tools/e2e-probe-update.mjs` (wrangler dev --local + 守护循环跑的旧版探针): 9 项通过 (下载进度, 自检后重启, 新版 pv 回来, 没有报错, 旧版在 .prev, 稳定后清标记)。
- `tools/e2e-term.mjs`: 29 项通过。

截图 (两台旧版探针 nas-01 / build-02, 1440 暗): [整页提示 + 全部更新](shots/u1-stale-banner-1440d.png), [更新中整体进度与每台阶段](shots/u2-updating-1440d.png), [完成](shots/u3-done-1440d.png)。更新中的主机重启那几秒仍按在线显示, 卡片不跳到离线区。

## 追加: 桌面分栏 (2026-12-01)

终端页工具栏 "向右分栏" (至少两个标签): 左右各显示一个标签, 点进哪一栏焦点就到哪一栏 (顶边一道高亮), 点标签换的是焦点那一栏, 文件树跟着焦点那一栏; 分栏时新开的标签放进焦点栏; 关掉一边另一边占满; 窄屏不分栏。状态在 `term/tabs.ts` (split, focus)。

截图: [分栏, 两边各自 stty size 按半宽](shots/s1-split-1440d.png), [取消分栏](shots/s2-unsplit-1440d.png)。

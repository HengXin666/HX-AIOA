# 90 Evidence: hxoa 插件能新建 home 库, 云 Agent 的本机工作区也能看和配 home 库

## 问题

线上只有一个工作区 (hxoa-ws) 时, "关联 home 库" 的可选项是空的, 界面只剩 "不关联", 既设不了也建不了。hxoa 2.9.0 本身没有 "新建 home 库" 接口, 面板也只能选已有工作区。

## 这一轮做的

- 协议 `plugin-hxoa.ts`: `PATH_HXOA_WS_HOME`, `HxoaNewHome`, `parseHxoaHomeName`, `hxoaParentDir`, `hxoaHomeDefault` (`<工作区名>-home`)。
- 服务端: `POST /api/v1/hxoa/{id}/workspaces/{ws}/home` `{name}`, 用 hxoa 远程管理已放行的三个接口拼出来: 同级目录 `mkdir` (已有同名文件夹就直接用), `POST workspaces` (不开 workers, 允许执行), `PATCH workspaces/{ws}` `{home}`; 关联失败时删掉刚加的工作区, 目录不删。不需要改 hxoa。
- Web: 关联 home 库拆到 `ui/resources/HxoaHome.tsx` (`HxoaHomePick`, `hxoaHomeNote`), Select 里多一项 "新建 home 库...", 展开输入文件夹名并显示会建在哪; 资源页工作区与云 Agent 对话里的 "本机工作区" 浮窗共用。浮窗里显示当前工作区的 home 库状态, 令牌标 "自动配对" / "带 home 库"。
- 安卓: 同样拆出 `ui/hxoa/HxoaHomePick.kt` (`HomePickRow`), Chip 里多 "+ 新建 home 库" (对话框填名); 云 Agent 的 `CaHxoa.kt` 浮层显示 home 库状态并能配; 纯逻辑 `homeDefault`, `parentDir`, `homeNameOk`, `homeNote` 在 `HxoaHome.kt`, 单测 `HxoaHomeTest`。
- 文档 `docs/api/hxoa.md`, `client/web/AGENTS.md`; 两个 mock 截图台 (`?hxmock`, `?camock`) 补了新接口, `?camock` 换成只有一个工作区的 hxoa 2.9.0, 对应线上情形。

## 命令

- `npm run typecheck`: 退出码 0。
- `npm test -w server`: 493 项全部通过 (`hxoa.test.ts` 新增 "新建 home 库": 调用顺序与参数, 同名文件夹复用, 关联失败回滚, 未知工作区 404)。
- `npm run build -w client/web`: 通过。
- 安卓: 本机没有 JDK / 安卓 SDK, 以 PR 的安卓构建 (`:app:testDebugUnitTest` + `assembleRelease`) 为准。

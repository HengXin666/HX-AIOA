# 90 Evidence: hxoa 插件对齐 hxoa 2.9.0 (关联 home 库), 两端界面改用组件库

## 这一轮做的

- 协议 `plugin-hxoa.ts`: 工作区带 `home` (关联的 home 库), 连接令牌带 `home` (配对的 home 库令牌) 与 `auto` (配对时自动建的); `PATCH workspaces/{ws}` 收 `home` (`""` 取消关联); 新增 `HXOA_HOME_SINCE`, `hxoaAtLeast`, `hxoaHomeChoices` (规则同 hxoa: 不能关联自己, 被当 home 库的不能再关联, 已关联 home 库的不能当别人的 home 库)。
- 服务端 `hxoa/service.ts`: 状态里透传 `home` / `auto`, 密钥照旧不下发。
- Web `ui/resources/Hxoa.tsx` + 新拆的 `HxoaWorkspace.tsx`: 接入, 工作区, 连接, 选目录都改成 `ItemGroup` / `Item` / `Collapsible`, 去掉手写 `<button>` `<ul>` 和 div 拼的卡片; 工作区点开后有 "关联 home 库" 选择 (hxoa 低于 2.9.0 时提示升级), home 库里自动配对的连接标 "自动", 配了 home 库的连接次行写 "带 home 库登录"。新增 `?hxmock` 截图台。
- 安卓 `ui/hxoa`: 工作区详情改用 `SectionTitle` + `ListGroup` + `HomeRow` + `FlatSwitch` + `HxButton`, 去掉自绘的圆角底与圆形按钮; 新增 "home 库" 一组 (点开用 `Chip` 选); 工作区列表行改 `HomeRow`, 右侧标 "home: X" / "home 库"; 规则在 `HxoaHome.kt`, 单测 `HxoaHomeTest`。

## 命令

- `npm run typecheck`: 退出码 0。
- `npm test -w server`: 全部通过 (`hxoa.test.ts` 7 项, 含 home 字段透传, 取消关联转发, 版本门槛与可选项)。
- `client/web` 的 pview 自测, `npm run build -w client/web`: 通过。
- 安卓: 本机没有 JDK / 安卓 SDK, 以 PR 的安卓构建 (`:app:testDebugUnitTest` + `assembleRelease`) 为准。

## 截图 (`?hxmock`, 1440 暗)

- [项目库: 关联 home 库, 连接带 home 库登录](shots/h1-project-1440d.png)
- [home 库: 谁在用它, 自动配对的连接](shots/h2-home-repo-1440d.png)
- [添加工作区: 选目录改用 Item 列表](shots/h3-pick-dir-1440d.png)
- 页面无 pageerror / console error。

# 列表行与设置项 (list-row, #535 #536)

一条规则: 一行就是一个 `KitRow`, 一组行就是一个 `KitRowGroup`。两端同名, 所有列表行, 设置项, 群信息行, 插件列表行都用它; 页面里不再自己拼行 (Web 不直接用 HX-UI `Item`, 安卓不另写 `XxxRow` 去拼 `Row` + 点击 + 内边距)。

## 一行长什么样

```
[media]  标题                         当前值  [标签]  [› / ⌄ / ⌃]  [actions]
         次行 (一两句说明, 或一排小事实)
```

- 行首 media: 线条图标 (安卓 `GlassGlyph`, Web `media` + `icon`) 或头像 (`KitAvatar` / `PersonAvatar`)。可以没有。
- 标题: 单行, 超出省略号。危险行 (删除, 退出, 移出) 标题红色, 不画箭头。
- 次行: 灰色小字, 默认 1 行 (说明类给 2 到 3 行); 数据行可换成一排小事实 `facts`。
- 右侧当前值: 设置项是灰色的当前选择 ("跟随系统", "90 天"); 数据行是带语气色的数值 (tone)。
- 标签 badges / tags: 状态 ("已过期", "在听", 身份), 至多两个; 行尾有 › 时标签与当前值同一行, 排在 › 前 (两端一致)。样式两端同一种胶囊 (#600): 中性描边, 正文色字, 语义色只在字前的圆点上 (Web HX-UI `Badge variant="outline" dot`, 安卓 `KitTagChip`); 状态已在胶囊里时次行不再写一遍 (如 "在听" 不在次行写 "正在监听")。
- 尾部 actions: 开关, ⋯ 菜单, 少量图标按钮; 设置页常显, 列表里悬停才出 (Web `reveal="hover"`); 行右侧有状态标签又要悬停 ⋯ 时用 `reveal="swap"` (⋯ 悬停时盖在标签位置, 平时不占位, 标签与别的行同一列, 如右栏 Agent 行)。例外 (#612): 插件界面的行写了 `row.pin` 时, 至多 3 个操作常显, 位置按端: Web 在行尾 (`actions`), 安卓在行下 (`below`, 手机宽度放不下一排); 一律中性小按钮, 危险的先 `KitConfirm`; 这种行不再就地展开 (两端都不画 ⌄, 协议拒收 pin 行再带 `detail` / `links` / `toggle`), 所以仍是一行一种点法; 用于对齐 hxoa 本机面板的令牌行 (连接提示 / 合并 / 删除), 别的行仍收进点开或 ⋯。切点 `ui.pview.row.pin`。
- 色条与系列色: 一行或一张卡代表一个对象 (Agent, 主机, 群) 时可以带一条系列色, 插件界面写 `series` (第几号, 超出循环); 两端按同一张表取令牌 (协议 `THEME_SERIES`, Web `SERIES`, 安卓 `THEME_SERIES` / `AioaColors.series`, 都由 `design/theme.json` 的 `tones.series` 生成), 同一个对象各处同色就用协议 `viewSeriesOf(id)` 算号。

## 一行只有一种点法

| 点了做什么 | 写法 | 箭头 |
| --- | --- | --- |
| 去另一个地址 (子页, 会话, 详情页) | Web `href` (站内地址, 左键前要关弹层就再给 `onOpen`; 中键与 Ctrl / Cmd 点开新标签页, #856), 安卓 `onClick` + `end = { MetaChevron() }` | › |
| 进不换地址的下一层 (弹层, 抽屉) | Web `onOpen`, 安卓同上 | › |
| 改一个选项 | Web `menu` (菜单内容), 安卓 `MenuRow` (内部就是 KitRow) | ⌄ / ⇅ |
| 就地展开看详情 | Web `open` (展开内容), 安卓 `open` + `detail` | ⌄ / ⌃ |
| 开关 | 尾部放开关 (Web `actions={<Switch/>}`, 安卓 `end = { FlatSwitch(..) }`), 安卓整行点也切换 | 无 |
| 只看 | 什么都不给 | 无 |

同一个对象在任何页面都是同一种行, 点它的结果处处一样 (原则 1)。Web 上凡是换地址的点击都是真链接 (`<a href="#/...">`, 行用 `href`, 按钮用 `Button asChild` 包 `NavLink`, `client/web/src/app/nav-link.tsx`, 切点 `ui.nav.link`), 不在 `onClick` / `onOpen` 里调 `nav` / `go` / `location.hash`; `tools/check-nav-links.ts` (`check:kit`) 守, 先建再进 (新建会话, 私聊) 这类动作在它的 `ALLOW` 里写理由。不要一行里既能点开又放一排按钮; 次要操作收进 ⋯。

## 组件

| | Web (`client/web/src/ui/kit/rows.tsx`) | 安卓 (`client/android/ui/.../kit/KitRow.kt`) |
| --- | --- | --- |
| 行 | `KitRow` | `KitRow` |
| 组 | `KitRowGroup` (空时给一句空态, `empty={false}` 不画) | `KitRowGroup` (琉璃板, 行间不画线) |
| 标题 / 次行 | `title` / `sub` / `lines` | `title` / `sub` / `subLines` |
| 行首 | `media` (+ `icon` 表示线条图标) | `lead` |
| 当前值 | `value` + `tone` (给 tone 才是数据色) | `value` + `valueTone` / `valueColor`, 右下小字 `status` |
| 标签 / 小事实 | `badges` / `facts` | `tags` / `facts` |
| 尾部 | `actions` (+ `reveal`: `always` / `hover` / `swap`) | `end` |
| 点法 | `onOpen` / `menu` / `open` / `href` (链接行, `external` 新窗口) | `onClick` / `onLong` / `open` + `detail` |
| 状态 | `danger` `dim` `active` `size` | `titleColor` `dim` `selected` `indent` `pressTint` |
| 常驻下方 | `below` (细进度条与小链接, #779; 里面要点的件自己盖过整行点击) | `below` (进度, 按钮) |
| 自测标记 | `mark` (主操作) / `attrs` (整行 data-*) | 无 |

便捷写法只转给 KitRow, 自己不画东西: Web `MenuRow` (`ui/project/parts.tsx`, 选项表 -> `menu`), 安卓 `MenuRow` (`SettingMenus.kt`), 安卓设置页 `NavRow` / `ActionRow` / `SwitchRow` / `InfoRow` (`ui/settings/SettingsKit.kt`, 迁移中, 逐页换成 KitRow 后删掉)。

## 对标主流 IM

- 微信 / Telegram 设置与群信息: 一行 = 图标 + 名称 + 右侧灰色当前值 + ›; 开关行没有箭头, 整行点切换; 危险操作在页底单独一行, 红字, 二次确认。
- 飞书 / Slack 成员与文件列表: 头像 + 名称 + 次行; 私聊, 更多等操作悬停才出现, 不常驻。
- 共同点: 一行只有一个主操作; 当前值写在行上, 改值点开再选, 不在页面上平铺表单。

## 不要

- 用 div / `Item` / `Row` + `clickable` + `padding` 自己拼一行; 自己画分隔线 (行间靠留白, 不画线)。
- 一行里常驻一排按钮, 或同时给 onOpen 和 open。
- 当前值用彩色 (语气色只给数据行的数值)。
- 为某一页加一个 "XxxRow" 组件; 缺能力就给 KitRow 加一个可选参数, 两端一起加。

## 守卫

`pnpm run check:kit` 末尾跑 `tools/check-list-row.ts`: Web 页面 (kit 目录外) import `@hx/ui/ui/item` 报错; 安卓 App 页面里没用 KitRow 的 `@Composable fun XxxRow(` 报错, `HomeRow(` 报错。还没迁的列在脚本的 `WEB_ALLOW` / `ANDROID_ALLOW` (注释 `迁移中 #535`), 只减不增。

## 迁移状态

- [x] 安卓 kit: `MetaRow` / 旧 `KitRow` 合成一个 `KitRow` (`KitRow.kt`), `MetaGroup` 改名 `KitRowGroup`, `HomeRow` 只剩转给 KitRow 的旧名 (画廊与截图在用)
- [x] 安卓 App: 全部 `MetaRow` 调用 (约 50 个文件) 与 `HomeRow` 调用 (9 个文件) 换成 KitRow; 设置页 `ActionRow` `SwitchRow` `InfoRow` 不再自拼 Row; 主题选择 `ChoiceRow`, 代理节点 `NodeRow` 换成 KitRow
- [x] Web kit: `KitRow` 加 `media` `icon` `onOpen` `menu` `actions` `danger` `active` `size` `lines` `mark` `attrs`; `KitRowGroup` 收任意子节点
- [x] Web: 删 `project/parts.tsx` 的 `SettingRow` 与 `chat/MenuRow.tsx`, 删 Agent GUI 设置的 `SettingRow` / `Rows`; 项目设置, 工作区设置, 成员, 邀请, 插件源, 群信息 (设置, 成员, 文件, 搜索, Agent), 群资料机器人, 发件人, 邮件设置, 外接令牌 (令牌, 过滤器), 主机管理, hxoa 令牌行换成 KitRow
- [x] Web: 右栏群公告 `Inspector`, 总览图层 `overview/Layers`, 提示词导航 `me/Prompts`, 插件链接行 `pview/ViewList`, `docker/DockerList` `DockerDetail` (事实行: 名称一行, 值在次行), 令牌预览 `me/ctx/CtxPreview`, 云 Agent 行 `chat/AgentRow` (返回 KitRow), 切换弹层项目行 `chat-list/ProjectSwitch`, `project/NewProject`, 页面横幅 `shell/PageAlerts` 换成 KitRow / KitRowGroup; KitRow 加 `href` + `external` (链接行) 与 `arrow` (切换器的行不画 ›); `WEB_ALLOW` 清空
- [x] 安卓: GitHub 仓库 / 分支 / 运行行, `OneRow` (改成只转给 KitRow), 总览旧设备行, 动作弹层与邮件弹层行, 邮件列表 (一封信一行 KitRow, 主题与要点在次行, 未读与封数是标签), 邮件账号, 发件人弹层, 云 Agent 账号, hxoa 令牌, 动态链接与标签编辑, CF 额度 (有拆分时就地展开), 待办事实行换成 KitRow; `ANDROID_ALLOW` 清空
- [ ] 安卓设置页便捷写法 `NavRow` 等调用换成 KitRow 后删掉 (守卫按转发件放行, 不在白名单里)

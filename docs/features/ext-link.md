# 聊天里的外部链接胶囊 (#1852)

群议题 #25978 里 Heng_Xin 要的: 外部链接也做成议题胶囊那样一眼看懂; 全在用户本地计算提取, 不发请求, 不耗服务端额度, 不新增轮询; 保存的仍是 URL 格式; 几种版式设置里可选可预览, 推荐胶囊当默认 (2026-12-27 定); 分期照 issue 补齐的结论走; Web 标题顺手写进本地 kv; Web 与安卓同名同值。

## 拆字段 (协议 `protocol/src/v1/ext-link.ts`, 安卓 kit `ExtLink.kt` 同一套)

站点规则表 `EXT_LINK_RULES` (切点 `chat.link.rules`), 按顺序试: 本站 (`#/chat/<群>` 与 `#/chat/<群>/topic/<号>`) → github.com → 文档站 → 兜底 `域名/路径`。例子两端读同一份 `ext-link.cases.json` (`server/test/ext-link-1852.test.ts`, `ExtLinkShotTest`)。

| 网址 | 短名 | 补充 |
| --- | --- | --- |
| `github.com/HengXin666/HX-AIOA/pull/1836` | `HX-AIOA #1836` | 本机有标题时画标题 |
| `.../blob/main/protocol/src/v1/topic-ref.ts#L7` | `topic-ref.ts:7` | `HX-AIOA · main` |
| `.../commit/0b27b12b...` | `HX-AIOA@0b27b12` | |
| `.../actions/runs/52004526258` | `HX-AIOA 运行` | 本机有时画工作流名, 否则 `#号` |
| `github.com/HengXin666/hxoa/releases/tag/v2.31.25` | `hxoa v2.31.25` | |
| `developers.cloudflare.com/durable-objects/` | `Durable Objects 文档` | 域名 |
| `deepwiki.com/HengXin666/HX-AIOA` | `deepwiki.com/HengXin666/HX-AIOA` | |
| 本站 `#/chat/100008` | 本机群名 | |
| 本站 `#/chat/100008/topic/25978` | 走议题引用 (`议题#25978` 的胶囊) | |

作者写了链接文字 (`[这个 PR](...)`) 时用作者的文字当短名。代码里的网址不认。

## 本机标题 (只读本机已有的, 没命中不补)

- Web: 打开过的 GitHub 页 (`ui/resources/Github.tsx` 拉到的 PR / issue / 运行 / 历史) 顺手记进 `core/ext-links.ts`, 按账号存 IndexedDB 库 `aioa` 表 `kv` 键 `u:<uid>:extlink` (最多 2000 条), 刷新后还在。
- 安卓: `ui/chat/ExtLinkStore.kt` 读打开过的仓库缓存 `filesDir/api-cache/gh-repo-<owner>_<repo>.json` (每个仓库读一次本机文件)。
- 群名读本机群列表, 议题标题读议题引用的本机数据。
- 不抓 `og:title`, 不取 favicon (图标是内置字形), 不加轮询, 服务端不改, CF 0 新增请求。

## 版式与开关 (外观 → 外部链接, 两端同名同值)

`extLink`: `pill` 胶囊 (推荐, 默认) / `compact` 紧凑 / `link` 文字链 / `raw` 原样网址 (改前的样子)。开关 `extLinkTitle` (胶囊带本机标题), `extLinkCard` (悬浮 / 长按详情), `extLinkSite` (本站链接画成站内胶囊), 默认都开, 只存关掉的。Web 存本机外观 (localStorage `aioa.appearance`), 安卓 `appearance.json`。设置下面带预览 (别人一条 + 自己的气泡一条)。

## 画法 (切点 `ui.chat.message.link`, 详情卡 `ui.chat.message.link.card`)

两端同名件 `KitExtLink` / `KitExtLinkCard`。点开去哪不变: Web 仍是原 href (新标签页, 中键 / Ctrl 照旧), 安卓仍走 `LocalUriHandler` (`ui.link.open` → 内置浏览器)。复制 / 转发 / 引用 / 通知 / Agent 读到的都是原文; 胶囊的 `url` 也是消息里的原文 (#1991), 详情卡 "复制链接" 与打开都用它, 规范化只用来拆字段。

真实域名 (#1991, 协议 `extLinkHostHint`, 安卓 `ExtLinks.hostHint`): 作者写了链接文字 (本站群 / 议题除外), 或文档站 (短名由路径拼出) 时, 胶囊 / 紧凑 / 文字链都在名字后面跟一段不省略的灰字域名, 链接文字伪装不了站点; 裸链接的短名已含域名, 不重复。截图: Web `/?chatmock&extlink[&extlook=compact|link|raw][&theme=light]`, 设置 `/?mock=settings&hash=%23/me/look`; 安卓 `ExtLinkShotTest`。

## 入口与分期

第一期 (本次): Web `MessageText` (群聊 / 私聊正文, 议题内页, 回合卡与聚合卡正文段) 与合并转发 `BundleView` (原来是纯文本, 改走 `MessageText`); 安卓 `MarkdownText` 的全部第一期入口 (群聊, 议题内页, 收藏, 合并转发 `Bundle.kt`, 事件详情 `EventSheet.kt` 等); Web 收藏 (#1991, 改走 `MessageText`, 定位挪到 "来源 · 时间" 那行, 与安卓一致)。议题内页 "关联" 按钮带标题时同样跟灰字域名 (#1991)。

第二期 (照旧画原文): 云 Agent 对话 (Web `MessageParts.richText`, 安卓 `CaMessages.kt` 传 `extLinks = false`), Agent GUI 其他 Markdown, 信息流文章正文 (`ArticleView.tsx`, `FeedView.kt`), 插件详情 readme (`Detail.tsx`, `PluginDetailPage.kt`)。

不改: GitHub 资源页 / KitRepoChip (已结构化, 作为标题来源), 信息流卡片, 文件 / 媒体卡, 个人页仓库行, 邮件 HTML, 通知栏, 代码里的网址; 群公告摘要行也不改。

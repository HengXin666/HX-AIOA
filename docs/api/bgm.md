# 番剧记录插件 (bgm.tv) 接口

插件 `hengxin666.bgm` (#910), L2a, 按账号独享。第一版只读, 只做动画。类型与路径常量在 `protocol/src/v1/plugin-bgm.ts`, 代码在 `server/src/bgm/`。

## 连接

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/bgm/status` | `BgmStatus`: `linked`, `via` (`oauth` / `pat`), `user` (bgm 用户名), `expiresAt`, `oauth` (部署是否配了 bgm 应用)。永不带令牌 |
| POST | `/api/v1/bgm/oauth/start` | 发一次性 state (10 分钟), 回 `{ url }`, 客户端打开它跳 bgm.tv 授权 |
| POST | `/api/v1/bgm/oauth/callback` | 体 `{ code, state }`。bgm 跳回 `BGM_REDIRECT_URI` (客户端回调页) 后, 客户端带登录态把两者交过来; 服务端校验 state 属于本账号且未过期, 用 client_secret 换令牌, 读 `/v0/me` 得用户名后加密保存 |
| PUT | `/api/v1/bgm/token` | PAT 兜底, 体 `{ token }`; 先读 `/v0/me` 验证, 能读才存 |
| DELETE | `/api/v1/bgm/token` | 断开, 连接与本账号的收藏缓存一起删 |

- 回调页地址只读服务端配置, 不收客户端传的, 防止把 code 引到别处。回调走客户端页面而不是服务端公开路由: 浏览器从 bgm 跳回时不带 AIOA 登录态, 由已登录的客户端提交才能把授权绑到正确账号。
- 令牌与 refresh 用 `TOKEN_SECRET` (缺了退回 `AUTH_TOKEN`) 派生的密钥 AES-GCM 加密, 命名空间与 gh 插件分开; OAuth 令牌到期前 1 天在下次读收藏时自动续。
- 界面落点: 设置段只显示 "已连接 · 用户名 · 方式 · 到期" 与 "断开", PAT 输入框提交后清空, 不提供查看或复制令牌。

## 只读接口

回包都是 `BgmReply<T>`: `{ data, at, stale?, error? }`。

| 方法 | 路径 | data |
| --- | --- | --- |
| GET | `/api/v1/bgm/calendar` | `BgmDay[]` 每日放送, 缓存 6 小时, 全站共用 |
| GET | `/api/v1/bgm/search?q=&limit=&offset=` | `BgmPage<BgmSubject>`, 只搜动画; `q` 1 到 64 字, `limit` 最多 30; 缓存 30 分钟, 超过 1 天的搜索缓存清掉 |
| GET | `/api/v1/bgm/collections?type=&limit=&offset=` | `BgmPage<BgmCollection>` 我的动画收藏, `type` 1 想看 2 看过 3 在看 4 搁置 5 抛弃; 缓存 5 分钟, 按账号 |

## 授权回调页 (#931)

`BGM_REDIRECT_URI` 填 Web 根地址加 `?bgm=callback` (如 `https://aioa.example/?bgm=callback`), bgm 应用后台登记同一个地址。bgm 跳回时追加 `code` 与 `state`, Web 整页换成回调页 (`client/web/src/ui/bgm/OAuthCallback.tsx`, 规则在 `oauth-model.ts`):

- 宽屏: 没登录先登录, 然后带登录态 `POST /api/v1/bgm/oauth/callback` 交 code 与 state; 交之前就把参数从地址去掉 (state 一次性, 刷新不会再交)。成功页 "已连接 Bangumi 账号 xx" + "回到番剧记录" (`#/plugins/hengxin666.bgm`); 失败页说清原因 (state 过期或不是本账号, bgm 拒绝, 连不上, 部署没配应用, 登录失效) + "回番剧记录重新授权"。用户在 bgm 拒绝授权时 (`error`) 直接给失败页。
- 手机: 先深链 `hxaioa://bgm/callback?code=..&state=..` 交给安卓 App, App 用自己的登录态完成连接, 提示结果并打开番剧记录 (`BgmOAuthLink`)。1.5 秒后页面还在前台 (没跳回 App) 就给兜底: "在 App 里完成" 或 "在浏览器里完成" (浏览器已登录时同宽屏, 出成功页)。

## 集数格子与单集状态 (#942)

`server/src/bgm/episodes.ts` 给详情页的集数段 (`svc.eps.nodes(账号, 条目)`, 由 detail.ts 在 "我的" 段之后接上, 只在已连接且读得到我的状态时出), 动作前缀 `ep.` 由 `actPage` 转给它, 回包带回详情页:

- 格子节点 `grid` (协议 1.5, 两端 KitCellGrid): 一集一格, 标签是集号; 看过高亮, 待写回右上角色点, 未放送 (东八区今天之后) 变淡; 读屏说明 "第 n 集 · 看过 / 没看 · 待写回 · 某日放送"。
- 点一集 `ep.mark {subject, ep, done}`: 先记本地待写 (表 `eps`, 按账号与章节 id 一行, 记最新状态), 再 `PUT /v0/users/-/collections/-/episodes/{id}` (type 2 看过, 0 取消); 写上清待写并作废收藏缓存, 失败留着带原因, 401 提示重新连接, 待写不丢。断开不清, 删号清。
- 批量 `ep.upto {subject, upto}`: 走进度写入 (把第 1 到 n 集里没标的一次标看过)。
- 有待写时段首给 "待写回" 警告条与 `ep.sync` 重试 (单集与进度待写一起重试)。
- 未连接只给 "连接 Bangumi" 引导 (配了应用时直接跳授权), 不出格子; 读不到章节给错误条与重试, 授权失效给重新连接。

## 今日更新提醒 (#956)

视图 `hengxin666.bgm.today` (`server/src/bgm/remind.ts`), 挂到总览卡片 (`overview.card`, mounts `hengxin666.bgm.card`), 也是插件面板第一项:

- 今日更新 = 在看 (type 3) 里出现在 bgm 今日放送 (按东八区星期) 的番; 本地待写的进度叠上去。待看 = 还没看到总集数的 (不知道总集数也算)。
- 两格数字 "今日更新 n 部 / 待看 n 部"; 列表最多 4 部 (待看在前), 每部 "看到 9/28 集" + "看完第 10 集" (`remind.next`, 走进度写入), 多的在末行说 "还有 n 部"; 最后一行开关 `remind.toggle {on}`。
- 关掉: 只留开关行, 不再查 bgm; 开关存本插件表 `remind` (只有关掉的账号有一行), 删号清。
- 未连接: 一行淡色提示, 不查。bgm 连不上 / 授权失效: 一行淡色提示 + 开关, 不出红条和重试 (失败静默), 下次刷新再试。
- 刷新: 视图 `refresh.everySec = 1800`; 放送表缓存 6 小时, 在看 5 分钟, 打开卡片基本不直打 bgm。

## 进度写入 (#927)

| 方法 | 路径 | 请求 | 回包 |
| --- | --- | --- | --- |
| POST | `/api/v1/bgm/progress` | `{ subject, ep? }` 看完第 `ep` 集; 不带 `ep` 是重试这部番的待写 | `BgmProgress` `{ subject, ep, synced, error? }` |

- 先记本地待写 (按账号, 一部番一行, 连点记最新一集), 再写回 bgm: 读这部番正片的章节收藏, 把第 1 到 `ep` 集里还没标的一次 PATCH 成看过 (bgm 顺带重算完成度)。
- 写上了清待写并作废这个账号的收藏缓存; bgm 报错或连不上时待写留着, 回 `synced: false` 与原因, 不报错; 令牌失效回 `bgm_bad_token`, 待写同样留着。断开连接不清待写 (重新连接后还能写回), 删号清掉。`ep` 超过 bgm 上的正片集数直接拦下并丢掉这条待写。

 过期才取 bgm; 取不到时有旧数据就回旧数据并带 `stale: true` 与 `error`, 界面照常显示并提示; 一份都没有才报错。
- 错误码: `bgm_unavailable` (bgm 连不上或报错, 502), `bgm_unlinked` (没连接), `bgm_bad_token` (令牌无效或过期, 重新连接), `bgm_bad_state` (授权过期或不是本账号发起), `bgm_oauth_off` (部署没配 bgm 应用, 用 PAT)。
- 封面只保留 `lain.bgm.tv` 的地址并统一成 https。出网只放行 `api.bgm.tv`, `lain.bgm.tv` 与换令牌必须的 `bgm.tv` (`/oauth/access_token` 在主域)。

## 界面 (#917)

界面 `hengxin666.bgm.page` 挂在插件空间面板, 全部由服务端拼组件树 (`server/src/bgm/view.ts`), 两端不写插件专属代码。

- 未连接: 部署配了 bgm 应用时主按钮是 "跳转 bgm.tv 授权" (发一次性 state, 回授权链接); 同意后 bgm 跳回客户端回调页自动完成连接 (见下); 回调页没接上时, 折叠段里粘贴跳回的整段地址完成连接 (查询串或 hash 里的 code 与 state 都认)。个人令牌兜底收在折叠段里, 没配应用时直接给。令牌只经表单提交一次, 界面任何地方都不显示。
- 已连接: "在看" 海报墙 (`posters`, 窄屏 3 列), 数据走 collections (type 3) 的读穿缓存; 一张海报是封面, 中文名, 次行评分 (没有评分写放送日), "看到 ep/总集数", 角标 "今日更新" (每日放送缓存, 按东八区星期) 或 "看完了"。账号段折叠, 只显示用户名, 方式, 到期与 "断开"。
- 空态说清原因; bgm 连不上有旧数据时顶部警告条加重试, 没有数据时错误条加重试; 授权失效提示断开重连。不白屏。
- 在看卡点按 = "看完第 n 集" (+1 写回, 见上); 看完了的卡不给。待写的进度先叠在卡上 (角标 "待写回"), 有待写时顶部警告条带 "重试写回"; bgm 已追上的待写自动清。只有已连接的在看墙带写入动作。
- 搜索与每日放送 (#932, `server/src/bgm/browse.ts`): 面板顶部是自动提交的搜索框 (两端对打字的字段防抖 `VIEW_AUTO_DEBOUNCE_MS` 400ms, 停顿后才搜), 结果是同一种海报墙, 标题带搜索词与条数, 取前 30 条; 在看墙下面是 "每日放送", 7 个标签页从今天排起 (东八区星期), 标签带条数。两块都是公开接口, 未连接也能用; 无结果, 报错, 旧数据各有界面, 重试按钮带上搜索词。
- 详情与加入 (#939, `server/src/bgm/detail.ts`): 搜索与放送的海报点开是详情 (大封面, 中文名 · 原名, 评分与人数, 排名, 集数, 放送日, 简介, 我的状态与进度); 在看卡点按仍是看完下一集。已连接给 "加入想看" "加入在看", 先记本地待写 (表 `want`) 再 POST `/v0/users/-/collections/{id}` 写回, 写上了作废在看与我的状态缓存, 写不上详情顶部 "待写回" 条带重试, 授权失效提示重连且待写不丢; 未连接给 "连接 Bangumi"。详情 `GET /v0/subjects/{id}` 按条目缓存 1 天, 我的状态 `GET /v0/users/{用户}/collections/{id}` (404 即没收藏) 按账号缓存 5 分钟。
- 我的评价 (#947, `server/src/bgm/review.ts`): 详情里已收藏的番有 "我的评价" 一块 (评分 ★n 与 bgm 的说法, 标签, 短评) 和折叠的 "改评价" 表单 (评分 0 到 10 选, 0 不打分; 短评至多 200 字; 标签空格或逗号分隔, 去重, 至多 10 个, 每个至多 20 字)。保存先记本地待写 (表 `review`) 再 `PATCH /v0/users/-/collections/{id}` (rate, comment, tags), 写上了作废我的状态缓存; 写不上 "评价待写回" 条带重试, 授权失效提示重连且待写不丢; 没收藏 (bgm 回 404) 清待写并引导先加入想看或在看; 未连接沿用 "我的" 一块的连接引导。
- 我的收藏 (#952, `server/src/bgm/shelf.ts`): 主页在看墙下 "我的收藏" 进收藏页, 顶部两个自动提交的下拉 (分类: 想看, 在看, 看过, 搁置, 抛弃; 排序: 评分, 更新时间, 放送日), 下面是那一类的海报墙, 卡片点开进详情。一类一次取至多 100 部 (collections 读穿缓存, 5 分钟按账号), 在服务端排序: 评分看我的评分, 没打分的排后面再看站内评分; 更新时间与放送日新的在前; 次行随排序换, 在看与看过带看到 x/y。超过 100 部时写明只排了最近更新的 100 部。未连接写明连接后才能看并给连接按钮; 空分类说清怎么加入; 报错给错误条与带分类排序的重试, 有旧数据提示后照常显示; 授权失效提示重连。

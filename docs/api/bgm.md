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

- 未连接: 部署配了 bgm 应用时主按钮是 "跳转 bgm.tv 授权" (发一次性 state, 回授权链接); 客户端回调页还没做时, 授权后把跳回的整段地址粘贴回来完成连接 (查询串或 hash 里的 code 与 state 都认)。个人令牌兜底收在折叠段里, 没配应用时直接给。令牌只经表单提交一次, 界面任何地方都不显示。
- 已连接: "在看" 海报墙 (`posters`, 窄屏 3 列), 数据走 collections (type 3) 的读穿缓存; 一张海报是封面, 中文名, 次行评分 (没有评分写放送日), "看到 ep/总集数", 角标 "今日更新" (每日放送缓存, 按东八区星期) 或 "看完了"。账号段折叠, 只显示用户名, 方式, 到期与 "断开"。
- 空态说清原因; bgm 连不上有旧数据时顶部警告条加重试, 没有数据时错误条加重试; 授权失效提示断开重连。不白屏。
- 在看卡点按 = "看完第 n 集" (+1 写回, 见上); 看完了的卡不给。待写的进度先叠在卡上 (角标 "待写回"), 有待写时顶部警告条带 "重试写回"; bgm 已追上的待写自动清。只有已连接的在看墙带写入动作。
- 搜索与每日放送 (#932, `server/src/bgm/browse.ts`): 面板顶部是自动提交的搜索框 (两端对打字的字段防抖 `VIEW_AUTO_DEBOUNCE_MS` 400ms, 停顿后才搜), 结果是同一种海报墙, 标题带搜索词与条数, 取前 30 条; 在看墙下面是 "每日放送", 7 个标签页从今天排起 (东八区星期), 标签带条数。两块都是公开接口, 未连接也能用; 无结果, 报错, 旧数据各有界面, 重试按钮带上搜索词。

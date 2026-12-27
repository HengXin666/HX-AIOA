# GitHub 直连 hxoad 契约 (#1354)

GitHub 插件的只读数据由 VPS 上的 hxoad 定时拉取, 存本机, 浏览器带总览只读令牌直连读, 不经 Worker / DO。云端只留低频快照 (3 小时一刷的分块快照, 见 `docs/deploy/cf-baseline.md` GitHub 趋势一行), 直连没落地或连不上时页面读它。形态照总览直连 (#1115, `docs/deploy/cf-budget.md`)。

## 鉴权

- 浏览器用总览同一把令牌: `GET /api/v1/overview/token` (每台设备每天 1 次, 本地缓存到过期前 10 分钟), 回应里的 `hosts[].base` 是可直连的 hxoad。
- 请求头 `Authorization: Bearer hxov1.<声明>.<签名>`; hxoad 用推送登记时拿到的 Hub Ed25519 公钥离线验签, 核 `exp`, `hosts` 含本机 Host 头。
- 只认 `acct` 不以 `ctx:` 开头的令牌 (外接 Agent 的令牌不读 GitHub 数据); 返回 401 (令牌坏或过期) / 403 (令牌对但不给读)。
- GitHub 令牌: hxoad 用它所在机器自己的 gh 登录拉 GitHub; AIOA 的 `user_secret` 里的令牌不出 Hub, 不经这条路, 任何一方都不把令牌写进日志或回应。

## 端点

路径 = Hub 路径把 `/api/v1/github` 换成 `/v1/github` (`protocol/src/v1/github-direct.ts` `githubDirectPath`); 查询参数与回应 JSON 与 Hub 完全同形, 类型以 `protocol/` 为准。

| 端点 | 查询 | 回应类型 | Hub 对应 |
| --- | --- | --- | --- |
| `GET /v1/github/repos` | - | `GithubReposResult` | `PATH_GITHUB_REPOS` |
| `GET /v1/github/repos/{owner}/{name}` | - | `GithubRepoDetail` | `PATH_GITHUB_REPO` |
| `GET /v1/github/daily` | `days`, `tz` (分钟偏移) | `GithubDailyResult` | `PATH_GITHUB_DAILY` |
| `GET /v1/github/trend` | `tz` (IANA), `repo` (可选) | `GithubTrendResult` | `PATH_GITHUB_TREND` |
| `GET /v1/github/activity` | `since`, `until` | `GithubActivityResult` | `PATH_GITHUB_ACTIVITY` |

- 不直连 (照旧走 Hub): 同步, 关注列表的读写 (hxoad 读清单走下面的签名读), 分支, 历史, 额度, 热力图, 插件界面 (views)。
- 404 = 这台 hxoad 还没有这组接口: 浏览器 6 小时内不再试直连 (`GITHUB_DIRECT_MISS_MS`), 直接读 Hub 快照。
- 其他非 2xx, 超时 (4 秒) 或连不上: 换下一台主机, 都不行读 Hub 快照; 不重试轰炸。
- 回应带 `syncedAt` (毫秒, 上次拉 GitHub 的时刻) 的照旧带, 页面据此写 "同步于"。

## hxoad 侧要做的 (HengXin666/hxoa 另开 issue)

- 每 30 分钟拉一次: 走势 (同 `server/src/github/trend-fetch.ts` 的 GraphQL, 98 天窗口, 评论与我开的 Issue / PR 往前翻页补齐), 关注仓库的开着的 PR / Issue / 最近 CI (同 `server/src/github/sync.ts`); 结果存数据目录, 重启可续。
- 关注仓库清单: 先读 Hub `GET /api/v1/github/tracked` (推送密钥签名, 见下节 "签名读关注清单") 一次缓存在本机 (清单变了由 Hub 经推送通道通知, 后续单), 不每次回 Hub 查。
- 按上表算出与 Hub 同形的 JSON; 走势与每日动态的计算口径同 `server/src/github/trend.ts` (`trendOf`, `seriesOf`, `footprintOf`)。

## 定时同步兜底 (#1410)

Hub 的 `cron halfHourly` 用总览令牌问账号的 hxoad `GET /v1/github/daily?days=1&tz=0`, 回应的 `syncedAt` 在 70 分钟内就跳过 CF 这份 GitHub 同步 (切点 `vcs.mirror.fresh`, hxoa 插件一层); 连不上, 非 2xx, 没有 `syncedAt` 或过期都照旧同步。hxoad 不用改。webhook 入口与 CI 通知照旧进 CF。

走势快照照旧低频刷新 (#2074): 跳过的只是仓库, 动态与热力回填; 新鲜的账号在 `cron halfHourly` 里另走 `GithubService.snapTrend` (`server/src/github/service.ts`), 规则同整套同步的走势 (历史没补完, 或离上次超过 `TREND_SNAP_MS` 3 小时), 一次最多 3 个账号, 串行, 只调走势 GraphQL, 写 `githubTrend` 状态与变了的快照块, 不碰 `gh_*` 表; 写完推 `pdata_sync` 叫开着的界面重取。没到点时每个新鲜账号每轮只读 1 行 KV (`githubTrend`), 不读令牌。所以 Hub 的 `/github/trend`, `/github/daily` (走势并进每日) 与依赖它们的外部读者 (主页仓库脚本, 博客) 最多落后 3 小时。

两端判断快照新不新鲜用协议 `githubTrendSync` / `githubTrendSyncLabel` (`protocol/src/v1/github.ts`, 切点 `github.trend.sync` 的 `core:`): 超过 `GITHUB_TREND_STALE_MS` (2 小时) 为 `stale` ("停在 12-27 17:34 · 落后 5 小时"), 走势带 `errors` 为 `partial` ("同步失败 (评论) · 上次成功 12-27 17:34", 压过 `stale`), 没有 `syncedAt` 为 `none`; 服务端每日动态与单仓库走势视图只在 `stale` / `partial` 时把这句写进提交柱的说明。

- 断档补齐 (#2074): 走势平时只看最近 50 条我开的 Issue / PR 与最近 100 条评论; 离上次拉超过 6 小时 (`TREND_GAP_MS`), 或 #2074 之前停更的旧状态 (没有 `v`, 往回 7 天), 从最新一页把我开的 Issue / PR 与评论重翻到上次之前一天 (`backTo`), 每 30 分钟一轮接着翻, 翻完照旧 3 小时一刷。

## 签名读关注清单 (#1376)

hxoad 读 Hub 的关注仓库清单, 口径照 hxoad v2.31.0 已发版的实现, hxoad 不改。服务端 `server/src/hxoa/tracked.ts`, 协议 `githubTrackedSignText` / `GithubTrackedResult` (`protocol/src/v1/github.ts`), `HXOA_TS_HEADER` (`protocol/src/v1/plugin-hxoa-push.ts`)。

- `GET /api/v1/github/tracked`, 公开入口 (`PUBLIC_ROUTES`), 先于 bearer 鉴权分发, 不认 bearer, 不带接入 id。同路径的 `PUT` (主人改关注清单) 照旧走 bearer 与插件路由, 不受影响。
- 请求头:
  - `X-Hxoa-Timestamp: <unix 秒, 十进制>`
  - `X-Hxoa-Signature: sha256=<小写 hex>` = HMAC-SHA256(推送密钥按 UTF-8 文本, `"GET\n/api/v1/github/tracked\n" + ts`), 即 `GET`, 换行, 路径, 换行, 时间戳原样这串字节。
- 时间戳与服务端时间相差超过 ±5 分钟不认。
- 认账号: 推送密钥是建映射时登记给这台 hxoad 的那把 (`p_hengxin666_hxoa_push.secret`, 见 `docs/api/hxoa.md`), 每个账号每台 hxoad 一把。Hub 按推送登记逐条解开密钥算签名, 常量时间比对, 命中哪条就认那条的账号。
- 401 `unauthorized`: 缺头, 时间戳不是数字或超出 ±5 分钟, 签名对不上任何登记。不开无鉴权读。
- 404 (插件门控同款): hxoa 插件没启用, 或命中的那条登记的账号没启用 hxoa 插件, 接入已不在这个账号的接入里, 或这个账号没启用 GitHub 插件。
- 200: `{"repos": ["owner/name", ...]}` (`GithubTrackedResult`), 这个账号的关注清单, 与 GitHub 页的关注列表同一套算法 (数据源, webhook, 手动勾选减去隐藏); 带 `Cache-Control: no-store`。回应只有 `repos`, 不含 GitHub 令牌, 推送密钥, `user_secret`; 日志里也不打密钥, 签名与令牌, 出错最多记接入 id。

## 验收

- `client/web/src/core/gh-direct.check.ts`: 直连有数据时不请求 Hub; 404 后 6 小时不再试; 连不上读 Hub 快照; 写操作与历史不直连。
- hxoad 接口落地后: 打开 GitHub 页 0 个 `/api/v1/github/{repos,daily,trend,activity}` 请求, 仓库页与走势与现在一致。

---
name: hx-aioa-cf-review
description: "HX-AIOA CF 额度评审: 碰到 Cloudflare 计费面 (服务端 Worker / DO / D1 / KV, wrangler 配置, 客户端请求, 轮询, 重连) 的 PR 要在 PR 上发 \"## CF 额度评审\" 评论, 按当前用量估每项指标每天增加多少, 对照免费额度, 写最费路径与缓解。用于写或核对额度评审, CI cf-gate 报错, 或有人问一个改动会不会把 CF 额度用超时。"
metadata:
  author: HengXin666
  version: "1.0"
---

# hx-aioa-cf-review

主人原话 (#767, 2026-12-19): "我觉得需要有一个CF额度评审。对于每一个增量功能, 对一个 PR, 我们需要去触发评审。"

来由: #701 在 `MappingStore` 构造函数里扫 `sqlite_master` 跑迁移, 每次 Hub 唤醒都算一遍, HX-AIOA 的 DO 行读取从每天约 0.8M 涨到约 2M (免费 500 万的 43%), 到 #765 才修。diff 里看得出来, 只是没人被要求看。免费额度整个 CF 账号共用 (HX-Home `wiki/shared/cf-account-quota.md`), 多花的会挤占别的 Worker。

## 门禁怎么认

CI `cf-gate` (`tools/cf-gate.mjs`, `.github/workflows/cf-gate.yml`) 是 main 的必需检查, 检出 base 分支的脚本与规则跑, PR 改不松它。规则全在 `tools/cf-gate-rules.json`:

| 情况 | 门禁 |
| --- | --- |
| 改了计费面: `server/src/**` (提示词正文与生成的 `defaults.ts` 除外), `server/wrangler.toml`, `server/package.json` | 要评审 |
| 改了客户端 (`client/web/src`, 安卓 `*.kt`, `cli/src`, `tools/probe*.mjs`, `plugins/`), 加的行里有请求, 长连接, 定时器, 重连 / 重试 / 轮询 | 要评审 |
| 只改文档, 测试, 自测台, 样式, 安卓资源与截图页 | 跳过, 直接通过 |

要评审时, PR 上最新一条首行为 `## CF 额度评审` 的评论或 review (只认主人与协作者账号发的, Agent 用主人的 gh 登录发即可) 要满足:

- `### 基线` `### 估算` `### 最费路径` `### 缓解` 都不空
- `### 估算` 有一张表, 表头有一列含 "增加", 每项指标一行 (Worker 请求, DO 请求, DO 时长, DO 行读取, DO 行写入, D1 行读取, D1 行写入, KV 读取, KV 写删列), 增加列写数字, 不增加写 0
- 检测标出的风险写法 (规则 id 如 `sqlite-master`) 在 `### 风险标记` 里逐个写到并说怎么处理
- 有一行 `评审人: <名字>, 同会话: 是|否`: 实现者自己评写 `是`, 换了 Agent 或会话写 `否`
- 全文没有 `待填`; 最后一行 `结论: 通过` 或 `结论: 需改`, 需改为红

补发评论后门禁自己重跑, 以最新一条为准。不要求主人签字。

## 怎么写

1. 出草稿: `node tools/cf-review.mjs --pr <N>` (或在分支上 `--base origin/main`)。它取前一天 (UTC) 全账号与 `hx-aioa` 的用量填基线, 跑同一套检测列出触发文件与风险写法, 估算与结论留 `待填`。令牌取 `CF_API_TOKEN`, 没有就用本机 `wrangler login` 的 OAuth, 不打印; GraphQL 撞限额会等 20 秒重试。
2. 读 diff, 每项指标估 "本 PR 每天增加多少", 按乘数算: 一次多少 × 一天多少次。常用乘数:
   - 每次 Hub 唤醒: 构造函数与 `init` 里的语句 (一天唤醒次数约等于 DO 请求数, 看基线)
   - 每个长连接: 接入时读的行, 心跳, 推送帧
   - 每条消息: 写一条 `ev` 约 5 行 (表 + 3 个索引), 每多一个索引多一行
   - 每个在线端 × 频率: 客户端轮询, 定时刷新; 断线重连没退避时服务端出错会放大成所有端一起刷
   - 每次 cron: 一次 Worker 请求, 多半唤醒 Hub
   - 行读写的单价与路径参考 `docs/deploy/cf-budget.md` "代码层面的指标"
3. `### 最费路径` 写增加最多的那条: 路径, 乘数, 一次多少, 一天多少次。`### 缓解` 写怎么压下来 (先比较没变不写, `pragma_table_info` 不扫 `sqlite_master`, 迁移先查标记, 放内存, 走推送不轮询, 退避), 或为什么不用压。
4. 合入后占比 = (现在全账号 + 增加) / 免费额度。写 `结论: 需改` 的线: 本 PR 一项的增加超过该项免费额度的 5% (`docs/deploy/cf-budget.md` 的目标线), 或合入后全账号超过 80% (额度提醒线); 主人在需求里认了这笔开销时可以通过, 引用原话。
5. 自查再发: `node tools/cf-gate.mjs --lint 评审.md <diff 文件>`, 然后 `gh pr comment <N> --body-file 评审.md`。本机只读核对 PR: `GH_TOKEN=$(gh auth token) node tools/cf-gate.mjs --pr <N>`。

## 格式

```markdown
## CF 额度评审
评审人: oa_2, 同会话: 是
看了: diff 3 个文件, 基线 2026-12-18
### 基线
2026-12-18 (UTC 全天), CF GraphQL, "其中 hx-aioa" 按脚本名与 DO 命名空间拆
### 估算
| 指标 | 全账号 2026-12-18 | 其中 hx-aioa | 免费额度 / 天 | 现在占比 | 本 PR 每天增加 | 合入后占比 |
|---|---|---|---|---|---|---|
| Worker 请求 | 7,000 | 6,500 | 100,000 | 7.0% | 0 | 7.0% |
| DO 行读取 | 2,200,000 | 2,130,000 | 5,000,000 | 44.0% | +10,000 | 44.2% |
| ... 其余各项每项一行 ... |
### 最费路径
- 每次唤醒构造 MappingStore 多读 1 行 (pragma_table_info), 一天约 1 万次唤醒, 约 1 万行
### 缓解
- 只读一行; 旧表迁完即删, 之后不再写
### 风险标记
- `wake-query`: 构造函数里的 pragma 查询, 一次 1 行, 已算进估算
结论: 通过
```

## 改规则

漏报或误报改 `tools/cf-gate-rules.json`, 在 `tools/cf-gate-fixtures/` 加一份夹具 diff, 在 `tools/cf-gate.mjs` 的自测里加一条, 跑 `node tools/cf-gate.mjs --self-test`。改规则的 PR 跑它自己的自测, 合入后才对别的 PR 生效。

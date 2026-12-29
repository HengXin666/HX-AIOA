# 邮件聚合

所有邮箱的信汇到一个 "邮件" 群, 群用邮件视图展示: 按时间, 按厂商 (GPT, GitHub ...), 按收件账号筛选。

## 界面 (#2284)

- 邮件插件 (`hengxin666.mail`) 启用时, 邮件视图在插件自己的空间 `widgets:hengxin666.mail` 整页显示 (清单 `space.page` 挂宿主原生页 `mail.space`); Web 地址 `#/plugins/hengxin666.mail`, 安卓在插件空间
- 内核的 `mail` 群留着, 只当聚合卡, 推送, 响铃与未读的载体; 新版两端不在聊天列表列它, 推送, 横幅, 旧链接, 搜索进这个群都改去插件空间; 看着邮件页时群里的聚合卡算读过
- 接管靠协议 `HOST_PAGES` 里原生页的 `chatView` (`mail.space` 接管 `view: "mail"` 的群), 两端只按挂载判断, 不认插件 id; 插件停用 (没有挂载) 时邮件群照常在聊天列表, 进群看信
- 旧版客户端照旧在群里看信; 插件空间对它们是一块空的 "邮件" 面板 (清单面板只为落成空间)

HX-AIOA 只负责 "自己看": 聚合, 分组, 验证码提醒。收发信, OAuth, IMAP 轮询, 邮箱池这些消息总线的事归 HX-Email。

## 入口

### 1. CF 邮件路由 (主入口)

Worker 导出了 `email()`, 收到的信在 Worker 里解析 (postal-mime), 再交给 Hub 入库。

合批 (#2021): 主人的 hxoad 连着且版本支持时, Worker 不再每封各进一次 Hub, 而是先把这封挂到 hxoad (`POST /v1/admin/mailhold`)。hxoad 第一封开窗 10 秒 (`MAIL_HOLD_MS`), 到点、来了验证码信、满 32 封或 8 MiB 就把这批交给第一个还挂着的请求 (领头), 领头一次 `rpc mailBatch` 进 Hub (批内按到达顺序逐封走原来的收信, 旧信与转发记录一次取齐, 在线端只收最后一帧预览), 再报 `mailhold/done {id, n}`; 其余请求按回报完事或照原路进。没直连地址、hxoad 3 秒内没回头、旧版 hxoad (404)、令牌失效、那批没进成, 都照原路 `rpc mailIn`。每封带一个随机 key, Hub 按 key 记 10 分钟去重, 走批与回落不会进两次。hxoad 只在内存里挂请求, 不存信; 正文仍按下面 "存储" 一节存放。普通信在群里最多晚约 10 秒出现, 验证码不等。

在 CF 后台, 收件域名 → 电子邮件 → 电子邮件路由 → 路由规则:

- 新建 "自定义地址", 例如 `aioa@<域名>`, 操作选 "发送到 Worker", Worker 选 `hx-aioa`
- 精确地址规则优先于 catch-all, 不影响同域名下已有的临时邮箱

收件账号的判断:

- Gmail 自动转发带 `X-Forwarded-For: 原地址 目标地址`, 账号取原地址
- CF 路由规则直接投给 Worker 的地址 (如 `loli@woa.qzz.io`), 账号就是这个投递地址
- 投到 AIOA 入口 `aioa@...` 时, 取 `X-Original-To` / `Delivered-To`, 再取 `To` / `Cc` 里非中转的地址
- 信头 `To` 里的中转地址 (GitHub 的 `repo@noreply.github.com`, 各家 noreply / notifications / reply+xxx) 不当账号, 存为 `mail.list`, 详情里显示 "经 ..."; 实际投递地址存为 `mail.rcpt`
- 旧版本把中转地址当成了账号, 升级时这些信归为 "未知收件人" (账号为空串, `?account=` 可筛)

发件方头像: `GET /api/v1/mail/icon/{domain}` 按主域名取网站图标 (Google 图标服务), Cache API 缓存 7 天, 没有图标回 404 (缓存 1 天), 客户端用首字母。统计 `facets` 每组带 `from` (最新一封的发件地址) 供头像使用。

Gmail 开转发时会先往目标地址发一封确认信, 它会出现在邮件群里, 点开里面的链接即可。

超过 10MB 的信直接拒收。

### 2. HX-Email Webhook

HX-Email → 设置 → 通知 → Webhook:

- URL: `https://<服务端域名>/api/v1/mail/hx-email`
- Token: 一把带 `events:write` 的接入 key (建议频道白名单只填 `mail`)

收的就是 HX-Email `new_mail` 事件原样, 收件账号取 `usable_email.address`, 带上它提取的验证码。`test` 事件直接返回 200。

站点开了 Bot Fight 时, 非浏览器 UA 会被拦, 需要在 CF 后台给 `/api/v1/mail/*` 加一条跳过挑战的规则。

### 3. 通用推送

`POST /api/v1/mail`, 同样要 `events:write`:

```json
{ "from": "noreply@github.com", "name": "GitHub", "to": "me@gmail.com", "subject": "...", "text": "...", "html": "...", "messageId": "<...>", "ts": 1764000000000 }
```

`from`, `to` 必填, `subject` / `text` / `html` 至少一个。

## 存储

- 每封信是 `mail` 群里的一条事件, `data.mail = { from, name, to, vendor, category, code, via, body, spoof, kind, otp, brief, links, facts }`; 标题是主题, 摘要是精简正文前 500 字 (见下面 "精简正文")
- 完整正文 (HTML 原文, 或超过 500 字的纯文本) 存 R2 (`data.file`), 库里只留摘要, 删信时随引用计数一起删; `body` 为 `html` / `text`。CF 入口的 HTML 上限 2MB。没绑 R2 时 HTML 不超过 64KB 才内联保存
- `spoof`: CF 校验头里发件域名 DMARC 失败 (经 Gmail 等可信转发时看转发方那一跳), 显示 "可疑", 带验证码也不响铃
- 同一个 Message-ID 再来只覆盖, 不重复 (HX-Email 用 `hx-email:<message_id>`)
- 列表索引, 统计, 设置与转发记录归邮件插件 `hengxin666.mail` (#1408), 存在临时邮箱的 D1 (`TEMP_MAIL_DB`): 索引表 `aioa_mail` (事件 id, 时间, 账号, 厂商, 分类, 发件人, 主题), 筛选, 搜索和统计只走索引; 收信经内核切点 `ingest.mail`, 插件在外面一层写索引
- 统计 (厂商 / 账号 / 分类的封数, 最近一封) 存在计数表 `aioa_mail_facet`, 与索引行在同一批 D1 语句里增量维护, 读时只读计数行; 删信 (`msg.recall` 切面), 删群, 清空时同步, 每天按 Hub 里还在的信对账一次
- 旧版 Hub 里的 `mail` `mail_conf` `mail_fwd` `mail_facet` 在插件第一次用到时搬进 D1 后删掉; 没绑 D1 时列表与筛选为空, 收信与验证码照常; 停用插件后收信入口照收
- 有验证码的信优先级为 "需要我", 会响铃; 其余为 "值得看"

## 精简正文与验证码 (#146)

收信时跑一次 `digestMail` (`protocol/src/v1/mail-extract.ts`), 结果随事件一起写入, 不另写表, 不多发请求:

- 正文 (`mail-clean.ts`): HTML 转文本, 跳过 style/script/head, 隐藏元素 (display:none, preheader), 引用块 (Gmail/Outlook), 追踪像素; 再逐行去掉 "On ... wrote" / "在 ... 写道" 之后的历史, `-- ` 签名, 后半段的退订 / 系统自动发送 / 版权 / 地址页脚, 社交图标行
- `brief`: 两行以内的要点 (跳过问候语与重复主题的行); 验证码信不做摘要
- `otp = { code, expiresAt? }`: 强提示词 (验证码, verification code, one-time passcode 等) 附近 60 字内的 4-8 位数字或大写字母数字, 支持 `385 172` 分组; 弱提示词 (your code, code:) 只在主题或开头像登录验证时认; 排除年份, 金额, 单位 (项, 分钟, %), 订单号, 版本号。"10 分钟内有效" / "valid for 15 minutes" 换算成 `expiresAt`。旧字段 `code` 照旧写, 兼容老客户端
- `links`: 登录, 确认, 验证, 重置之类的按钮 (最多 3 个); `kind`: otp / bill / shipping / github / marketing / normal, `facts` 给金额与商家, 单号与状态, 仓库
- 客户端 (`ui/chat/MailClean.kt`, `MailExtract.kt`) 是同一套规则的移植, 老信没有 `kind` 时用摘要兜底; 两边用 `protocol/fixtures/mail` 的去敏样例做快照测试 (`server/test/mail-digest.test.ts` 生成快照, 安卓 `MailDigestTest` 对比)
- 总览: 验证码信显示大号验证码 + 复制 + 剩余时间, 过期灰显; 营销信只留标题; 其余显示要点

## 查询 (主人)

- `GET /api/v1/mail?category=&vendor=&account=&q=&before=&limit=`: 按时间倒序, `q` 匹配主题与发件地址, `before` 为上一页最后一封的 `ts`, 返回 `{ messages, more }` (不带内联 HTML)
- `GET /api/v1/mail/{id}/body`: 完整正文 `{ html }`, 纯文本已转成可显示的 HTML; 没有完整正文的信返回 404
- `GET /api/v1/mail/facets`: `{ categories, vendors, accounts }`, 每项 `{ key, count, last }`
- Agent 动作 (#1912, `hxaioa plugin run hengxin666.mail <动作>`): `list` (同上的筛选入参), `facets`, `read` (摘要加完整正文, 短信只有摘要), `remove` (写); 读给主人与主人账号下带 `events:read` 的 key, 删只给主人本人, 见 [api/plugins.md](../api/plugins.md)

## 厂商与分类

厂商表在 `protocol/src/v1/mail.ts`: 发件域名 (含子域名) -> 厂商名 + 分类, 认不出的厂商用发件人主域名。

分类: AI, 开发, 云服务, 账号安全, 金融, 购物, 社交, 影音, 游戏, 办公, 教育, 政务, 其他。厂商表优先; 不在表里的按域名关键词猜 (如 `.edu` 归教育, `bank-` 开头的段归金融), 都不中归 "其他"。旧库升级时按发件人补上分类。

计划: 用户自定义映射表 (域名 -> 厂商 / 分类 / 图标), 图标可取邮件里的 BIMI 标志 (`BIMI-Location` 头) 作为权威来源。

## 详情显示 (#46)

- 原文直接内嵌 (WebView 不跑脚本, 不读文件), 按屏宽排版; 设计稿 `docs/design/mockups/mail-detail.html`
- 远程图片: 白名单 (上面的厂商表, 含子域名) 默认放行, 其余拦截; 冒充的信 (spoof) 只认明确放行。详情里可 "显示" (本次) 或 "总是显示" (记到发件人主域名)
- 样式: 精简 (默认, #146) / 深色适配 (深色主题下反色, 图片不反) / 原样 / 纯文本, 按发件人主域名记住; 给发件人选了精简以外的样式即 "总是显示原始样式"
- 点链接先弹出真实去向: 跳转参数 (url, u, redirect 等) 里带目标的直接解开, 去掉跟踪; 只走内置浏览器或复制
- 验证码规则见上面 "精简正文与验证码"; 验证码信不自动翻译

偏好存服务端, 各端共用:

- `GET /api/v1/mail/prefs`: `{ images, senders, known }`。`images`: `known` (只放行白名单, 默认) / `all` / `none`; `senders`: 键为小写地址或域名, 值 `{ images?: show|block, style?: adapt|original|text }`, 地址优先, 域名逐级往上找; `known`: 白名单域名 (只读)
- `PUT /api/v1/mail/prefs`: `{ images, senders }`, 最多 500 个发件人

## 转进群 / 交给 Agent (#46)

- `POST /api/v1/mail/{id}/forward` `{ channel }`: 以主人的名义发到群里: 标题, 发件人, 收件, 时间, 纯文本正文 (超过 3500 字截断), 原文作附件, `fwd.channel = "mail"`。来源是主人, 所以群里监听的 Agent 会被叫醒。群不存在 404
- `GET / PUT /api/v1/mail/rules` `{ rules: [{ id, on, all?, from?, domain?, category?, subject?, to?, target, keep, stop }] }`: 自动转发, 条件全部满足才转 (至少一个条件; `all: true` 是全部邮件, 不看条件, 存时丢掉条件), `subject` 为标题关键词, `domain` 含子域名。`target` 二选一: `{ chat: 群 }` 转进群, `{ email: 地址 }` 转到邮箱 (见下一节); 旧规则只有 `channel`, 读成 `{ chat }`, 不再回写 `channel`。按数组顺序执行, `stop` 为真时命中后不再看后面的规则。新信到达时服务端执行, 同一个目标只转一次; `keep=false` 转完从邮件列表删掉。冒充的信不转。规则转过的信 30 天内重投直接忽略 (删掉的不会复活)。最多 50 条。匹配与转发经切点 `mail.rule.match` / `mail.forward`

## 转到邮箱 (#2284)

- 只转到 CF 账号下**已验证**的目标地址, 全靠 CF 邮件路由的 `message.forward()`, 免费, 原信 (含附件) 原样转出。没验证的地址 CF 直接报错, 只记日志
- 收信时在 Worker 的 `email()` 里做 (`server/src/mail/edge.ts`), 和交给 Hub 同时进行: 读 D1 设置表的 `edge` 键 (邮件插件写的快照, 只含转邮箱的与带 `stop` 的规则; isolate 内缓存 60 秒), 用协议同一个 `rulesHit` 匹配。冒充的信, 带 `X-AIOA-Fwd` 头的信 (我们转出的都带), 目标在本路由域名上或就是收件账号的都不转 (防环)。`aioa_mail_fwd` 里 `INSERT OR IGNORE` 一行 `edge:<收件地址>:<Message-ID>` 去重, CF 重投不重复转; 没有 Message-ID 的不去重。出错只记日志, 不抛 (抛了 CF 会重投)
- 这一段在 Hub 之前, 没有 `core:`, 插件切不到; Hub 侧 `mail.forward` 对邮箱目标回 `ok` 为假
- 先解析再转: `postal-mime` 读完 `message.raw` 之后 `forward()` 照样能用 (CF 文档 "Test email routing locally" 的示例就是先 `PostalMime.parse(message.raw)` 再 `forward`; mailda 2026-10-02 实测读完整个流后转发成功)
- 快照同步: `PUT rules`, 主人启用插件时重写, 停用 / 撤销放行时删掉, 有变化才写
- 目标地址: `GET /api/v1/mail/dests` `{ dests: [{ email, verified }], error? }` 经 CF API 列出 (缓存在 D1 设置的 `dests` 键), `POST {email}` 添加 (CF 给对方发验证信)。要 Worker 密钥 `CF_MAIL_TOKEN` (权限 Email Routing Addresses: Edit; 部署时取仓库 secret `CF_MAIL_TOKEN`, 没配用部署令牌 `CLOUDFLARE_API_TOKEN`, #2334) 与 `CF_ACCOUNT_ID`; 没配时回 `error: "没配 CF_MAIL_TOKEN, 在 CF 后台验证转发地址后填进来"`, 两端规则编辑器改为手填地址
- 新建规则 (#2284 m5): Web 邮件设置 自动转发 右上 "新建转发" (`client/web/src/ui/chat/mail/MailRuleNew.tsx`), 安卓邮件设置 自动转发 下 "新建转发" (`MailRuleNew.kt`): 先选目标 (已验证邮箱 / 手填 / 添加新地址, 或群), 条件都可空, 或打开 "全部邮件"; 旧安卓读到 `all` 会忽略, 那条显示成空条件, 保存时服务端回 400, 升级即可
- 手动转到邮箱: `POST /api/v1/mail/{id}/forward` `{ email }` (切点 `mail.forward` 的邮箱目标) 经 Worker 的 `send_email` 绑定 `MAIL_OUT` 发一封纯文本信: 主题 `Fwd: 原主题`, 正文先写原信的发件人, 收件, 时间, 主题, 再是纯文本正文 (不超过 10 万字), 附件不随信转出 (两端界面写明), 带 `X-AIOA-Fwd` 防环头。发信地址是 CF 投给 Worker 的那个地址 (`mail.rcpt`, 没有时 `mail.to`), 所以只有 CF 入口收的信能转; 目标在同一个域名上的拒绝, 缓存的目标地址里记着没验证的拒绝, CF 拒收回 502 带原因。回 `{ email }`
- 规则命中的邮箱目标只在 Worker 收信时转 (原信含附件), Hub 侧按规则转发时跳过邮箱目标, 不会再发一封

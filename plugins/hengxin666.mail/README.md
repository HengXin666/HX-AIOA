# 邮件

邮件群 (`mail`) 的列表与筛选, 显示偏好与自动转发规则。

- 界面 (#2284): 插件空间 `widgets:hengxin666.mail` 整页挂宿主原生邮件页 (`space.page` 的 `mail.space`); 新版两端不再在聊天列表列出邮件群, 点邮件推送直接进这页; 群留着当聚合卡, 推送与未读的载体, 旧版客户端照旧在群里看信

- 收信: CF 邮件路由, `POST /api/v1/mail` 与 HX-Email Webhook 都进内核切点 `ingest.mail`; 解析, 精简正文, 验证码, 冒充判断, 级别与推送都在内核, 本插件只包在外面一层
- 索引: 每封信一行, 存在临时邮箱的 D1 (`TEMP_MAIL_DB`, 表 `aioa_mail` `aioa_mail_facet` `aioa_mail_conf` `aioa_mail_fwd`), 筛选计数随写入增量维护
- 同步: 删信 (`msg.recall`), 删群 (`core.chat.deleted`), 清空 (`core.chat.cleared`) 时改索引, 每天按 Hub 里还在的信对账一次
- 规则: `GET / PUT /api/v1/mail/rules`, 新信到达时转进群或转到已验证的邮箱 (Worker 收信时 `forward()`), `stop` 截断后面的规则, 冒充的信不转; 转过的信 30 天内重投直接忽略
- 转发目标邮箱: `GET / POST /api/v1/mail/dests` 经 CF API (secret `CF_MAIL_TOKEN`, 出网 `net:api.cloudflare.com`), 没配令牌时编辑器手填
- 没绑 D1 时列表与筛选为空, 设置只在内存; 收信与验证码照常
- Agent 动作 (#1912, `hxaioa plugin ls | run hengxin666.mail <动作>`): `list` 列邮件 (可筛), `facets` 筛选项, `read` 读一封, `remove` 删一封 (写); 读给主人与主人账号下带 `events:read` 的 key, 删只给主人本人; 不开规则与转发
- 停用: 收信入口照常 (不看启用), 邮件页的列表, 正文, 筛选与设置接口 404, Agent 列不到动作

旧版 Hub 里的 `mail` `mail_conf` `mail_fwd` `mail_facet` 表在第一次用到时搬进 D1 后删掉。

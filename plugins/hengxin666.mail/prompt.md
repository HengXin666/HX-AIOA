# 邮件

这个插件维护邮件群的列表索引, 筛选计数与转发规则, 不读别的群。

Agent 可用动作: `hxaioa plugin run hengxin666.mail list '{"limit":10}'` 列最近邮件 (可按 `vendor` `account` `category` `q` 筛), `facets` 看筛选项, `read '{"id":"<id>"}'` 读一封 (问验证码时读最新一封), `remove` 删一封 (会改数据, 先确认)。规则写法见仓库 `docs/features/mail.md`。

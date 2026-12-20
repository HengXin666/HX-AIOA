## conflict 报到时版本不对 (409)
指令已更新到 {{version}}, 请重新 GET {{guidePath}}

## expired 大版本兼容期已过 (409)
{{version}} 大版本的兼容期已在 {{until}} 结束, 本群暂停处理: 运行 hxaioa update 更新后继续

## feed 信息流群拒收 HTML (422)
群 "{{title}}" 按信息流展示, 不收 HTML 卡片, 这条没有发出去。把这一批改成一条 feed 消息重发, 写法见下。
完整规则: GET {{guidePath}} (或 hxaioa guide --ack), 用它替换你保存的旧指令和 HTML 模板。

{{format}}

## series 信息流里的价格走势没带图 (422)
这几条在讲价格走势, 却没带 `series`, 这一批没有发出去: {{titles}}
价格走势在信息流里必须画成图, 只写文字或列表不行。给每条补上 `series` 后整批重发, 例: `"series":{"values":[899,912,980],"from":"2026-09-15","to":"2026-12-13","label":"到手价","currency":"CNY"}` (2-240 个数, 时刻用 `from`/`to` 或逐点 `at`)。

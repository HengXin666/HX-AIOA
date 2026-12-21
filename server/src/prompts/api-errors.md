## conflict 报到时版本不对 (409)
指令已更新到 {{version}}, 请重新 GET {{guidePath}}

## expired 大版本兼容期已过 (409)
{{version}} 大版本的兼容期已在 {{until}} 结束, 本群暂停处理: 运行 hxaioa update 更新后继续

## feed 信息流群拒收 HTML (422)
群 "{{title}}" 按信息流展示, 不收 HTML 卡片, 这条没有发出去。把这一批改成一条 feed 消息重发, 写法见下。
完整规则: GET {{guidePath}} (或 hxaioa guide --ack), 用它替换你保存的旧指令和 HTML 模板。

{{format}}

## visual 信息流条目缺图 (422)
群 "{{title}}" 按封面墙展示, 这批里有 {{count}} 条既没有 `cover` 也没有 `series`: {{items}}。{{when}}
给每条补上 `cover` (https 图片: 新闻取原文 og:image, 开源取仓库社交图, 福利取商品图), 数值类给 `series` 走势; 写法见 GET {{guidePath}} 的 "推送格式: 信息流"。

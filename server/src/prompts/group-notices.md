## stale 指令已更新
{{name}} 的专属指令已更新到 {{version}}: 下次干活前先运行 hxaioa guide --ack (直接调接口的: GET {{guidePath}} 再 POST {{ackPath}}), 用新全文替换旧指令和自己存的模板。

## acked 已更新到新指令
{{name}} 已更新到专属指令 {{version}} ({{client}})。

## major 大版本提醒
{{#if left}}{{name}} 还没更新到 {{version}} 大版本, 兼容期只剩 {{left}} 天{{/if}}{{#if !left}}{{name}} 有 {{version}} 大版本可更新{{#if source}} (来自 {{source}}){{/if}}{{/if}}。改了什么: {{changes}}; 不更新会少: {{missing}}; 旧版兼容到 {{until}}。{{#if auto}}已开大更新自动执行, {{name}} 下一轮会自己运行 hxaioa update{{/if}}{{#if !auto}}同意就在群里回 "同意更新", {{name}} 下一轮运行 hxaioa update --major; 也可以在 App 里打开大更新自动执行{{/if}} (只装 GitHub 官方 release 并校验 sha256)。

## core-changes 核心 skill 大版本: 改了什么
核心 skill 大版本更新: 接入语精简, 每轮细则只在 skill 里; 插件群的接入语用插件自己的任务, 定时内容不再带每轮任务, 没有新消息时直接结束 (#201)

## core-missing 核心 skill 大版本: 不更新会少什么
旧版接入语里插件群留着给主人填的任务占位, 定时内容可能带着与插件规则重复的每轮任务; 兼容期过后本群停止处理

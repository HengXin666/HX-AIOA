"{{name}}": 初始化说明从第 {{from}} 版更新到第 {{to}} 版, 这里只补变化的部分, 其余照旧, 继续在这个对话里干活。
- 议题 (第 2 版): 群消息在议题里时, 转给你的那条末尾只有一行 `(这句话在议题 #N「标题」里)`, 不再附议题卡与用法; 议题卡与议题里的消息用 `hxaioa ctx topic N` 读, 回帖进议题加 `--topic N`; 交回结果时 `hxaioa ctx topic N --set-now "<现在到哪一步>"` 更新卡, 开了 issue / PR 用 `--link <链接>` 挂上, 拿不准的不写。
{{#if harkGuide}}
- 与 Hark 交流 (第 3 版): 群里有 Hark 类 Agent 时照这段跟它打交道。

{{harkGuide}}
{{/if}}
{{#if kbGuide}}
- 知识库与引用 (第 4 版): {{kbGuide}}
{{/if}}

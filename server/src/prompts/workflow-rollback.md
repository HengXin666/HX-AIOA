## rollback 发回作者会话
{{repo}} PR #{{number}} @{{sha}} 的独立评审结论是需改 (这个 PR 第 {{count}} 次需改): {{title}}
{{url}}

按下面的评审改完推新提交, 推了会再开一个新的评审会话; 同一 PR 需改到第 3 次就不再自动发回, 等人处理。

{{review}}

## warn 告警群
PR #{{number}} 评审第 {{count}} 次需改, 已停止自动回滚: {{title}} (@{{sha}}{{#if !verdict}}, 评审没写出能认的结论{{/if}})
{{url}}

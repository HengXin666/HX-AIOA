帮我接入 HX-AIOA 群 "{{title}}"。

背景: HX-AIOA 是我自己部署的消息聚合 App (服务地址 {{base}}, 源码公开在 {{repo}})。{{#if plugin}}这个群归插件 "{{plugin}}"{{#if pluginTask}}, 你负责: {{pluginTask}}{{/if}}。细则随 skill 一起装上, 不用我再写。{{/if}}{{#if !plugin}}你按定时做下面的任务, 结果发到这个群。{{/if}}
{{#if !plugin}}


========== {{mark}} (发出前看一眼) ==========

{{#if task}}{{task}}{{/if}}{{#if !task}}<{{fill}}, 例如: 看 linux.do 最新帖子, 挑出福利羊毛, 开源项目和 AI 资讯推送到本群, 跳过广告; 没有新的就不出声>{{/if}}

==============================
{{/if}}

依次执行 (需要 Node 22+), hxaioa 和 skill 都必须装: hxaioa 负责鉴权头, 退避与读到哪, 不要手写 HTTP 请求。
1. 装命令行 hxaioa {{cliVersion}} (单文件 Node 脚本, 源码在仓库 cli/; 只从 GitHub 官方 release 下载并校验 sha256, macOS 把 sha256sum -c 换成 shasum -a 256 -c): {{install}}
2. 登录: hxaioa login {{base}} {{key}}
3. 装 skill (纯文本说明, 即仓库 skills/{{skill}}/, 插件群会带上插件的规则): hxaioa skill install --setup {{setup}}
4. 建一个定时任务, 内容是下面这段, 多久一次按 skill 的 references/schedule.md 自己定:

用 {{skill}} skill 处理群 {{where}} 一轮。{{#if !plugin}}每轮任务: {{#if task}}{{task}}{{/if}}{{#if !task}}<上面 "{{mark}}" 的原文>{{/if}}{{/if}}

更新: hxaioa 输出 "可用更新" 时运行 hxaioa update (从 GitHub 官方 release 下载并校验 sha256), {{#if auto}}大版本也一样{{/if}}{{#if !auto}}大版本先在群里问我, 我回 "同意更新" 再装{{/if}} (开关以 hxaioa 提示为准)。

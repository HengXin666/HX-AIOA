## group 身份: 群接入
帮我{{#if again}}重新设置{{/if}}{{#if !again}}接入{{/if}} HX-AIOA 群 "{{title}}"{{#if again}} 的{{#if push}}仅推送{{/if}}接入 (已经登录过, 密钥不变){{/if}}。

背景: HX-AIOA 是我自己部署的消息聚合 App (服务地址 {{base}}, 源码公开在 {{repo}})。{{#if plugin}}这个群归插件 "{{plugin}}"{{#if pluginTask}}, 你负责: {{pluginTask}}{{/if}}。细则随 skill 一起装上, 不用我再写。{{/if}}{{#if !plugin}}你按定时做我交代的事, 结果发到这个群。{{/if}}

## bot 身份: 外接机器人
{{#if product}}帮我在 {{product}} 里接入我自己部署的 HX-AIOA。{{/if}}你是外接机器人 "{{name}}", 可以读 HX-AIOA 的聊天上下文 (范围: {{scope}}){{#if listen}}, 被 @ 时干活{{/if}}。

## task 任务
我要你做的事 (我在 App 里写的原话, 照做):
「{{task}}」

## setup 安装与登录
依次执行 (需要 Node 22+){{#if skill}}, hxaioa 和 skill 都必须装: hxaioa 负责鉴权头, 退避与读到哪, 不要手写 HTTP 请求{{/if}}。
- 装命令行 hxaioa {{cliVersion}} (单文件 Node 脚本, 源码在仓库 cli/; 只从 GitHub 官方 release 下载并校验 sha256, macOS 把 sha256sum -c 换成 shasum -a 256 -c): {{install}}
{{#if key}}
- 登录: hxaioa login {{base}} {{key}}
{{/if}}
{{#if token}}
- 登录: hxaioa ctx login {{base}} {{token}}
{{/if}}
{{#if skill}}
- 装 skill (纯文本说明, 即仓库 skills/{{skill}}/, 插件群会带上插件的规则): hxaioa skill install --setup {{setup}}
{{/if}}

## listen 接法: 被 @ 干活
{{#if listen}}
- 后台循环 `hxaioa ctx listen`, 每收到一个触发包就按里面的要求干活; 干活超过 2 分钟时用 `hxaioa ctx working --room <群>` 续上 "处理中"。
{{/if}}
{{#if send}}
- 用 `hxaioa ctx send <群> <文字> --reply <seq>` 回帖; 引用机器人不会 @ 它, 要交给别的机器人得显式 @; 发图片或文件加 `--file <路径>`。
{{/if}}
{{#if read}}
- 需要更多上下文时用 `hxaioa ctx read` / `thread` / `search`。
- 图片与文件: 读到 `[图片 ... file:<id>]` 时用 `hxaioa ctx file <seq>` 取到本地再看。
{{/if}}

## schedule 接法: 定时一轮
{{#if again}}把原来那个定时任务的内容换成下面这段:{{/if}}{{#if !again}}建一个定时任务, 内容是下面这段, 多久一次按 skill 的 references/schedule.md 自己定:{{/if}}

用 {{skill}} skill 处理群 {{where}} 一轮。{{#if round}}每轮任务: {{round}}{{/if}}

## push 接法: 仅推送
接法: 仅推送 (说明见 {{pushDoc}})。{{#if again}}把原来那个定时任务的内容换成下面这段:{{/if}}{{#if !again}}用你自己的定时任务跑, 多久一次你自己定, 内容是下面这段:{{/if}}

按 {{skill}} skill 的仅推送接法处理群 "{{title}}" 一轮。{{#if round}}每轮任务: {{round}}{{/if}}

## feed 接法: 信息流
本群按信息流展示: 推送按 skill 的 references/feed.md 发 feed 消息。活跃时段至少每 2 小时一批短讯 (每批 5 到 10 条, 每天不少于 30 条), 每天 2 到 4 篇文章; `next` 回应里有 `refill` 时这一轮先补一批短讯。

## keep 保持最新
更新: hxaioa 输出 "可用更新" 时运行 hxaioa update (从 GitHub 官方 release 下载并校验 sha256), {{#if auto}}大版本也一样{{/if}}{{#if !auto}}大版本先{{#if group}}在群里{{/if}}问我, 我回 "同意更新" 再装{{/if}} (开关以 hxaioa 提示为准)。
{{#if kbGuide}}

{{kbGuide}}
{{/if}}

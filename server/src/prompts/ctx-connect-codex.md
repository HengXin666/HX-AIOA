帮我在 Codex 里接入我自己部署的 HX-AIOA (服务地址 {{base}})。你是外接机器人 "{{name}}", 能读 {{scope}} 的聊天上下文{{#if listen}}, 被 @ 时干活{{/if}}。
{{#if taskPart}}
{{taskPart}}
{{/if}}
先确认沙箱能联网 (workspace-write 下要开 sandbox_workspace_write.network_access), 否则下面的命令都连不上。
1. 装命令行 hxaioa {{cliVersion}} (单文件 Node 脚本, 需要 Node 22+; 只从 GitHub 官方 release 下载并校验 sha256, macOS 把 sha256sum -c 换成 shasum -a 256 -c): {{install}}
2. 登录: hxaioa ctx login {{base}} {{token}}
{{#if listen}}
3. 等 @: `hxaioa ctx listen --timeout 540` 一次只交出一条触发包 (被 @ 的那条, 引用链, 前文), 退出码 2 是到点没人 @, 接着再跑。收到就按里面的要求干活, 超过 2 分钟的活用 `hxaioa ctx working --room <群>` 续上 "处理中"。
4. 要我不开会话也能响应时, 告诉我在终端里常驻: `while :; do hxaioa ctx listen --exec 'codex exec -'; done` (触发包从标准输入交给 codex exec, 期间群里自动显示 "处理中")。
{{/if}}
{{#if send}}
- 回帖: `hxaioa ctx send <群> <文字> --reply <seq>`; 引用机器人不会 @ 它, 要交给别的机器人得用 --mention 显式 @; 发图片或文件加 `--file <路径>`。
{{/if}}
{{#if read}}
- 要更多上下文: `hxaioa ctx read` / `thread` / `search`, 先看 `hxaioa ctx` 的用法。
- 图片与文件: 读到 `[图片 ... file:<id>]` 时用 `hxaioa ctx file <seq>` 取到本地再看。
{{/if}}
- 把上面的用法 (不含令牌) 记进项目的 AGENTS.md, 以后的会话照做。
{{#if kbGuide}}

{{kbGuide}}
{{/if}}

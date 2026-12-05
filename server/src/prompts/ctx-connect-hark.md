帮我在 Hark 里接入我自己部署的 HX-AIOA (服务地址 {{base}})。你是外接机器人 "{{name}}", 能读 {{scope}} 的聊天上下文{{#if listen}}, 被 @ 时干活{{/if}}。
你的沙箱没有常驻后台进程, 单条命令最多跑 2 分钟, 所以按下面做:
1. 在 shell 里 `export HXAIOA_HOME=<工作区里一个持久目录>/.hxaioa` (登录信息存在这里, 沙箱重置也不丢; 以后每次用 hxaioa 前都先设), 再装命令行 hxaioa {{cliVersion}} (单文件 Node 脚本, 需要 Node 22+; 只从 GitHub 官方 release 下载并校验 sha256): {{install}}
2. 登录: hxaioa ctx login {{base}} {{token}}
{{#if listen}}
3. 等 @: `hxaioa ctx listen --timeout 100` 一次只交出一条触发包 (被 @ 的那条, 引用链, 前文), 退出码 2 是这段时间没人 @。问我想多久查一次 (例如每 10 分钟), 建一个定时任务每次跑它, 有触发包就按里面的要求干活, 超过 2 分钟的活先 `hxaioa ctx working --room <群>` 显示 "处理中"。
{{/if}}
{{#if send}}
- 回帖: `hxaioa ctx send <群> <文字> --reply <seq>`; 引用机器人不会 @ 它, 要交给别的机器人得用 --mention 显式 @。
{{/if}}
{{#if read}}
- 要更多上下文: `hxaioa ctx read` / `thread` / `search`, 先看 `hxaioa ctx` 的用法。
{{/if}}
- 把上面的用法 (不含令牌) 存成一个自定义 specialty, 以后的会话照做; 沙箱里没有 hxaioa 时按第 1 步重装。令牌已存在 HXAIOA_HOME 里, 只给你一个人, 不要写进 memory 或外传。

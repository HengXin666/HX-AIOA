# hxaioa 命令全集

需要 Node 22+。配置在 `~/.hxaioa/` (目录可用 `HXAIOA_HOME` 改), 环境变量 `AIOA_SERVER` 与 `AIOA_KEY` 优先于配置。`next` 每次输出最后一行都是 "下一步: ..."。

## 一轮用到的

| 命令 | 说明 |
|---|---|
| `hxaioa next` | 本轮第一次调用带上记忆与简报; 有待处理消息退出 0 |
| `hxaioa next --wait <秒>` | 没有待处理时长连等人发的消息, 只等不推进游标; `--timeout <秒>` 是单次上限, 默认 100 |
| `hxaioa send <文字\|->` | 发到本群; `--reply <seq>` 引用, `--covers <seq,seq>` 同时标记这些已处理, `-c <群>` 发别的群, `--title`, `--priority need_me\|worth_reading`, `--html <文件>`, `--file <路径>` (可写多次, 每个文件一条消息, 正文跟第一个文件; 有失败的退出码 1); `-` 从标准输入读 |
| `hxaioa done <seq...>` | 把这些消息标记为已处理, 打印游标与剩余条数 |
| `hxaioa typing` | 群里显示 "正在输入" 约 6 秒, 发出消息后消失 |

## 记忆与历史

| 命令 | 说明 |
|---|---|
| `hxaioa memory` | 打印长期记忆 (存服务端, 最多 4000 字) |
| `hxaioa memory --add "一句话"` | 追加一行, 自动带日期 |
| `hxaioa memory --set <全文\|->` | 整段覆盖, 满了时合并重写用; 空串清空 |
| `hxaioa history` | 本群历史增量存到本地 `.txt` 与 `.jsonl`, 打印路径; 再用 `grep -n` 与 `sed -n` 节选; 两端收进回合卡卡顶的那条照常在, 行首后标 `[收进回合卡 #卡]` |
| `hxaioa read` | 读本群消息; `--since <seq>`, `--before <seq>` 往前翻, `--limit n`, `--json` |

## 插件数据

| 命令 | 说明 |
|---|---|
| `hxaioa todos [--all] [--json]` | 本群待办, 一行一条 `[状态] P优先级 id 标题 (repo#issue) <- 父 \| note`; `--all` 含已完成 (挂起的默认就列) |
| `hxaioa todo add <标题>` | 新建待办; `--prio n`, `--repo owner/name`, `--issue n`, `--parent <id>`, `--after <id,id>` (先做完这些同群待办才轮到它; 同群同 repo#issue 只能有一条, 已有时拒建并给出那条 id, 改用 todo set), `--note s`, `--src <seq>`; 计划: `--area 生活`, `--due "11-30 18:00"` (东八区), `--remind 分钟` (截止前多久提醒, 0 为到点), `--every month` (day/week/month/year, 可写 2week), `--star` (重点), `--alarm` (手机闹钟响铃); 打印新待办的 id |
| `hxaioa todo set <id>` | 改字段, 参数同 add, 另有 `--state open\|doing\|hold\|done`, `--title`; 值写空串清掉 (`--due ""`), `--every none` 取消周期 |
| `hxaioa todo done <id> [--note s]` | 标记完成; 负责人 (who 里有自己) 不能勾自己的活, 回 403, 改挂起写待验收等验收人勾 (#2310) |
| `hxaioa api <METHOD> <路径> [JSON\|-]` | 其它接口直接调, 请求头与退避由命令行处理 |

`todo` 写入冲突 (主人刚在 App 里改过) 时打印当前行: 以它为准重新决定, 再写一次。

## 其它

| 命令 | 说明 |
|---|---|
| `hxaioa me` | 我是谁: 名字, 本群, 可读的群 |
| `hxaioa me --trigger "<表达式>"` | 可选: 上报你的定时任务表达式, 服务端据此估算你什么时候来并给出重算建议 |
| `hxaioa plan` | 定时建议 (宿主允许改定时才采用): `--pool-used <总额度已用%> --pool-reset <ISO 重置时间> --daily-used <今日已用%>` 三项要么都给要么都不给, `--min-interval <分钟>` 宿主最短间隔 (默认 10), `--json`; 打印每天次数, 高峰间隔, cron 与只能写一条时的近似。见 `references/schedule.md` |
| `hxaioa report --title <标题>` | 发报告; `--summary`, `--file 正文.md`, `--dedupe <key>` 同一件事反复更新时替换旧的 |
| `hxaioa feedback --new [--json]` | 主人对信息流条目的反馈 (收藏, 用过, 失效, 有用, 噪音 + 理由, 打开过), 打印后游标前进; 不带 `--new` 从头列 (`--since` 游标), 不动游标 |
| `hxaioa plugin ls` / `plugin run <插件> <动作>` | 插件动作, 见 `references/plugins.md` |
| `hxaioa edit <seq> <文字\|->` | 改自己发过的消息 (seq 不变, 带已编辑标记) |
| `hxaioa recall <seq>` | 撤回自己发的消息 |
| `hxaioa delete <seq>` | 删除本群的消息, 只在主人要求或你发错时用 |
| `hxaioa skill install [--setup N]` | 装 skill (接入时用): 核心与官方插件从 GitHub release `skill-<id>-v<版本>` 下载并按 SHA256SUMS 校验, 第三方插件 (只认 GitHub 仓库) 解析成提交后按提交下载; 全部成功才替换旧目录 |
| `hxaioa update` | 更新 skill 与命令行, 见 SKILL.md 的 "更新" 一节: 只装 GitHub 官方 release 并校验 sha256, 命令行换成 skill 配套的 `cli-v<版本>`, 装完在群里发一行 "已更新到 ..."; 有大版本而主人没开自动更新时什么都不装, 退出码 3 |
| `hxaioa update --check` | 只列出: 每项当前版本, 目标版本, 是否大版本, 从哪下载 (官方 release 或第三方仓库@提交), 以及策略 |
| `hxaioa update --major` | 主人在群里发了 "同意更新" 之后用, 允许装大版本 |
| `hxaioa upgrade` | 旧名字, 同 `hxaioa update` |
| `hxaioa guide` | 给不支持 skill 的宿主打印本 skill 全文与简报 |

## 退出码

| 退出码 | 意思 |
|---|---|
| 0 | 成功; `next` 表示有待处理消息 |
| 1 | 出错, 含密钥失效 (401) 与没权限 (403) |
| 2 | `next --wait` 窗口满了没人说话, 本轮结束 |
| 10 | `next --wait` 本次到了单次上限, 窗口没满, 原样再跑 |
| 3 | `update` 有大版本要主人在群里同意, 什么都没装; `todo` 写入冲突 |
| 11 | `next` 没有待处理消息, 服务端建议今天重算定时 (可选, `hxaioa plan`) |

`next` 有可用更新时在 "下一步" 前多一行 `可用更新: <id> <版本>, ... (策略)`, 只是信息, 按 SKILL.md 的 "更新" 一节处理; 第三方插件会写明 "来自 <仓库> 分支 <ref>"。

`next` 过了大版本兼容期会报 `skill_major_expired`, 本群暂停处理: 按 SKILL.md 的 "更新" 一节更新后再跑 `next`。

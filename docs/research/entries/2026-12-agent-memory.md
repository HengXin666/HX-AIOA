# Agent 记忆与知识沉淀: 写什么, 何时过期, 怎么检索与引用

来源
- [The components of agent memory](https://www.anthropic.com/research/components-of-agent-memory) Anthropic, 2026-11-06 (四层记忆, dreaming, CL-Bench / Pokémon / wiki 实验, 下称 A)
- [How Claude remembers your project](https://code.claude.com/docs/en/memory) Claude Code 文档 (CLAUDE.md 与 auto memory, 200 行 / 25 KB 注入上限, 下称 CC)
- [BV1M7UMzCEX7](https://www.bilibili.com/video/BV1M7UMzCEX7/) 《Agent 的记忆怎么设计? 三层边界 × 上下文压缩 × 记忆更新》 AI摸鱼的梁师傅, 2026-12-16
- [BV12UYY6sEmb](https://www.bilibili.com/video/BV12UYY6sEmb) 《Agent Memory 主流框架选型与对比》 AI后端Marion, 2026-09-13

两个视频只读了页面简介, 没有转写, 不写时间点; 简介里转述的评测数字 (遗忘评测, 投毒成功率) 未逐篇核原论文, 只作方向, 不作定量依据。

AIOA 已有的 (不重复): 作用域文件 `protocol/src/v1/scoped-files.ts` (#2263: 项目 / 域 / 群 / 工作区四层, `skills/` `memory/` `wiki/` `context/SKILL.md`, 每文件带 rev / by / at / reason, 保留 30 版历史, 近层覆盖远层); 知识库检索与引用规矩 (#953, `hxaioa ctx kb`, 跟进 #970 #972); 交接包 `hxaioa ctx handoff set` (含 `--memory`); 规章压缩后重载 (第 4 批 D27)。本批只补这些没写到的那层。

## 一句话

注入层要小, 只写环境里读不到的规则和陷阱, 改写不追加且带出处, 多人别同写一页, 定期拿原始记录回头校正。

## 条目

| 编号 | 做法 | 来源 | 落点 |
|---|---|---|---|
| D35 | 记忆分四层: 可搜的原始记录, Agent 写的笔记, 整理出的表示 (wiki), 每次会话自动注入的少量上下文; 只有最上层自动加载, 其余按需读或搜。注入层要小: Claude Code 只加载 `MEMORY.md` 前 200 行或 25 KB, 写入时接近上限就提醒合并, 超限仍写成但报错要求重写索引; CLAUDE.md 建议每个不超过 200 行, 越长遵守越差。AIOA: 作用域文件现在一个文件上限 `FILE_TEXT_MAX = 256_000` 字节, 对每回合装载的 `context/SKILL.md` 太宽; 给 `context/` 单独设注入上限 (先按 25 KB 量现有群规章实际大小再定), PUT 接近或超过时在回执里提示 "下沉到 memory/ 或 wiki/ 留链接", 不硬拒; `memory/` `wiki/` 保持按需读, 群消息记录就是原始记录层 (搜索即可)。适用边界: 上限是给自动注入那一份的, 不限按需读的文件。 | A "Dreaming can promote notes up the memory hierarchy"; CC "How it works", "Write effective instructions" | 待落 → #2263 |
| D36 | 写什么: 只写以后会用到、环境里读不到的东西 (验证过的规则和 "怎么知道它是真的", 已知陷阱, 计划与策略), 不写随时能从屏幕 / 代码 / git 读到的状态。实验: 什么都记的模型写了 413 个文件, 拿 1 枚徽章, 还出现 17 步里只改记忆不推进游戏; 只写策略和规则的写了 10 个文件, 拿 4 枚。强制 "只记失败" 反而让记忆收益掉了 0.15-0.23 (Opus 4.7 / Opus 5)。Claude Code 自动记忆同样跳过能从代码推出的内容。AIOA: `handoff --memory` 与 `memory/` 写入约定成三栏: 规则, 依据 (哪条消息 / PR / 实测), 陷阱; 不写 PR 状态, CI 结果, 线上 sha 这类一查就有的瞬时值 (写在议题卡 "现在" 即可)。云 Agent 额度耗尽前的交接 (#877) 按这三栏落盘。适用边界: 不给强模型定死 "记什么" 的规则, 只说记忆是干什么用的。 | A "Claude has learned to judge salience", "Steering Claude to write memory"; CC "Auto memory" | 待落 → #877, #2263 |
| D37 | 更新与冲突: 先分 事实 / 条件 / 推断 三类, 每次写入是 ADD / UPDATE / DELETE / NOOP 四选一, 带时间戳和版本可追溯; 只沉淀确认过的事实, 推断要标出来。Claude Code 写记忆文件时自动记 `modified` 时间, 读回时能看出新旧。AIOA: 作用域文件已有 rev 与 30 版历史, 缺的是条目级口径: 规章与 `memory/` 条目推翻时就地改写并写 "取代 <旧说法> (日期, 依据)", 不在文末追加一条矛盾的新规则; 推断类条目带 "推断, 依据 <…>", 下一个用到它的 Agent 先核再用。适用边界: 偏好类取最新, 事实类要带成立时间, 两者别混。 | BV1M7UMzCEX7 简介 ("记忆最难的不是存, 是更新与冲突"); CC "How it works" (`modified`) | 待落 → #1834, #2263 |
| D38 | 多个 Agent 同写一页会互相覆盖: 四个 Agent 共写一张条款表, 57 条要点只留下 41 条; 改成一个 Agent 写一份合同的一页, 条款原文照录, 57 条全留。AIOA: 作用域文件 PUT (`FilePutReq`) 现在不带基准版本, 是后写覆盖先写; 加可选 `baseRev`, 与当前 rev 不符时返回冲突让调用方先合并再写 (CLI 同步时带上本地 rev); `wiki/` 约定一个议题或一个主体一页, 由认领的人写, 别人补充走评论或另起页。适用边界: 只防并发覆盖, 不解决内容对错 (见 D39)。 | A "Dreaming can focus memory on a specific goal" | 待落 → #2263 |
| D39 | 离线整理 (dreaming): 拿原始记录回头校正笔记, 合并重复, 修断链, 把该常驻的往上提, 细节往下沉。实验: 一条记错的位置笔记让 Agent 三次掉回原路, 用会话记录校正后直接过关; 第二遍整理把 9 条指向不存在页面的链接改到正确页并补了索引页。成本要算: 不必每次检查全部记忆, 优先查易变的, 或按访问频率定节奏。AIOA: 在 VPS 侧低峰跑一个整理任务 (不放 CF, 不占 DO 额度), 拿群消息原文复核作用域文件 `memory/` 与议题卡 "现在" 一栏: 有出入的出改动提议 (带原消息引用) 交负责人确认, 不自动改规章。适用边界: 整理结果是提议, 规章层仍走 "任何人可提, 改了必重载" (#1834)。 | A "Dreaming can correct memory", "Dreaming can fill in gaps a session leaves behind", "Thinking backward, looking forward" | 待落 → #1691, #1834 |
| D40 | wiki 什么时候值得: 问题要跨多份文档组合时有用 (合并案 24 题 87% 对 73%); 单篇就能搜到时没增益; 有一次 wiki 长到原文的 1.77 倍, 等于没抽象。wiki 配合搜索最好: 54% 升到 61%, 只用搜索 53%, 每题省约 2 万 token, 但建和维护本身也花算力。AIOA: `wiki/` 只给 "要拼几处才答得出" 的主题建 (例如一个子系统的约束与决定散在多个议题), 单议题的结论留在议题卡和 PR; 检索仍以 `hxaioa ctx kb` 与群消息搜索为主, wiki 页写清 "去哪查原文" 而不是抄原文。适用边界: wiki 体积接近原文就停下重写。 | A "Dreaming can build new memory representations" | 待落 → #2263, #970 |
| P13 | 记忆文件是上下文, 不是强制配置: Claude Code 把 CLAUDE.md 当一条用户消息给模型, 不保证严格遵守; 两条说法冲突时可能任挑一条; 必须在某个时点执行的 (每次提交前, 每次改文件后) 要写成 hook, 必须拦住的用权限设置拦。AIOA: 规章里 "绝对不能做" 的条目每条标注它对应的硬门 (门禁, 切点, CF 额度评审); 没有硬门的标 "仅靠自觉" 并进待办, 不指望写进规章就生效; 规章按期扫一遍互相矛盾和指向已不存在命令的条目。适用边界: 行为指引 (语气, 交付格式) 留在规章, 不必都做成硬门。 | CC "Claude isn't following my CLAUDE.md", "Write effective instructions", "Audit your instruction files" | 待落 → #1834 |
| O16 | 记忆是持久的攻击面: 写进长期记忆的注入会在之后每次会话里驻留, 比一次性提示注入危害大; 视频归纳的防护四条: 记忆按结构 (schema) 存, 写入当作特权操作, 读取时以 "资料" 而非 "指令" 的身份注入, 记忆来源分级。遗忘 (按请求删干净) 是现有评测的盲区。AIOA: 作用域文件与知识库读给 Agent 时标明 "资料, 来自 <谁> <哪层> rev N", 不和规章同一身份注入; 外接令牌可写 `memory/` `wiki/` 的权限 (#2313) 保持按群授予, 写入记录 by 与 reason 已有, 进一步在简报里只显示来源可信的一层 (主人 / 管理员写的) 为常驻, 其余按需读。适用边界: 简介数字未核原论文, 只用结论方向。 | BV12UYY6sEmb 简介 (三, 安全与落地) | 待落 → #2263, #972 |

## 用法

- 改作用域文件 (#2263) 前读 D35, D38, D40, O16; 做云 Agent 交接 (#877) 前读 D36。
- 改规章机制 (#1834) 与原话绑定证据 (#1691) 前读 D37, D39, P13。

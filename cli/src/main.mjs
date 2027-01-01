#!/usr/bin/env node
// hxaioa: HX-AIOA Agent 命令行。配置一次 (login), 之后直接收发消息, 长连监听; 装了 skill 的 Agent 一轮用 next / send --covers / done
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { reportFailed, sendWithFiles, uploadFile } from "./attach.mjs";
import { ctx } from "./ctx.mjs";
import { DIRECT_USAGE, direct } from "./direct.mjs";
import { configPath, loadConfig, loadState, saveConfig, saveHead } from "./config.mjs";
import { print } from "./format.mjs";
import { ApiError, VERSION, call, enc } from "./http.mjs";
import { syncHistory } from "./history.mjs";
import { next } from "./next.mjs";
import { plan } from "./plan.mjs";
import { pinCid, reroute } from "./route.mjs";
import { PATH_AGENT_DONE, PATH_AGENT_ME, PATH_AGENT_TRIGGER, PATH_FILES, PATH_FILE_COMMIT, PATH_MESSAGES, hostTimeZone } from "./proto.mjs";
import { install, installedText, skillGuide } from "./skill.mjs";
import { feedback } from "./feedback.mjs";
import { edit, pathEdit } from "./ctx-edit.mjs";
import { update } from "./updates.mjs";
import { plugin } from "./plugin.mjs";
import { todoAdd, todoLine, todoSet } from "./todo.mjs";
import { watch } from "./watch.mjs";

const HELP = `hxaioa ${VERSION}  HX-AIOA Agent 命令行

一轮 (装了 hx-aioa skill 的 Agent)
  hxaioa next [--wait 秒] [--timeout 秒] [--no-space]   待处理消息; 没有就等人说话。退出码 0 有消息, 10 原样再跑, 2 idle 本轮结束, 11 空闲且服务端建议重算定时; 有消息时先把作用域文件同步到 .hx-aioa/files/<群> (--no-space 关掉)
  hxaioa send <文字|-> --reply seq --covers 849,850   回复并把这些 seq 记为已处理
  hxaioa done <seq...>             不用回复的记为已处理
  hxaioa todo add <标题> [--prio n] [--area 生活] [--due "11-30 18:00"] [--remind 分钟] [--every month|2week] [--star] [--alarm]
                [--repo r] [--issue n] [--topic 议题id] [--parent id] [--after id,id] [--note s] [--src seq] [--id id]
                同群已有同 repo#issue 的待办时拒建并给出那条的 id, 改用 todo set; --topic 关联议题, 议题结单时这条自动改已完成
  hxaioa todo set <id> [--title t] [--state open|hold|doing|done] [--prio n] [--repo r] [--issue n] [--topic 议题id] [--parent id] [--after id,id] [--note s]
  hxaioa todo done <id> [--note s]     冲突时打印当前行, 退出码 3
  hxaioa feedback --new [--json]   推送前先读: 主人对信息流条目的反馈 (收藏, 用过, 失效, 有用, 噪音 + 理由, 打开过), 打印后游标前进;
                                   不带 --new 从头列 (--since 游标), 不动游标
  hxaioa skill install [--setup N] [--dir 目录]   从 GitHub 官方 release 装 skill 并校验 sha256 (接入语里用)
  hxaioa update | upgrade [--check] [--major]   更新 skill 与命令行: 只装 GitHub 官方 release 并校验 sha256, 装完在群里说一句;
                                   --check 只列出; 大版本在主人没开自动更新时要主人在群里同意后加 --major (upgrade 同 update)
  hxaioa me --trigger <定时表达式>     可选: 上报定时任务的触发方式 (顺带上报本机时区)
  hxaioa plan [--pool-used % --pool-reset ISO时间 --daily-used %] [--min-interval 分钟] [--json]
                                   按本群事件时段与宿主额度给出定时建议 (cron)

其它
  hxaioa login <服务地址> <密钥>   保存配置 (${configPath}, 权限 600) 并验证
  hxaioa me                        我是谁: 名字, 本群, 可读的群
  hxaioa guide [--ack]             装了 skill: 打印 SKILL.md 与简报; 没装: 打印专属指令, --ack 顺带报到
  hxaioa send <文字|->  [-c 群] [--reply seq] [--title 标题] [--html 文件] [--priority need_me|worth_reading] [--covers seq,...] [--file 路径 ...]
                                   --file 可写多次: 每个文件一条消息, 正文跟第一个文件走; 自动判类型, 大文件分片; 失败逐个报, 退出码 1
  hxaioa read  [-c 群] [--new] [--since seq] [--before seq] [--limit n] [--json]
  hxaioa watch [-c 群] [--all] [--once] [--timeout 秒] [--window 秒] [--any] [--exec 命令] [--json] [--mine] [--interval 秒]
  hxaioa memory [--add 一句话] [--set 全文|-]   长期记忆 (存服务端, 最多 4000 字)
  hxaioa todos [-c 群] [--all] [--json]          本群待办; --all 含已完成
  hxaioa plugin ls [--json]        所属账号启用的插件与它们的动作 (插件清单 actions 声明, [写] 是会改数据的)
  hxaioa plugin run <插件> <动作> [--json] ['{"入参":"值"}'|-]   执行一条动作, 插件可只写名字 (todo); 入参是 JSON 对象, - 读标准输入
  hxaioa history [-c 群] [--limit 条数]          历史存本地文件 (增量), 打印路径, 用 grep / sed 节选
  hxaioa typing [-c 群]            告诉群里 "正在输入"
  hxaioa recall <seq> | delete <seq>
  hxaioa edit <seq> <文字|-> [--json]   改自己发过的消息 (seq 不变, 带 已编辑 标记); 只能改自己的
  hxaioa report --title 标题 [--summary 摘要] [--file 正文.md] [--dedupe key]
  hxaioa api <METHOD> <路径> [JSON|-]
  hxaioa version | --version | -v  只打印版本号一行 (如 0.9.11), 给脚本解析, 与发版 tag cli-v<版本> 一致
  hxaioa help | -h                 本帮助; 全部命令与维护方式见仓库 docs/client/cli.md

外接令牌 (本地 Agent 与用户触发的云 Agent, hxc_ 令牌, 不用群密钥)
  hxaioa ctx login <服务地址> <hxc_令牌>    之后 ctx me | rooms | read <群> | thread <seq> | bundle <seq> | search <词>
  hxaioa ctx listen [--exec 命令] [--timeout 秒] [--poll]   阻塞到被 @ (默认 WS, --poll 长轮询), 打印触发包后退出 (0 触发, 2 超时)
  hxaioa workspaces [--prompt 名字] [--json]   能用的工作区: 每项现在该连哪台, 登录命令 (各用一个 HXOA_PROFILE); 主人加撤权限后再查就是新的 (同 hxaioa ctx workspaces)
  hxaioa workspaces new <名字> [--near 工作区] [--repo owner/name] [--project 项目]
                                   令牌有 provision 权限时开通工作区: 建在 near 旁边, 直授给自己, 并进项目映射, 放行 GitHub 仓库, 逐项打印核验
  hxaioa workspaces check <名字> [--repo ...] [--project ...]   只核验开通的各项配好没有, 不改任何东西
  hxaioa workspaces selfcheck [--json]   工作区自检: 清单里带登录的逐个真登录, 读一行代码, git ls-remote origin, 结果回报; ctx login 后自动跑, 不过的不算能干活 (退出码 1)
  hxaioa workspaces grant|ungrant <令牌 id 或名字> <工作区...>   要 provision: 把自己能用的工作区转授给同一颁发人的另一把令牌 / 收回, 它再查清单当场带登录
  hxaioa ctx done   办完结束: 吊销自己这把令牌 (临时令牌用完即收)
  hxaioa ctx await <群> --after seq [--topic id] [--from 名字] [--timeout 秒]   派活后挂起等回复, 有人回立即打印退出 (0 有回复, 2 超时, 1 令牌失效)
  hxaioa ctx sub <Agent 名|令牌 id|all> [--seq n] [--follow] [--exec 命令] [--timeout 秒]   订阅 Agent 的执行 (#1117): 跑完立刻唤醒并打印结果 (0 跑完, 3 失败, 2 超时), --follow 每回合都唤醒
  hxaioa ctx watch [--mention-only] [--room 群,群] [--topic id] [--from 名字] [--kind 类型] [--cursor n] [--exec 命令]   全局消息流 (#1033): 一条连接收令牌可读的所有群, 一行一条 NDJSON;
                                   与上面单群 watch (群密钥) 和 ctx listen (只等一条 @ 就退出) 不同, 常驻不退出; 详见 hxaioa ctx
  hxaioa ctx working --room <群> [--off]   在群里显示 / 清除 "处理中" (--exec 期间自动)
  hxaioa ctx status [--room 群] [--phase 阶段] [--blocked 原因] [--product 产品] [--ack id]   本地 Agent 上报在做什么, 卡在哪, 能力与额度 (#2419)
  hxaioa ctx ctl <令牌 id|名字> cancel | resume <会话> [--checkpoint seq]   给本地 Agent 发取消 / 续跑, 离线上线补投 (#2419)
  hxaioa ctx send <群> <文字|-> [--reply seq] [--mention id,...] [--cause seq] [--cid 键] [--topic id] [--file 路径 ...]   不带子命令看完整用法
  hxaioa ctx dispatch <Agent> --room <群> [--topic id] [--name 名] [--readonly]   调度: 把网关 Agent 桥接接进群 / 议题 (默认带工作区, --readonly 明说只读), 之后在那里 @ 它派活 (不用 ask 派活)
  hxaioa ctx topics <群> [--all] | topic <id> [--set-now 文字] [--set-story -] [--set-tag 分类|-] [--link url] [--close 结论]   议题: 列, 读, 改卡
  hxaioa ctx topic create <群> <标题> --tag <分类> [--goal 文字|-] [--link url] [--anchor seq | --quote seq | --seqs 1,2,3]   开议题, 带主分类
  hxaioa ctx pin <seq> | unpin <seq> | pins <群>   群内消息置顶 / 取消 / 列表 (不是群置顶); 谁能置顶由服务端按群角色定
  hxaioa ctx context <群> [--set 文件 --reason 理由]  装载群的共享上下文 (约束规章): 首次全文, 之后增删行或沿用, 自动回执; --set 改群层
  hxaioa ctx space <群> [--dir 目录] | space ls <群> | space put|rm <群> <路径> --reason 理由   作用域文件 (#2263): 同步 skills/ memory/ wiki/ context/ 到 .hx-aioa/files/<群> (skills 链到 .claude/skills), 列树, 写回 / 删一个文件 (put 从 stdin 读)
  hxaioa ctx board [--mine] [--all] | board set <id> [标题] [--state doing|done] [--who 谁] [--link url] [--topic 议题id] [--parent id]   任务看板 (#1062): 读整块板 (默认只列顶层), 写自己那组, 可挂到父项下, 已完成的主人勾选清除
  hxaioa ctx todos <群> [--topic 议题id]   本群待办 (#2149, 要 read): 本群待办加看板上关联本群议题的活, --topic 只看关联这个议题的
  hxaioa ctx cf [--prev] [--top n] [--entry 关键词] [--json]   CF 计量 (#1106): 行读写, 请求, DO 时长与 "入口 + 语句" 明细, --prev 前一天; 跑一次查一次
  hxaioa ctx pause | hxaioa ctx resume   全局急停 (#2424, 要 dispatch): 暂停或恢复所有派活出口, 被拦的各留一条 已暂停, 未投递
  hxaioa ctx idle [--run [--force]] [--json]   无人干活对账送达簿 (#1918, 要 dispatch): 每轮送了哪个群, 消息 seq, @ 了谁, 没送的原因; --run 当场跑一轮
  hxaioa ctx legacy [--json]   旧收消息入口近 14 天调用与连续为 0 天数 (#1195, 要 read): role=chat 满 14 天为 0 可下线; 不用主人令牌
  hxaioa ctx file <seq|文件 id> [-o 路径|目录] [--force] [--json]   取群里的图片与文件到本地 (读到 [图片 ... file:<id>] 时用), 打印保存的路径; 发用 ctx send --file
  hxaioa ctx ... --proxy 出口1,出口2 | --profiles 账号1,账号2   失败分类 (#998): 网络 (断网 / 超时 / 5xx) 换下一个出口重跑, 额度 (429 / 余额) 换下一个账号重跑; 用尽退出码 6 网络, 7 额度, --json 多一行 {ok:false,kind,action,hint}
  hxaioa ctx pool [--json]   人员池一处看清 (#1251): 谁在干活 (哪个议题), 谁可复用, 额度; dispatch 命中同群空闲的已接入 Agent 时复用原令牌不接新人
  hxaioa ctx agents | ask <Agent> <文字|-> [--project id] [--wait 秒] | reply <messageId>   调度颁发人网关里的云 Agent (要 dispatch 权限)
  hxaioa ctx agent rename|move ... | bridges [--json] | receipts [--json] | swap [--apply] | release <令牌id> room|revoke | reconnect <令牌id|名字>|--stale   改网关 Agent, 桥接监控, 换人, 收回, 连不上工作区的取消重开
  hxaioa ctx react <seq> [表情] [--off] | reactions <seq>   贴 / 取消表情, 看谁贴了
  hxaioa ctx vote create <群> <问题> <选项...> [--multi] | cast <seq> <选项号> [--off] | show <seq>   投票
  hxaioa ctx edit <seq> <文字|-> [--json]   改自己发过的消息 (同 hxaioa edit, 外接令牌身份)
  hxaioa ctx register --name <名字> ...   有 register 权限时自助接入
  hxaioa ctx grant ls | set <令牌 id> [--name] [--scope] [--perms]   有 register 时改自己接进来的子接入 (不能改自己, 不超过自己)
  hxaioa ctx handoff [set --progress .. --conclusions .. --todos .. --memory ..]   交接包: 换对话或换人接手时带给下一位
  hxaioa ctx kb "<问句>" [--source topic,handoff,pick]   查工作区知识库
  hxaioa ctx mcp                    以上调度命令包成 stdio MCP 服务
  hxaioa ctx                        不带子命令: 打印全部 ctx 子命令与完整参数

直连 BotArk (不经 CF, 凭本地 BotArk 管理密钥; 看人, 查额度, 发任务等回复, 听终局事件)
${DIRECT_USAGE.split("\n").slice(1).join("\n")}
  hxaioa direct                    不带子命令: 打印直连用法

  不写 -c 就是本群。文字写 - 表示从标准输入读。环境变量 AIOA_SERVER / AIOA_KEY 可代替 login。
  watch 默认只等人发的消息, --any 时别的 Agent 和系统消息也算; 消息打印 (或 --exec) 之后才记为读到。
  watch --once 退出码: 0 来了一条; 2 等满了没人说话; 3 专属指令更新了 (先 guide --ack);
    4 本次 --timeout 到了但 --window 还没满, 再跑一次接着等 (命令有时长上限时用)。
  hxaioa 不会自己装任何东西: next 有可用更新时只打印一行 "可用更新: ... (策略)", 由你按策略运行 hxaioa update。`;

const STR = { type: "string" };
const BOOL = { type: "boolean" };
const OPTIONS = {
  channel: { ...STR, short: "c" },
  output: { ...STR, short: "o" },
  ...Object.fromEntries(["reply", "title", "html", "priority", "since", "before", "limit", "timeout", "exec", "interval", "window", "add", "set", "summary", "dedupe"].map((k) => [k, STR])),
  ...Object.fromEntries(["wait", "setup", "dir", "covers", "trigger", "prio", "repo", "issue", "parent", "note", "src", "state", "id", "area", "due", "remind", "every", "pool-used", "pool-reset", "daily-used", "min-interval", "around", "after", "from", "has", "room", "profile", "cause", "cid", "prompt", "topic", "set-now", "set-story", "set-goal", "set-tag", "tag", "link", "goal", "anchor", "quote", "seqs", "close", "revert", "max-chars", "project", "group", "platform", "name", "purpose", "account", "save", "progress", "conclusions", "todos", "memory", "source", "confirm", "proxy", "profiles", "cursor", "kind", "who", "top", "entry", "seq", "near", "scope", "perms", "reason", "level", "export", "to", "mode", "packet", "re", "why", "phase", "owner", "accept", "deliver", "lease"].map((k) => [k, STR])),
  ...Object.fromEntries(["new", "json", "all", "once", "mine", "any", "ack", "star", "alarm", "check", "major", "off", "poll", "edits", "quota", "full", "create", "workspace", "readonly", "flat", "pick", "apply", "mention-only", "multi", "force", "prev", "follow", "refresh", "clear", "stale", "run", "no-context", "no-space", "heartbeat"].map((k) => [k, BOOL])),
  // 本地 Agent ctx status / ctx ctl 的选项 (#2419 漏登记, #2544 端到端实测发现 strict 解析报 Unknown option)
  ...Object.fromEntries(["task", "product", "models", "quota-left", "quota-reset", "detail", "until", "blocked", "thread", "checkpoint"].map((k) => [k, STR])),
  ...Object.fromEntries(["run-tests", "write-repo", "idle", "unblock"].map((k) => [k, BOOL])),
  mention: { ...STR, multiple: true },
  // send / ctx send 可多个; report 取最后一个
  file: { ...STR, multiple: true },
  // ctx thread say result 的证据 (#2425), 可多个
  evidence: { ...STR, multiple: true },
  help: { ...BOOL, short: "h" },
  version: { ...BOOL, short: "v" },
};

const num = (v) => (v === undefined ? undefined : Number.parseInt(v, 10));
const stdin = () => readFileSync(0, "utf8");
const out = (v) => process.stdout.write(`${typeof v === "string" ? v : JSON.stringify(v, null, 2)}\n`);

function seqs(list) {
  const all = list.flatMap((s) => String(s).split(/[,\s]+/)).filter(Boolean).map((s) => Number.parseInt(s.replace(/^#/, ""), 10));
  if (!all.length || all.some((n) => !Number.isInteger(n) || n <= 0)) throw new ApiError(0, "seq 要是正整数, 如 849 850 或 849,850");
  return [...new Set(all)];
}

async function whoami(cfg) {
  const r = await call(cfg, "GET", PATH_AGENT_ME);
  saveConfig({ me: r.me });
  return r.me;
}

async function channelOf(cfg, v) {
  if (v.channel) return v.channel;
  if (cfg.channel) return cfg.channel;
  return (cfg.me ?? (await whoami(cfg))).channel;
}

const COMMANDS = {
  async login(cfg, v, [server, key]) {
    if (!server || !key) throw new ApiError(0, "用法: hxaioa login <服务地址> <密钥>");
    const next = { ...cfg, server: server.replace(/\/+$/, ""), key };
    const me = (await call(next, "GET", PATH_AGENT_ME)).me;
    saveConfig({ server: next.server, key, me });
    out(`已登录: ${me.name} (本群 ${me.channel ?? "无"})`);
  },
  async me(cfg, v) {
    if (v.trigger === undefined) return out(await whoami(cfg));
    const tz = hostTimeZone();
    const r = await call(cfg, "POST", PATH_AGENT_TRIGGER, { expr: v.trigger, ...(tz ? { tz } : {}) });
    const t = r.trigger ?? r;
    out(`已记下触发方式: ${t.expr ?? v.trigger}${t.every ? ` (约每 ${t.every} 秒)` : ""}${t.tz ? ` 时区 ${t.tz}` : ""}`);
  },
  async guide(cfg, v) {
    if (cfg.skill?.dir && !v.ack) return out((await skillGuide(cfg)).join("\n"));
    const res = await call(cfg, "GET", "/api/v1/chat-agent/guide", undefined, { raw: true });
    const version = res.headers.get("X-Aioa-Guide-Version");
    out(await res.text());
    if (!v.ack) return;
    const ok = (await call(cfg, "POST", "/api/v1/chat-agent/ack", { version })).ok;
    if (ok) saveConfig({ guide: version });
    out(ok ? `已报到 ${version}` : "报到失败");
  },
  async skill(cfg, v, [sub]) {
    if (sub !== "install") throw new ApiError(0, "用法: hxaioa skill install [--setup N] [--dir 目录]");
    out(installedText(await install(cfg, { setup: v.setup, dir: v.dir })));
  },
  next: (cfg, v) => next(cfg, v),
  plan: (cfg, v) => plan(cfg, v, out),
  async done(cfg, v, list) {
    const r = await call(cfg, "POST", PATH_AGENT_DONE, { seqs: seqs(list) });
    out(`已记为处理完, 游标 #${r.cursor}, 还剩 ${r.left} 条没处理`);
  },
  update: (cfg, v) => update(cfg, v, out),
  feedback: (cfg, v) => feedback(cfg, v, out),
  // 旧名字, 和 update 一样
  upgrade: (cfg, v) => update(cfg, v, out),
  plugin: (cfg, v, args) => plugin(cfg, v, args, out, stdin),
  async todo(cfg, v, [sub, arg]) {
    const ch = await channelOf(cfg, v);
    if (sub === "add") return todoAdd(cfg, ch, v, arg, out);
    if (sub === "set") return todoSet(cfg, ch, v, arg, out);
    if (sub === "done") return todoSet(cfg, ch, { ...v, state: undefined }, arg, out, { state: "done" });
    throw new ApiError(0, "用法: hxaioa todo add|set|done ...");
  },
  async send(cfg, v, [text]) {
    const files = v.file ?? [];
    const body = { text: text === "-" || (text === undefined && !files.length) ? stdin() : (text ?? "") };
    if (v.channel) body.channel = v.channel;
    if (v.reply) body.reply = num(v.reply);
    if (v.title) body.title = v.title;
    if (v.priority) body.priority = v.priority;
    if (v.html) body.html = readFileSync(v.html, "utf8");
    if (v.covers) body.covers = seqs([v.covers]);
    if (!files.length) return out(await call(cfg, "POST", PATH_MESSAGES, body));
    // 标题, html, covers 只跟第一条; 文件登记到 -c 给的群, 没给是本群
    const { title, html, covers, ...each } = body;
    const first = { ...(title ? { title } : {}), ...(html ? { html } : {}), ...(covers ? { covers } : {}) };
    const upload = (f) => uploadFile(cfg, { create: PATH_FILES, commit: PATH_FILE_COMMIT }, v.channel ? { channel: v.channel } : {}, f);
    const post = (t, file, i) => call(cfg, "POST", PATH_MESSAGES, { ...each, ...(i ? {} : first), text: t, ...(file ? { file } : {}) }, { retry5xx: false });
    const r = await sendWithFiles({ files, text: body.text.trim() ? body.text : "", upload, post });
    out(v.json ? r : r.sent);
    return reportFailed(r.failed);
  },
  async read(cfg, v) {
    const ch = await channelOf(cfg, v);
    const limit = num(v.limit) ?? 50;
    const q = v.before ? `before=${num(v.before)}` : `since=${v.new ? (loadState().heads[ch] ?? 0) : (num(v.since) ?? 0)}`;
    const r = await call(cfg, "GET", `/api/v1/chats/${enc(ch)}/messages?${q}&limit=${limit}`);
    for (const ev of r.messages ?? []) print(ev, v.json);
    if (v.new && r.head) saveHead(ch, r.head);
  },
  async watch(cfg, v) {
    // 每次重新问身份: 轮换密钥或改名后, 旧的 sourceId 会把自己的消息当成别人的
    const me = await whoami(cfg).catch(() => cfg.me);
    const channels = v.all ? null : [await channelOf(cfg, v)];
    const opts = { channels, once: v.once, timeout: num(v.timeout), window: num(v.window), json: v.json, exec: v.exec, mine: v.mine, any: v.any, interval: num(v.interval) };
    return watch(cfg, me, { ...opts, guide: cfg.guide });
  },
  async memory(cfg, v) {
    const path = "/api/v1/chat-agent/memory";
    if (v.set !== undefined) return out(await call(cfg, "PUT", path, { text: v.set === "-" ? stdin() : v.set }));
    const cur = await call(cfg, "GET", path);
    if (v.add === undefined) return out(cur.text || "(还没有记忆)");
    const stamp = new Date().toISOString().slice(0, 10);
    const r = await call(cfg, "PUT", path, { text: [cur.text, `- ${stamp} ${v.add.trim()}`].filter(Boolean).join("\n") });
    out(`已记, 共 ${r.text.length} 字`);
  },
  async history(cfg, v) {
    const ch = await channelOf(cfg, v);
    const h = await syncHistory(cfg, ch, num(v.limit));
    if (v.json) return out(h);
    out(`${h.file}\n共 ${h.count} 条 (#${h.first} 到 #${h.last}), 本次拉了 ${h.fetched} 条。一行一条, 首行 "#seq 时间 名字: 正文", 多行正文缩进两格; 两端收进回合卡卡顶的那条照常在, 名字后标 [收进回合卡 #卡]。`);
    out(`节选: grep -n "关键词" ${h.file} | tail -20; sed -n '100,160p' ${h.file}; 原始 JSON 在 ${h.json}`);
  },
  async todos(cfg, v) {
    const r = await call(cfg, "GET", `/api/v1/chats/${enc(await channelOf(cfg, v))}/todos`);
    const list = (r.todos ?? []).filter((t) => v.all || (t.state !== "done" && t.state !== "dropped"));
    if (v.json) return out(list);
    if (!list.length) return out("(没有待办)");
    for (const t of list) out(todoLine(t));
  },
  async typing(cfg, v) {
    out(await call(cfg, "POST", `/api/v1/chats/${enc(await channelOf(cfg, v))}/typing`, {}));
  },
  recall: (cfg, v, [seq]) => call(cfg, "DELETE", `/api/v1/events/seq/${num(seq)}?mode=recall`).then(out),
  edit: (cfg, v, args) => edit(call, cfg, v, args, pathEdit),
  delete: (cfg, v, [seq]) => call(cfg, "DELETE", `/api/v1/events/seq/${num(seq)}?mode=delete`).then(out),
  async report(cfg, v) {
    if (!v.title) throw new ApiError(0, "report 需要 --title");
    const data = { title: v.title, ...(v.summary ? { summary: v.summary } : {}), ...(v.file?.length ? { markdown: readFileSync(v.file.at(-1), "utf8") } : {}) };
    out(await call(cfg, "POST", "/api/v1/events", { kind: "report", data, ...(v.dedupe ? { dedupeKey: v.dedupe } : {}), ...(v.channel ? { channel: v.channel } : {}) }));
  },
  async api(cfg, v, [method, path, body]) {
    if (!method || !path) throw new ApiError(0, "用法: hxaioa api <METHOD> <路径> [JSON|-]");
    out(await call(cfg, method.toUpperCase(), path, body === "-" ? stdin() : body));
  },
  ctx: (cfg, v, rest) => ctx(v, rest),
  workspaces: (cfg, v, rest) => ctx(v, ["workspaces", ...rest]),
  direct: (cfg, v, rest) => direct(v, rest),
};

// ctx listen 结束即退出: 拆不掉的半开连接或残留定时器不能挂住进程
let hardExit = false;
const flushed = (s) => new Promise((r) => s.write("", r));

// 失败时换出口 / 账号重跑要用 (#998 片4)
let args = { values: {}, cmd: "" };

async function main() {
  const { values, positionals } = parseArgs({ options: OPTIONS, allowPositionals: true, strict: true });
  const [cmd, ...rest] = positionals;
  args = { values, cmd };
  pinCid(values);
  // 纯版本号一行, 给脚本解析; 不读配置, 没登录也能跑
  if (values.version || cmd === "version") return out(VERSION);
  if (!cmd || cmd === "help" || values.help) return out(HELP);
  if (!COMMANDS[cmd]) throw new ApiError(0, `未知命令: ${cmd}。可能是 hxaioa 版本太旧, 先运行 hxaioa update 再试; hxaioa help 看全部命令。`);
  hardExit = (cmd === "ctx" && ["listen", "watch", "await"].includes(rest[0])) || (cmd === "direct" && ["send", "listen"].includes(rest[0]));
  const cfg = loadConfig();
  const code = await COMMANDS[cmd](cfg, values, rest);
  if (typeof code === "number") process.exitCode = code;
}

async function finish() {
  if (!hardExit) return;
  await Promise.all([flushed(process.stdout), flushed(process.stderr)]);
  process.exit();
}

main()
  .catch((e) => {
    if (e instanceof ApiError) return void (process.exitCode = reroute(e, args.values, args.cmd));
    process.stderr.write(`${e.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" ? e.message : e.stack}\n`);
    process.exitCode = 1;
  })
  .then(finish);

import type { PromptDefIn, PromptSection, PromptVar } from "./prompts";

// 提示词注册表的条目, 按业务场景分组 (docs/features/prompts.md); 变量写 {{变量}}, 条件写 {{#if 变量}}...{{/if}}, sample 是页面预览用的示例值
const GROUP = "云 Agent · 定时巡群";
const BOT = "本地 Agent 与云 Agent · 用户触发";
const NOTE = "提示与报错";
const CLIENT = "客户端";
const PROBE = "探针";
const R_COPY = "主人在 App 里复制, 粘给 Agent 一次";

const v = (name: string, desc: string, sample: string, required?: boolean): PromptVar => ({ name, desc, sample, ...(required ? { required } : {}) });
const TITLE = v("title", "群名", "福利羊毛");
const CHANNEL = v("channel", "群 id", "c_demo");
const BASE = v("base", "服务地址", "https://aioa.example.com");
const NAME = v("name", "Agent 名字", "羊毛助手");
const HARK_GUIDE = v("harkGuide", "与 Hark 交流的指南 (提示词 agent-hark-guide, #899); 接入种类是 Hark 类 (协议 harkClassOf) 时为空", "群里的 Hark 类云 Agent ...");
const KB_GUIDE = v("kbGuide", "知识库与引用规矩 (提示词 agent-kb-guide, #972); 令牌没有 read 权限 (查不了知识库) 时为空", "知识库与引用 (#953): ...");
const VERSION = v("version", "版本号", "9.0");
const GUIDE_PATH = v("guidePath", "拉专属指令的接口路径", "/api/v1/chat-agent/guide");
const INSTALL = v("install", "装命令行的整行命令 (钉死版本, 校验 sha256)", 'd=$(mktemp -d) && cd "$d" && curl -fsSL -O ... && install -m 755 hxaioa.mjs ~/.local/bin/hxaioa', true);
const CLI_VER = v("cliVersion", "钉死的命令行版本", "0.7.0");
const KEY = v("key", "刚生成的密钥, 重新设置时为空", "hxk_xxx");
// 下面三个只给主人改过的旧正文用 (#693 起任务来自面板, 默认正文不再有占位)
const MARK = v("mark", "旧写法: 任务段的标题", "要你做的事");
const FILL = v("fill", "旧写法: 主人没写任务时的占位开头", "发出前把这一行换成你的任务");
const KEEP = v("keep", "旧写法: 重新设置时每轮任务的占位", "原来定时任务里写的任务, 原样保留");
const TASK = v("task", "主人在接入向导写的每轮任务; 没写时为空 (文档里给占位), 插件群也为空", "整理最新帖子");
const PLUGIN = v("plugin", "插件名, 只有插件群有", "点子待办");
const PLUGIN_TASK = v("pluginTask", "插件清单里的一句话任务 (去掉句末句号), 清单没写时为空", "把新想法整理成待办");
const WHERE = v("where", "群: 带引号的群名, 与 id 不同时后面括号写 id", '"福利羊毛" (c_demo)');
const AUTO = v("auto", "开了大更新自动执行时为 1, 否则为空", "");
const FEED = v("feed", "信息流群为 1, 否则为空", "1");
const COMMON = [TITLE, BASE, v("repo", "源码仓库地址", "https://github.com/HengXin666/HX-AIOA"), CLI_VER, INSTALL, v("skill", "核心 skill 名", "hx-aioa"), v("setup", "接入版本", "1", true), AUTO];
// 骨架的五段 (#693, 协议 connect-prompt.ts): 由 connect-parts 的各节按接法渲染好再填进来
const PARTS = [
  v("identity", "身份与背景 (connect-parts 的 group 或 bot 节)", "帮我接入 HX-AIOA 群 \"福利羊毛\"。..."),
  v("taskPart", "主人在面板写的任务原话 (task 节), 没写时为空", "我要你做的事 (我的原话, 照做): ..."),
  v("setupPart", "安装与登录 (setup 节)", "依次执行 (需要 Node 22+) ..."),
  v("modePart", "接法 (listen / schedule / push / feed 节)", "建一个定时任务 ..."),
  v("keepPart", "保持最新 (keep 节)", "更新: hxaioa 输出 \"可用更新\" 时 ..."),
];
const TASK_PART = PARTS[1]!;
// 骨架 (#693) 的正文只用五段, 原来的必填变量放宽, 主人改过的旧正文照样认
const loose = (vs: readonly PromptVar[]): PromptVar[] => vs.map(({ required: _r, ...x }) => x);
const PUSH_DOC = v("pushDoc", "仅推送接法的说明文档地址", "https://github.com/HengXin666/HX-AIOA/blob/main/docs/agent-push.md");
// 独立评审节点 (#769) 几份提示词共用的 PR 变量
const WF_PR_VARS = [v("repo", "仓库 owner/name", "HengXin666/HX-AIOA"), v("number", "PR 号", "770", true), v("sha", "head 提交前 7 位", "0123456", true), v("url", "PR 地址", "https://github.com/HengXin666/HX-AIOA/pull/770"), v("title", "PR 标题", "feat(agent): 独立评审节点")];
const sec = (key: string, title: string, reader: string, vars: PromptVar[] = []): PromptSection => ({ key, title, reader, vars });
const R_GROUP_MSG = "群里的 Agent 与主人, 服务端以系统消息发到群里";
const R_MCP = "用扩展密钥连待办 MCP 的客户端";
const R_TASK = "主人在接入向导 \"让它做什么\" 点这一条, 填进任务框, 成了接入语里的每轮任务 (Web 与安卓)";
const R_PROBE = "Agent GUI 探针替主人发给本机编程 Agent; 探针连上 Hub 时取一次";
const FROM = v("from", "之前的 Agent", "Codex");
const KIND = v("kind", "附件种类: 图片, 音频或文件", "图片");
const FILE_NAME = v("name", "附件名", "截图.png");
const R_CTX = "本地 Agent: 群里接入时先选产品, 它打开一句话接入里的网页指引读到这份; 之后被 @ 只收触发包 (数据, 不是提示词)";
const CTX_VARS = [
  v("name", "机器人名字", "小助手"),
  BASE,
  v("token", "外接令牌", "hxc_xxx", true),
  CLI_VER,
  v(INSTALL.name, INSTALL.desc, INSTALL.sample),
  v("listen", "令牌有 listen 权限时为 1, 否则为空", "1"),
  v("send", "令牌有 send 权限时为 1, 否则为空", "1"),
  v("read", "令牌有 read 权限时为 1, 否则为空", "1"),
  v("scope", "令牌范围的中文说明", "项目 \"产品组\""),
  v("product", "主人选的产品名, 只给通用接入语用; 选 \"其他本地 Agent\" 时为空", "Gemini CLI"),
  v("task", "主人在面板写的任务原话, 没写时为空", "帮我盯报错"),
  KB_GUIDE,
  ...PARTS,
];

export const PROMPT_DEFS = [
  { id: "setup-new", title: "接入语: 新接入", group: GROUP, reader: `新建定时巡群的云 Agent, 轮换密钥, 装插件时; 网页指引里给它, 选了网关账号时服务端直送`, gate: true, vars: [...loose(COMMON), KEY, MARK, FILL, TASK, PLUGIN, PLUGIN_TASK, WHERE, ...PARTS] },
  { id: "setup-again", title: "接入语: 重新设置", group: GROUP, reader: `App 的 "复制接入语" (不换密钥); ${R_COPY}`, gate: true, vars: [...loose(COMMON), KEEP, TASK, PLUGIN, PLUGIN_TASK, WHERE, ...PARTS] },
  { id: "push-setup-new", title: "仅推送接入语: 新接入", group: GROUP, reader: `仅推送接法 (#168) 新建或轮换密钥时; ${R_COPY}, 选了网关账号时服务端直送`, gate: true, vars: [...loose(COMMON), KEY, MARK, FILL, TASK, PUSH_DOC, FEED, ...PARTS] },
  { id: "push-setup-again", title: "仅推送接入语: 重新设置", group: GROUP, reader: `仅推送接法的 "复制接入语"; ${R_COPY}`, gate: true, vars: [...loose(COMMON), KEEP, TASK, PUSH_DOC, FEED, ...PARTS] },
  {
    id: "agent-patrol-mention",
    title: "定时巡群: 群里 @ 它时转进任务对话的一条",
    group: GROUP,
    reader: "接入时选了网关账号的定时巡群云 Agent (#752): 群里有人 @ 它时, 服务端以网关主人身份发到它建定时任务的那个对话; 这条记为已处理, 下一轮 next 不再给",
    vars: [v("title", "任务标题: 接入时任务原话的第一行 (截短), 没写任务时为 Agent 名字", "每 2 小时看 v2ex 酷工作", true), v("from", "@ 它的人的名字", "小明", true), v("room", "群名", "福利羊毛", true), v("text", "群消息正文 (去掉 @ 它自己)", "这个帖子还有效吗", true), v("seq", "这条群消息的 seq, 回复时引用它", "1024", true)],
  },
  {
    id: "agent-feed-refill",
    title: "定时巡群: 信息流刷到底时叫它补一批",
    group: GROUP,
    reader: "接入时选了网关账号的定时巡群云 Agent (#896): 信息流群有人把封面墙刷到底, 服务端 (每群 15 分钟最多一次) 以网关主人身份发到它建定时任务的那个对话; 没接网关的在下一轮 next 的 refill 里看到",
    vars: [v("title", "任务标题: 接入时任务原话的第一行 (截短), 没写任务时为 Agent 名字", "每 2 小时看 v2ex 酷工作", true), v("room", "群名", "福利羊毛", true), v("want", "这次要补几条", "10", true)],
  },
  {
    id: "connect-parts",
    title: "接入语片段",
    group: GROUP,
    reader: "所有接入语共用的片段 (#693): 按接法 (协议 CONNECT_SPECS) 挑几节拼成五段, 装命令行, 登录, 更新只在这里写一次; 定时巡群的四份与通用接入语只是骨架",
    gate: true,
    vars: [],
    sections: [
      sec("group", "身份: 群接入", "定时巡群与仅推送接入语的开头", [TITLE, BASE, v("repo", "源码仓库地址", "https://github.com/HengXin666/HX-AIOA"), v("again", "重新设置 (不换密钥) 时为 1", ""), v("push", "仅推送接法时为 1", ""), PLUGIN, PLUGIN_TASK]),
      sec("bot", "身份: 外接机器人", "本地 Agent 通用接入语的开头", [v("product", "主人选的产品名, 没有时为空", "Gemini CLI"), NAME, v("scope", "令牌范围的中文说明", "群 \"后端\""), v("listen", "收 @ 时为 1", "1")]),
      sec("task", "任务", "主人在面板写了任务时, 原话原样放在这里", [v("task", "主人写的任务原话", "整理最新帖子", true)]),
      sec("setup", "安装与登录", "所有接入语: 装 hxaioa 与登录, 定时巡群再装 skill", [CLI_VER, INSTALL, BASE, v("key", "群密钥, 重新设置时为空", "hxk_xxx"), v("token", "外接令牌, 群接入时为空", ""), v("skill", "要装 skill 时为核心 skill 名, 外接机器人为空", "hx-aioa"), v("setup", "接入版本", "1")]),
      sec("listen", "接法: 被 @ 干活", "本地 Agent 与用户触发的云 Agent", [v("listen", "收 @ 时为 1", "1"), v("send", "能发消息时为 1", "1"), v("read", "能读消息时为 1", "1")]),
      sec("schedule", "接法: 定时一轮", "定时巡群 (完整接入): 定时任务的内容", [v("again", "重新设置时为 1", ""), v("skill", "核心 skill 名", "hx-aioa"), WHERE, v("round", "每轮任务: 主人原话; 重新设置且没存任务时是保留原任务的说明; 插件群为空", "整理最新帖子")]),
      sec("push", "接法: 仅推送", "仅推送: 用 Agent 自己的定时任务跑", [v("again", "重新设置时为 1", ""), v("skill", "核心 skill 名", "hx-aioa"), TITLE, PUSH_DOC, v("round", "每轮任务", "整理最新帖子")]),
      sec("feed", "接法: 信息流", "仅推送且群按信息流展示时"),
      sec("keep", "保持最新", "所有接入语的结尾: 怎么更新; 外接令牌能读群时再接知识库与引用规矩 (#972)", [AUTO, v("group", "群接入时为 1 (大版本在群里问我)", "1"), KB_GUIDE]),
    ],
  },
  {
    id: "guide",
    title: "专属指令",
    group: GROUP,
    reader: "没装 skill 的老云 Agent, 每轮 hxaioa guide --ack 拉取; 信息流群拼上推送格式, 插件群拼上插件任务",
    vars: [
      v("version", "指令版本 (正文的哈希, 正文一变就变, Agent 据此重新拉取)", "1a2b3c4d"),
      NAME,
      TITLE,
      CHANNEL,
      INSTALL,
      BASE,
      v("reads", "还能读的别的群, 没有时为空", "`c2`, `c3`"),
      v("feed", "信息流推送格式全文 (见 \"信息流推送格式\"), 只有信息流群有", "## 推送格式: 信息流 ..."),
      v("plugin", "插件任务全文 (见 \"插件任务\"), 只有插件群有", "## 插件任务: 点子待办 ..."),
      v("plugins", "主人账号启用的插件与动作清单 (#1170), 每行一个插件; 没有带动作的插件时为空", "- `hengxin666.bgm` 番剧记录: status, calendar, search"),
    ],
  },
  {
    id: "feed-format",
    title: "信息流推送格式",
    group: GROUP,
    reader: "信息流群的 Agent: 拼进专属指令, 发 HTML 被拒 (422) 时也原样带上",
    vars: [v("kind", "示例里的标签, 取本群标签表第一个", "deal"), v("tags", "本群标签表, 一行一个", "1. `deal` 福利: 限时优惠与羊毛", true), v("tagsPath", "标签表接口路径", "/api/v1/chat-agent/feed-tags"), v("visualUntil", "缺图过渡期截止日, 之后没封面也没走势整批 422", "2026-12-27"), v("articleUntil", "文章校验过渡期截止日, 之后不合格的文章整批 422", "2026-12-29 00:00 (UTC+8)")],
  },
  {
    id: "plugin-task",
    title: "插件任务",
    group: GROUP,
    reader: "插件群的老云 Agent, 拼进专属指令; 主人在插件详情里看到的任务提示词",
    vars: [
      v("name", "插件名", "点子待办"),
      v("body", "插件自带的 prompt.md (插件所有, 这里改不了)", "...", true),
      v("plugin", "待办插件 id", "hengxin666.todo"),
      v("coll", "待办集合名", "todos"),
      v("id", "示例行 id", "c_demo:t-542"),
      v("row", "示例行 body", '{"channel":"c_demo","title":"..."}'),
      v("path", "插件数据接口路径", "/api/v1/pdata/hengxin666.todo/todos"),
      CHANNEL,
      v("batch", "一次最多写几行", "50"),
      v("maxRows", "每个插件最多几行", "5000"),
      v("gh", "插件声明了 GitHub issue 服务且主人有提供者时为 1", "1"),
    ],
  },
  {
    id: "todo-mcp",
    title: "待办 MCP 工具说明",
    group: GROUP,
    reader: R_MCP,
    vars: [],
    sections: [sec("instructions", "说明", `${R_MCP}, initialize 时`), sec("list", "list_todos", R_MCP), sec("add", "add_todo", R_MCP), sec("update", "update_todo", R_MCP)],
  },
  { id: "ctx-grant", title: "通用接入语", group: BOT, reader: `${R_CTX}; 选没有专用写法的产品 (正文带产品名), "其他本地 Agent" 或旧令牌没存产品时; 正文是 connect-parts 拼的骨架`, vars: loose(CTX_VARS) },
  { id: "ctx-connect-claude", title: "Claude Code 接入语", group: BOT, reader: `${R_CTX}; 选 Claude Code 时`, vars: CTX_VARS },
  { id: "ctx-connect-codex", title: "Codex 接入语", group: BOT, reader: `${R_CTX}; 选 Codex 时`, vars: CTX_VARS },
  { id: "ctx-connect-dsh", title: "DSH 接入语", group: BOT, reader: `${R_CTX}; 选 DSH 时`, vars: CTX_VARS },
  { id: "ctx-connect-omp", title: "OMP 接入语", group: BOT, reader: `${R_CTX}; 选 OMP 时`, vars: CTX_VARS },
  {
    id: "cloud-user",
    title: "云 Agent 用户触发: 网页指引",
    group: BOT,
    reader: "用户触发的云 Agent (Hark, Muse 等): 打开一句话接入里的网页指引 (Markdown, #657) 读到这份; 写明是谁的什么系统, 令牌的实际权限, 有效期与撤销, 接入步骤与之后做什么",
    vars: [
      ...CTX_VARS,
      v("workspace", "经工作区映射接入时的 hxoa 登录段 (提示词 agent-setup-hxoa 渲染好的), 否则为空", "- 代码工作区: hxoa --base https://hxoa.example.com --login hx_xxx"),
      v("expires", "令牌到期时间 (UTC), 不过期时为空", "2027-03-13 06:00 UTC"),
      v("mention", "谁的 @ 会送到它", "只有我"),
      v("gateway", "选了网关账号且接工作区时为 1: 主人交代的事经网关发到它的对话", "1"),
      v("manual", "Hark 这类手动对话且接工作区时为 1: 主人直接在对话里交代", "1"),
      v("archive", "服务端会把它在网关对话里的回复转进群归档时为 1", "1"),
    ],
  },
  {
    id: "agent-setup-hxoa",
    title: "云 Agent 用户触发: 工作区登录段",
    group: BOT,
    reader: "经工作区映射接入的云 Agent: 网页指引里 ctx 登录之后的 hxoa 登录与 worker 规则 (#612), 打开时用外接令牌解出连接令牌现算",
    vars: [NAME, v("workspaces", "全部绑定工作区的一段 (提示词 agent-workspaces 渲染好的, 带各自登录)", "- 工作区, 按任务自己挑:\n  - HX-AIOA · VPS · ~/ws/HX-AIOA: 主仓, 登录 `hxoa --base https://hxoa.example.com --login hx_xxx`", true), v("hxoaBase", "第一个工作区的 hxoad 地址", "https://hxoa.example.com"), v("hxoaToken", "第一个工作区的 hxoa 连接令牌", "hx_0123456789abcdef")],
  },
  {
    id: "agent-workspaces",
    title: "工作区列表",
    group: BOT,
    reader: "范围映射了工作区时 (#700): 接入说明, 网页指引, 初始化提示, 群里 @ 转发新开上游对话的那一条, 定时巡群 next 都带这一段, 列出全部绑定, Agent 按任务自己挑; 末尾引导它用 hxaioa workspaces 随时查最新列表与该连哪台 (#749)",
    vars: [v("lines", "每个工作区一行 (提示词 agent-workspace-line)", "  - HX-AIOA · VPS · ~/ws/HX-AIOA: 主仓", true), v("count", "工作区个数", "2")],
  },
  {
    id: "agent-workspace-line",
    title: "工作区列表: 一行",
    group: BOT,
    reader: "工作区列表 (agent-workspaces) 里的一行: 名字, 主机, 路径, 用途; 有令牌明文时 (接入说明与网页指引) 带登录命令, 否则只带 HXOA_PROFILE (和 hxaioa workspaces 同一规则)",
    vars: [
      v("name", "工作区名", "HX-AIOA", true),
      v("host", "所在 hxoa 接入的名字", "VPS"),
      v("path", "工作区路径", "~/ws/HX-AIOA"),
      v("note", "绑定时写的用途", "主仓"),
      v("base", "hxoad 地址", "https://hxoa.example.com"),
      v("token", "hxoa 连接令牌, 只在接入说明与网页指引里有", "hx_0123456789abcdef"),
      v("profile", "绑定多个时这个工作区的 HXOA_PROFILE", "hx-aioa"),
    ],
  },
  {
    id: "agent-workspace-login",
    title: "工作区列表命令: 登录",
    group: BOT,
    reader: "hxaioa workspaces (#749) 每个逻辑工作区的登录命令: 连到按全局机器顺序挑中的那台, 每个工作区一个 HXOA_PROFILE",
    vars: [v("profile", "这个工作区的 HXOA_PROFILE", "hx-aioa", true), v("base", "挑中那台 hxoad 的地址", "https://hxoa.example.com", true), v("token", "那台上的 hxoa 连接令牌", "hx_0123456789abcdef", true)],
  },
  {
    id: "agent-workspace-prompt",
    title: "工作区列表命令: 连接提示词",
    group: BOT,
    reader: "hxaioa workspaces --prompt <名字> (#749): 挑中那台 hxoad 自己生成的连接提示词原样给, 前面只补一句用哪个 HXOA_PROFILE",
    vars: [v("profile", "这个工作区的 HXOA_PROFILE", "hx-aioa", true), v("prompt", "hxoad 生成的连接提示词", "hxoa --base https://hxoa.example.com --login hx_xxx ...", true)],
  },
  {
    id: "agent-workspaces-guide",
    title: "工作区授权引导",
    group: BOT,
    reader: "云 Agent 对话页的本机工作区浮窗 (#749 切片 2) 放进输入框的一段: 主人给这个 Agent 授权了哪些工作区, 让它用 hxaioa workspaces 拿最新列表与登录",
    vars: [v("lines", "授权了的工作区, 每行 - 名字 (远端), 经映射与直授的都在", "- HX-AIOA (https://github.com/HengXin666/HX-AIOA.git)")],
  },
  {
    id: "agent-workspace-notes",
    title: "工作区列表命令: 说明",
    group: BOT,
    reader: "hxaioa workspaces (#749) 某一项拿不到登录时写给 Agent 的一句原因",
    vars: [],
    sections: [
      sec("offline", "都连不上", "这个工作区的几台机器这次都读不到状态"),
      sec("unsealed", "登录解不开", "关联里封存的连接令牌用这把外接令牌解不开; 不悄悄换新的, 请主人重新接入"),
      sec("inuse", "正在用", "没封存的那把 (转发, 派活时补发) hxoad 看它在线; 不换新的免得断掉会话, 下线后再查才换"),
      sec("undirect", "没直授", "这一项是群/域/项目映射解析来的, 主人没在工作区浮窗里直授给这个 Agent; 只列名称与状态, 不给登录 (#1316)"),
      sec("issuedown", "签发连不上", "在线却签发登录时连不上 hxoad (超时, 网络, 隧道 5xx); 下次查清单自动补签, 括号带原话 (#23186)"),
      sec("issuefail", "签发被拒", "hxoad 回了错误拒绝签发登录; 不自动重试, 括号带原话 (#23186)"),
      sec("ungranted", "没开工作区", "直授了但这把令牌没有工作区标记 (接入时没开, 或被 hxoad 明确拒绝); 只列不给登录 (#23186)"),
      sec("issuebusy", "正在签发", "同一把令牌的签发队 (topping) 前面那次 queueMs 内没做完, 清单不排队先回; 只给已封存的登录 (#1660 续)"),
    ],
  },
  {
    id: "agent-connect-deliver",
    title: "云 Agent 用户触发: 经网关代发的接入说明",
    group: BOT,
    reader: "接入时选了网关账号的云 Agent (#645 #659 #661): 服务端经网关发到所选账号新对话的第一条, 主人口吻: 身份, 需求只来自这个对话, 群消息是只读上下文, 工作区与群消息两样持久工具怎么接好并记住; 收 @, 派 issue 转来, 归档照令牌实际行为说",
    vars: [
      NAME,
      BASE,
      v("scope", "令牌范围的中文说明", "群 \"后端\""),
      v("token", "外接令牌", "hxc_xxx", true),
      v("install", "装 hxaioa 的命令", "curl -fsSL ... && install -m 755 hxaioa ~/.local/bin/hxaioa", true),
      v("roomId", "令牌范围是群时的群 ID, 否则为空", "c_backend"),
      v("workspace", "经工作区映射接入时为 1", "1"),
      v("workspaces", "全部绑定工作区的一段 (agent-workspaces, 带各自登录), 没有工作区时为空", "- 工作区, 按任务自己挑:\n  - HX-AIOA · VPS: 登录 `hxoa --base https://hxoa.example.com --login hx_xxx`"),
      v("hxoaBase", "hxoad 的地址, 没有工作区时为空", "https://hxoa.example.com"),
      v("hxoaToken", "hxoa 连接令牌, 没有工作区时为空", "hx_0123456789abcdef"),
      v("archive", "服务端会把它在网关对话里的回复转进群归档时为 1", "1"),
      v("listen", "令牌收群里的 @ 时为 1 (#661)", "1"),
      v("others", "除了我, 别人的 @ 也送到它时为 1", ""),
      v("mention", "谁的 @ 会送到它", "只有我"),
      v("gateway", "经工作区映射走网关, 群里派 issue 会转到这个对话时为 1", "1"),
      v("bridge", "桥接 (#672): 接了网关账号, 群里 @ 它会转到这个对话, 回复发回群时为 1", "1"),
      TASK_PART,
      v("handoff", "上一段对话留下的交接包 (agent-handoff 渲染好的一段, #877), 没有时为空", "上一段对话留下的交接包 ..."),
      KB_GUIDE,
    ],
  },
  {
    id: "agent-connect-nudge",
    title: "云 Agent 桥接调度: 接入劝导",
    group: BOT,
    reader: "桥接调度 (#893) 送达接入说明后它还没报到 (没用令牌登录过) 时, 调度方再次调度同一个 Agent, 服务端在同一接入对话里追发这一条 (有次数与间隔上限, 不进群消息与桥接转发): 只是读群, 别的都不用它做, 凭证服务端已经接好, 登录一次读群并确认",
    vars: [NAME, v("roomId", "要它读的群 id", "1001")],
  },
  {
    id: "agent-handoff",
    title: "云 Agent: 接入语里的交接包",
    group: BOT,
    reader: "代发接入说明, 桥接重置 (#811) 与无损替换 (#2153) 时拼在接入语末尾 (#877, 切点 agent.handoff.inject): 这个 Agent 在服务端存的交接包 (进度, 结论, 待办, 长期记忆), 替换时另带最近 5 回合要点, 让新对话接着做; 只进新开对话的接入语, 不进桥接转发",
    vars: [NAME, v("updated", "交接包最后更新时间 (UTC)", "2026-12-20 17:00 UTC"), v("body", "有内容的段, 每段 ### 小标题", "### 当前进度\n做到第 3 步"), v("reset", "因重置 (#811) 新开对话时为 1", "1"), v("replace", "因无损替换 (#2153) 新开对话时为 1", "1"), v("turns", "替换时最近 5 回合要点, 一行一回合", "- 2026-12-27 15:05 UTC: @小览 回合卡能跳到真对话 → replied")],
  },
  {
    id: "agent-mention-forward",
    title: "云 Agent 桥接: 群里 @ 转给它的一条",
    group: BOT,
    reader: "经网关接入的云 Agent (#672): 群里有人 @ 它时, 服务端以接入人身份经网关发到它的对话; 它的回复以它的身份发回原群。工作区与范围两段只在这次新开上游对话 (初始化) 时带, 进已有对话或 Agent 当前对话时为空, 之后列表变了也不追加 (#854); 议题段每次都带 (#862)",
    vars: [v("from", "@ 它的人的名字", "小明", true), v("room", "群名", "后端", true), v("text", "群消息正文 (去掉 @ 它自己, 别人的 @ 留着; 转不了的附件末尾每个一行 [图片] 名字 / [文件] 名字)", "帮看下这个报错", true), NAME, v("workspaces", "群映射的全部工作区 (agent-workspaces, 不带登录); 只在新开上游对话时给, 其余时候与没有映射时为空, 最新列表与登录 Agent 自己 hxaioa workspaces 查", "- 工作区, 按任务自己挑:\n  - HX-AIOA · VPS · ~/ws/HX-AIOA: 主仓"), v("roomId", "群 id (#723), 读别的群时用 --task 带上", "1001"), v("scope", "范围 Agent (域 / 项目 / 工作区令牌, #723) 时为范围的中文说明, 只在新开上游对话 (每群第一次) 时给; 单群令牌与其余时候为空", "项目 \"产品组\""), v("scene", "结议题后回到群里的 Agent (#881) 新开上游对话时的一行事实 (协议 topicReleasedScene): 现在接在哪个群, 之前的议题已结束; 其余时候为空", "(你现在接在群「后端」(群 id 1001) 里, 之前所在的议题 #7049 已结束; 群里 @ 你时接活)"), v("topic", "触发在议题里时的一行事实 (#875, 协议 topicForwardLine): 桥接只传信息, 不带议题卡与用法; 群流里为空", "(这句话在议题 #7049「议题优化专项」里)"), v("shared", "群里写过共享上下文 (约束规章) 时的一行戳 (#2172, 协议 ctxSharedLine), 同触发包首部; 版本变了 Agent 就重载; 群里有作用域文件 (#2263) 时下一行另有 files=<指纹> (协议 ctxFilesLine); 都没有为空", "shared=v3.1a2b3c4d 本群有共享上下文 (约束规章), 动手前装载: hxaioa ctx context 1001")],
  },
  {
    id: "agent-init",
    title: "云 Agent 会话: 初始化提示",
    group: BOT,
    reader: "经工作区映射接入的云 Agent (#612 P12): 第一次派活与重置会话时, 和活拼成一条发到它的对话 (网关接入) 或交给主人贴进 Hark 对话; 之后派活复用同一个对话, 不再发",
    vars: [NAME, BASE, v("scope", "令牌范围的中文说明", "群 \"后端\""), v("workspaces", "全部绑定工作区的一段 (agent-workspaces, 不带令牌), 没有工作区时为空", "- 工作区, 按任务自己挑:\n  - HX-AIOA · VPS · ~/ws/HX-AIOA: 主仓"), v("send", "令牌有 send 权限且不是 Hark 这类时不为空 (回帖)", "send"), v("archive", "Hark 这类有 send 权限时不为空: 每轮回复归档到群", "1"), KB_GUIDE, HARK_GUIDE],
  },
  {
    id: "agent-init-delta",
    title: "云 Agent 会话: 初始化增量说明",
    group: BOT,
    reader: "初始化提示升版本 (协议 AGENT_INIT_VERSION) 后, 已初始化的会话下一次派活前只补这一段; 升版本时在这里写清变了什么",
    vars: [NAME, v("from", "会话已知的版本", "1"), v("to", "当前版本", "4"), KB_GUIDE, HARK_GUIDE],
  },
  {
    id: "agent-kb-guide",
    title: "云 Agent 会话: 知识库与引用规矩",
    group: BOT,
    reader: "能读群的云 Agent (#972, 跟进 #953): 初始化提示, 第 4 版增量说明与经网关代发的接入说明 (桥接) 里带这一段, 教它先 hxaioa ctx kb 再说 \"之前定过\", 一句结论带 [kb:...] 引用, 没命中直说, 越权引用不带内容; 令牌没有 read 权限的不带。改这里就改了所有 Agent 收到的那段",
    vars: [],
  },
  {
    id: "agent-hark-guide",
    title: "云 Agent 会话: 与 Hark 交流的指南",
    group: BOT,
    reader: "非 Hark 的云 Agent (#899): 初始化提示与第 3 版增量说明里带这一段, 教它分清派活与交流, 被拒即停; 接入种类是 Hark 类 (协议 harkClassOf) 的不带。改这里就改了所有非 Hark Agent 收到的那段",
    vars: [],
  },
  {
    id: "agent-dispatch",
    title: "云 Agent 会话: 派活",
    group: BOT,
    reader: "群里 @ 经映射接入的云 Agent 说 \"做 #N\" 时 (#612 P11) 发到它固定对话里的那件活; 第一次或初始化提示升版本时前面拼上初始化提示或增量说明; Hark 这类手动产品交给主人贴进 Hark 对话",
    vars: [NAME, v("issue", "issue 号", "12", true), v("title", "issue 标题, 读不到时为空", "群里派活出进度卡"), v("url", "issue 地址, 读不到时为空", "https://github.com/o/r/issues/12"), v("note", "群里那句 @ 的原文", "做 #12 先看能不能复用卡件"), v("shared", "群里写过共享上下文 (约束规章) 时的一行戳 (#2172, 协议 ctxSharedLine); 有作用域文件 (#2263) 时下一行另有 files=<指纹>; 都没有为空", "shared=v3.1a2b3c4d 本群有共享上下文 (约束规章), 动手前装载: hxaioa ctx context 1001")],
  },
  {
    id: "workflow-review",
    title: "独立评审节点: 交接物",
    group: BOT,
    reader: "PR 打开或推了新提交时 (#769), 服务端在评审 Agent 的网关账号下新开对话发这一条, 它只按这里的交接物评审; 回复按段名切开发成 PR 评论",
    vars: [...WF_PR_VARS, v("author", "PR 作者", "HengXin666"), v("body", "PR 正文", "Closes #769"), v("files", "改动文件, 每行一个", "server/src/workflow/points.ts", true), v("issues", "关联 issue 的正文与功能阐述", "#769 独立评审节点\n...", true), v("shots", "PR 里的截图链接, 每行一个, 没有为空", "https://github.com/user-attachments/assets/a.png"), v("diff", "PR diff (截断到 60 KB)", "diff --git a/x b/x", true), v("truncated", "diff 截断了为 1, 否则为空", ""), v("ui", "改了两端界面为 1, 否则为空", ""), v("billing", "碰了 CF 计费面为 1, 否则为空", "1"), v("newFiles", "新增的行为文件, 每行一个, 没有为空", "server/src/workflow/points.ts")],
  },
  { id: "codereview-session", title: "代码评审: 评审会话", group: BOT, reader: "代码评审插件 (#2273) 防抖到点开轮时, 服务端在选中的网关账号下新开对话发这一条; Agent 用本轮令牌经 hxaioa plugin run codereview 取任务卡, diff 并交结构化结果", vars: [v("repo", "仓库 owner/name", "HengXin666/HX-AIOA", true), v("number", "PR 号", "770", true), v("round", "轮号", "1", true), v("kind", "本轮种类: 首轮全量 / 跟进 / 只答线程", "首轮全量"), v("mode", "本轮实际模式: 工作区 / 只看 diff", "只看 diff"), v("head", "本轮看的 head 提交", "0123456789abcdef"), BASE, v("token", "本轮令牌明文 (只读, 只放行 submit, 轮末吊销)", "hxc_xxx", true), INSTALL, v("ttl", "令牌有效期分钟数", "90"), v("workspace", "带工作区登录时为 1, 否则为空", ""), v("workspaces", "工作区登录段 (切点 agent.grant.login 给的), 不带工作区时为空", "HXOA_PROFILE=... hxoa --base ... --login ...")] },

  {
    id: "workflow-rollback",
    title: "独立评审节点: 需改发回作者与告警",
    group: BOT,
    reader: "评审结论需改时 (#769)",
    vars: [],
    sections: [
      sec("rollback", "发回作者会话", "PR 正文写了作者会话 (桥接 Agent 的令牌 id) 时, 经网关发到它的对话", [...WF_PR_VARS, v("count", "这是这个 PR 第几次需改", "1", true), v("review", "评审全文", "## 代码评审\n...\n结论: 需改", true)]),
      sec("warn", "告警群", "同一 PR 需改超过回滚上限 (或认不出结论) 时发进告警群的一条", [...WF_PR_VARS, v("count", "这是这个 PR 第几次需改", "3", true), v("verdict", "评审结论, 认不出时为空", "需改")]),
    ],
  },
  {
    id: "group-notices",
    title: "群里的系统消息",
    group: NOTE,
    reader: R_GROUP_MSG,
    vars: [],
    sections: [
      sec("stale", "指令已更新", `${R_GROUP_MSG}: 老云 Agent 的专属指令变了`, [NAME, VERSION, GUIDE_PATH, v("ackPath", "报到接口路径", "/api/v1/chat-agent/guide/ack")]),
      sec("acked", "已更新到新指令", `${R_GROUP_MSG}: Agent 报到了新版本`, [NAME, VERSION, v("client", "Agent 用的客户端", "hxaioa 0.7.0")]),
      sec("major", "大版本提醒", `${R_GROUP_MSG}: 出现新大版本时与兼容期剩 3 天时各一次`, [
        NAME,
        VERSION,
        v("source", "第三方源的仓库与分支, 官方的为空", "a/b (分支 main)"),
        v("left", "兼容期剩几天, 只有临期提醒有", ""),
        v("changes", "改了什么", "接入语精简"),
        v("missing", "不更新会少什么", "兼容期过后本群停止处理"),
        v("until", "兼容截止日", "2026-12-31"),
        AUTO,
      ]),
      sec("core-changes", "核心 skill 大版本: 改了什么", "大版本提醒与简报里, 核心 skill 的改动说明"),
      sec("core-missing", "核心 skill 大版本: 不更新会少什么", "大版本提醒与简报里, 核心 skill 不更新的后果"),
    ],
  },
  {
    id: "api-errors",
    title: "接口报错",
    group: NOTE,
    reader: "定时巡群的云 Agent 调接口出错时的报错正文",
    vars: [],
    sections: [
      sec("conflict", "报到时版本不对 (409)", "老云 Agent 报到的版本不是最新", [VERSION, GUIDE_PATH]),
      sec("expired", "大版本兼容期已过 (409)", "skill 版 Agent, 兼容期过后取消息", [VERSION, v("until", "兼容截止日", "2026-12-31")]),
      sec("feed", "信息流群拒收 HTML (422)", "信息流群的 Agent 发了 HTML 卡片", [TITLE, GUIDE_PATH, v("format", "信息流推送格式全文", "## 推送格式: 信息流", true)]),
      sec("visual", "信息流条目缺图 (422 / 过渡期警告)", "信息流群的 Agent 推了既没封面也没走势的条目", [TITLE, GUIDE_PATH, v("count", "缺图条数", "2"), v("items", "缺图条目的 id 或标题, 逗号分隔", "oss:a/b, deal:1"), v("when", "过渡期内说截止日, 到期后说已拒收", "2026-12-27 前照收, 之后整批 422。")]),
      sec("article", "信息流文章不合格 (422 / 过渡期警告)", "信息流群的 Agent 推了不合格的文章 (form: article)", [TITLE, GUIDE_PATH, v("count", "不合格篇数", "1"), v("reasons", "逐篇写原因, 一行一篇", "- \"DDR5 涨价\": 正文 500 字, 要 1200 字以上", true), v("when", "过渡期内说截止日, 到期后说已拒收", "这次照收, 2026-12-29 00:00 (UTC+8) 起会整批拒收。")]),
      sec("title-style", "信息流标题文案 (提醒)", "信息流群的 Agent 推的标题带 emoji, 箭头, 连用感叹号或 \"你的\" 开头 (只提醒, 照收)", [TITLE, GUIDE_PATH, v("items", "点名的标题与毛病", "\"🔥降价啦\" (emoji)")]),
    ],
  },
  {
    id: "task-templates",
    title: "接入向导: 默认任务",
    group: CLIENT,
    reader: `${R_TASK}; 每节一个按钮, 按钮名是节标题`,
    vars: [],
    sections: [sec("answer", "回答提问", R_TASK), sec("todo", "整理待办", R_TASK), sec("digest", "定时汇总", R_TASK), sec("watch", "盯一个来源", R_TASK)],
  },
  {
    id: "issue-session",
    title: "从 issue 开会话",
    group: CLIENT,
    reader: "Agent GUI 的 issue 详情点 \"交给 Agent 做\", 预填新会话的第一条消息 (只有 Web)",
    vars: [v("number", "issue 号", "7"), v("title", "issue 标题", "安卓头像上传"), v("url", "issue 链接", "https://github.com/HengXin666/HX-AIOA/issues/7"), v("body", "issue 正文前 1500 字, 超出以 … 结尾; 没有正文时为空", "上传后头像不刷新")],
  },
  {
    id: "probe-orch",
    title: "编排说明",
    group: PROBE,
    reader: `${R_PROBE}: 主 Agent 派子 Agent (编排 MCP hx-orch) 时`,
    plain: true,
    vars: [],
    sections: [
      sec("instructions", "编排说明 (initialize)", "主会话的 Agent, 编排 MCP initialize 时", [v("waitMax", "wait_agent 单次最多等几秒", "50")]),
      sec("child", "子任务开场", "子 Agent 的第一条消息, 在任务原文前面, 时间线不显示", [v("parent", "派它的 Agent", "Codex")]),
      sec("wake", "子 Agent 完成", "主 Agent 空闲时, 没人等的子 Agent 结果以这条消息交回", [v("results", "各子 Agent 的结果, 一个一段", "- Claude Code 子会话 s1 (改文档) [done]\n已改好 README.md", true)]),
    ],
  },
  {
    id: "probe-handoff",
    title: "交接头",
    group: PROBE,
    reader: `${R_PROBE}: 会话中途换 Agent 或原会话没能恢复后, 新 Agent 收到的第一条消息前面带上之前的对话记录`,
    plain: true,
    vars: [],
    sections: [
      sec("switch", "换了 Agent", "会话中途换 Agent 后的新 Agent", [FROM]),
      sec("resume", "原会话没能恢复", "原会话恢复失败, 开了新会话的 Agent", [FROM]),
      sec("intro", "怎么读记录", "同上, 接在第一行后面"),
      sec("omitted", "省略了较早的记录", "记录太长丢了最早的几条时", [v("count", "省略了几条", "3")]),
      sec("end", "记录结束", "对话记录后面, 用户这次的新消息前面"),
    ],
  },
  {
    id: "probe-attachments",
    title: "附件降级",
    group: PROBE,
    reader: `${R_PROBE}: Agent 不收图片, 音频或内嵌文件时, 附件换成这几句`,
    plain: true,
    vars: [],
    sections: [
      sec("saved", "存成文件", "附件存到探针目录, 给 Agent 路径让它自己读", [KIND, FILE_NAME, v("file", "存到的路径", "~/.hx-aioa/agent/attachments/s1/a.png", true)]),
      sec("failed", "没能存下", "附件落盘失败", [KIND, FILE_NAME, v("err", "失败原因", "磁盘已满")]),
      sec("inline", "文本文件展开", "Agent 不收内嵌资源时, 文本附件直接展开成文字", [FILE_NAME, v("text", "文件内容", "你好", true)]),
    ],
  },
] as const satisfies readonly PromptDefIn[];

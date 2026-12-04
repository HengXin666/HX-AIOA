import type { PromptDefIn, PromptVar } from "./prompts";

// 提示词注册表的条目: 变量只认 {{变量}}, sample 是页面预览用的示例值
const GUIDE = "指令";
const SETUP = "接入语";
const PLUGIN = "插件";
const NOTE = "提示与报错";
const R_GUIDE = "没装 skill 的老群 Agent, 拉专属指令 (hxaioa guide --ack) 时";
const R_SETUP = "外接 Agent, 主人在 App 里复制接入语发给它时";
const R_PUSH = "仅推送接法的外接 Agent, 主人复制接入语发给它时";
const R_PART = "接入语的一段, 拼进完整接入语";
const R_GROUP = "群里的 Agent 与主人, 服务端以系统消息发到群里";
const R_MAJOR = "大版本提醒的一段, 拼进群提醒";
const R_MCP = "用扩展密钥连待办 MCP 的客户端";

const v = (name: string, desc: string, sample: string, required?: boolean): PromptVar => ({ name, desc, sample, ...(required ? { required } : {}) });
const TITLE = v("title", "群名", "福利羊毛");
const CHANNEL = v("channel", "群 id", "c_demo");
const BASE = v("base", "服务地址", "https://aioa.example.com");
const NAME = v("name", "Agent 名字", "羊毛助手");
const SKILL = v("skill", "核心 skill 名", "hx-aioa");
const INSTALL = v("install", "装命令行的整行命令 (钉死版本, 校验 sha256)", "d=$(mktemp -d) && cd \"$d\" && curl -fsSL -O ... && install -m 755 hxaioa.mjs ~/.local/bin/hxaioa", true);
const VERSION = v("version", "版本号", "9.0");
const GUIDE_PATH = v("guidePath", "拉专属指令的接口路径", "/api/v1/chat-agent/guide");
const MARK = v("mark", "任务段的标题, 各端按它找到任务段", "要你做的事", true);
const JOB = v("job", "最后一步: 建定时或替换定时内容 (按接法与新旧选一条)", "建一个定时任务, 内容照抄下面这段:", true);
const TRIGGER_JOB = v("job", "\"每轮任务: ...\" 一段, 没有任务时为空", "每轮任务: 整理最新帖子");
const PARTS = [
  v("intro", "开头: 谁的服务, 要做什么, 密钥能干什么", "帮我接入 HX-AIOA 群 \"福利羊毛\"。", true),
  v("taskBlock", "主人填任务的一段, 只有新接入且不是插件群时有 (自带前面的空行)", "\n\n\n========== 要你做的事 (发出前看一眼) =========="),
  v("steps", "装命令行, 登录, 装 skill, 建定时的编号步骤", "1. 装命令行 ...", true),
  v("trigger", "定时任务的内容", "用 hx-aioa skill 处理群 \"福利羊毛\" 一轮。", true),
  v("update", "更新授权一句", "更新: hxaioa 和 skill 不会自己更新 ..."),
];
const ROLE = v("role", "这个 Agent 的角色一句 (普通群或插件群)", "你按定时做下面的任务, 结果发到这个群。");
const REPO = v("repo", "源码仓库地址", "https://github.com/HengXin666/HX-AIOA");
const STEP_VARS = [v("cliVersion", "钉死的命令行版本", "0.7.0"), INSTALL, SKILL, v("setup", "接入版本", "1", true), JOB];
const UPDATE = (title: string): Omit<PromptDefIn, "id"> => ({ title, group: SETUP, reader: R_PART, vars: [] as PromptVar[] });
const MAJOR_HEAD = [NAME, VERSION];
const PLAIN = <I extends string>(id: I, title: string, group: PromptDefIn["group"], reader: string): Omit<PromptDefIn, "id"> & { id: I } => ({ id, title, group, reader, vars: [] as PromptVar[] });

export const PROMPT_DEFS = [
  {
    id: "chat-agent-guide",
    title: "专属指令",
    group: GUIDE,
    reader: R_GUIDE,
    vars: [
      v("version", "指令版本 (正文的哈希, 正文一变就变, Agent 据此重新拉取)", "1a2b3c4d"),
      NAME,
      TITLE,
      CHANNEL,
      INSTALL,
      BASE,
      v("reads", "还能读的群一行, 没有时为空 (自带前面的换行)", "\n- 还能读: `c2`, 用 `-c <群>`"),
      v("feed", "信息流推送格式一节, 只有信息流群有 (自带前面的空行)", "\n\n## 推送格式: 信息流"),
      v("plugin", "插件任务一节, 只有插件群有 (自带前面的空行)", "\n\n## 插件任务: 点子待办"),
    ],
  },
  { id: "chat-agent-guide-reads", title: "专属指令: 还能读的群", group: GUIDE, reader: "专属指令里的一行, Agent 能读别的群时", vars: [v("reads", "能读的群 id 列表", "`c2`, `c3`", true)] },
  {
    id: "feed-format",
    title: "信息流推送格式",
    group: GUIDE,
    reader: "信息流群的 Agent: 专属指令里的一节, 发 HTML 被拒 (422) 时也原样带上",
    vars: [v("kind", "示例里的标签, 取本群标签表第一个", "deal"), v("tags", "本群标签表, 一行一个", "1. `deal` 福利: 限时优惠与羊毛", true), v("tagsPath", "标签表接口路径", "/api/v1/chat-agent/feed-tags")],
  },
  { id: "chat-agent-setup", title: "接入语", group: SETUP, reader: R_SETUP, vars: PARTS },
  { id: "chat-agent-push-setup", title: "仅推送接入语", group: SETUP, reader: R_PUSH, vars: [...PARTS, v("pushDoc", "仅推送接法的说明文档地址", "https://github.com/HengXin666/HX-AIOA/blob/main/docs/agent-push.md"), v("feed", "信息流群的推送格式一句, 其它群为空 (自带后面的换行)", "本群按信息流展示: ...\n")] },
  { id: "setup-intro-new", title: "接入语开头: 新接入", group: SETUP, reader: R_PART, vars: [TITLE, BASE, REPO, ROLE] },
  { id: "setup-intro-again", title: "接入语开头: 重新设置", group: SETUP, reader: R_PART, vars: [TITLE, v("how", "接法名, 仅推送时为 \"仅推送\", 否则为空", "仅推送"), BASE, REPO, ROLE] },
  PLAIN("setup-role-task", "角色: 普通群", SETUP, R_PART),
  { id: "setup-role-plugin", title: "角色: 插件群 (清单写了任务)", group: SETUP, reader: R_PART, vars: [v("name", "插件名", "点子待办"), v("task", "插件清单里的一句话任务 (去掉句末句号)", "把新想法整理成待办")] },
  { id: "setup-role-plugin-bare", title: "角色: 插件群 (清单没写任务)", group: SETUP, reader: R_PART, vars: [v("name", "插件名", "点子待办")] },
  { id: "setup-task-block", title: "任务段", group: SETUP, reader: "接入语里主人填任务的一段 (新接入的普通群)", vars: [MARK, v("task", "主人在接入向导写的任务, 没写时是占位", "整理最新帖子", true)] },
  { id: "setup-task-fill", title: "任务占位", group: SETUP, reader: "任务段里, 主人没写任务时", vars: [v("fill", "占位开头, 各端按它提示主人换成任务", "发出前把这一行换成你的任务", true)] },
  { id: "setup-task-from-above", title: "定时内容: 指回任务段", group: SETUP, reader: "新接入的定时内容里, 主人没写任务时", vars: [MARK] },
  { id: "setup-steps-new", title: "步骤: 新接入", group: SETUP, reader: R_PART, vars: [...STEP_VARS, BASE, v("key", "刚生成的密钥", "hxk_xxx", true)] },
  { id: "setup-steps-again", title: "步骤: 重新设置", group: SETUP, reader: R_PART, vars: STEP_VARS },
  PLAIN("setup-job-new", "最后一步: 新建定时", SETUP, R_PART),
  PLAIN("push-job-new", "最后一步: 新建定时 (仅推送)", SETUP, R_PART),
  PLAIN("setup-job-replace", "最后一步: 替换定时内容", SETUP, R_PART),
  PLAIN("setup-job-replace-plugin", "最后一步: 替换定时内容 (插件群)", SETUP, R_PART),
  { id: "setup-update-ask", ...UPDATE("更新授权: 大版本先问") },
  { id: "setup-update-auto", ...UPDATE("更新授权: 大版本自动") },
  { id: "chat-agent-trigger", title: "定时内容", group: SETUP, reader: "外接 Agent 的定时任务, 每轮都读", vars: [SKILL, v("where", "群: 带引号的群名, 与 id 不同时后面括号写 id", "\"福利羊毛\""), TRIGGER_JOB] },
  { id: "chat-agent-push-trigger", title: "定时内容 (仅推送)", group: SETUP, reader: "仅推送 Agent 的定时任务, 每轮都读", vars: [SKILL, TITLE, TRIGGER_JOB] },
  { id: "trigger-task", title: "定时内容: 每轮任务", group: SETUP, reader: "定时内容的后半句, 有任务时", vars: [v("task", "每轮任务", "整理最新帖子", true)] },
  PLAIN("push-feed-line", "仅推送: 信息流一句", SETUP, R_PART),
  { id: "ctx-grant-prompt", title: "外接机器人", group: SETUP, reader: "外接 @ 机器人, 主人发令牌后复制给它一次", vars: [v("name", "机器人名字", "小助手"), BASE, v("token", "外接令牌", "hxc_xxx", true)] },
  { id: "plugin-task", title: "插件任务一节", group: PLUGIN, reader: "插件群的 Agent, 专属指令里; 主人在插件详情里看到的任务提示词", vars: [v("name", "插件名", "点子待办"), v("body", "插件自带的提示词 (插件所有, 这里改不了)", "...", true), v("todo", "待办接口说明", "### 待办")] },
  {
    id: "todo-guide",
    title: "待办接口说明",
    group: PLUGIN,
    reader: "插件群的 Agent, 插件任务一节末尾",
    vars: [
      v("plugin", "待办插件 id", "hengxin666.todo"),
      v("coll", "待办集合名", "todos"),
      v("id", "示例行 id", "c_demo:t-542"),
      v("row", "示例行 body", "{\"channel\":\"c_demo\",\"title\":\"...\"}"),
      v("path", "插件数据接口路径", "/api/v1/pdata/hengxin666.todo/todos"),
      CHANNEL,
      v("batch", "一次最多写几行", "50"),
      v("maxRows", "每个插件最多几行", "5000"),
    ],
  },
  { id: "todo-guide-gh", title: "待办接口说明: GitHub issue", group: PLUGIN, reader: "插件声明了 GitHub issue 服务且主人有提供者时, 接在待办接口说明后", vars: [CHANNEL] },
  PLAIN("todo-mcp-instructions", "待办 MCP: 说明", PLUGIN, R_MCP),
  PLAIN("todo-mcp-list", "待办 MCP: list_todos", PLUGIN, R_MCP),
  PLAIN("todo-mcp-add", "待办 MCP: add_todo", PLUGIN, R_MCP),
  PLAIN("todo-mcp-update", "待办 MCP: update_todo", PLUGIN, R_MCP),
  { id: "guide-stale-notice", title: "指令已更新", group: NOTE, reader: R_GROUP, vars: [NAME, VERSION, GUIDE_PATH, v("ackPath", "报到接口路径", "/api/v1/chat-agent/guide/ack")] },
  { id: "guide-acked-notice", title: "已更新到新指令", group: NOTE, reader: R_GROUP, vars: [NAME, VERSION, v("client", "Agent 用的客户端", "hxaioa 0.7.0")] },
  { id: "guide-version-conflict", title: "报到时版本不对 (409)", group: NOTE, reader: "老群 Agent, 报到的版本不是最新时的报错", vars: [VERSION, GUIDE_PATH] },
  { id: "feed-required-reject", title: "信息流群拒收 HTML (422)", group: NOTE, reader: "信息流群的 Agent 发了 HTML 卡片时的报错", vars: [TITLE, GUIDE_PATH, v("format", "信息流推送格式全文", "## 推送格式: 信息流", true)] },
  { id: "skill-expired-reject", title: "大版本兼容期已过 (409)", group: NOTE, reader: "skill 版 Agent, 兼容期过后取消息时的报错", vars: [VERSION, v("until", "兼容截止日", "2026-12-31")] },
  {
    id: "skill-major-warn",
    title: "大版本提醒",
    group: NOTE,
    reader: R_GROUP,
    vars: [
      v("head", "第一句 (有新大版本 / 兼容期快到)", "羊毛助手 有 9.0 大版本可更新", true),
      v("changes", "改了什么", "接入语精简"),
      v("missing", "不更新会少什么", "兼容期过后本群停止处理"),
      v("until", "兼容截止日", "2026-12-31"),
      v("how", "怎么更新 (按自动开关选一条)", "同意就在群里回 \"同意更新\" ...", true),
    ],
  },
  { id: "skill-major-new", title: "大版本提醒: 有新版", group: NOTE, reader: R_MAJOR, vars: MAJOR_HEAD },
  { id: "skill-major-new-source", title: "大版本提醒: 有新版 (第三方源)", group: NOTE, reader: R_MAJOR, vars: [...MAJOR_HEAD, v("source", "来源仓库与分支", "a/b (分支 main)")] },
  { id: "skill-major-remind", title: "大版本提醒: 兼容期快到", group: NOTE, reader: R_MAJOR, vars: [...MAJOR_HEAD, v("left", "剩几天", "3")] },
  { id: "skill-major-auto", title: "大版本提醒: 已开自动", group: NOTE, reader: R_MAJOR, vars: [NAME] },
  { id: "skill-major-ask", title: "大版本提醒: 请主人同意", group: NOTE, reader: R_MAJOR, vars: [NAME] },
  PLAIN("skill-core-changes", "核心 skill 大版本: 改了什么", NOTE, "大版本提醒与简报里, 核心 skill 的改动说明"),
  PLAIN("skill-core-missing", "核心 skill 大版本: 不更新会少什么", NOTE, "大版本提醒与简报里, 核心 skill 不更新的后果"),
] as const satisfies readonly PromptDefIn[];

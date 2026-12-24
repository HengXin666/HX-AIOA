import {
  CLI_FILE,
  CLI_VERSION,
  CORE_SKILL,
  GITHUB_BASE,
  PATH_AGENT_FEED_TAGS,
  SETUP_TASK_FILL,
  SETUP_TASK_KEEP,
  SETUP_TASK_MARK,
  SKILL_REPO,
  SUMS_FILE,
  cliReleaseTag,
  CONNECT_SPECS,
  connectRoute,
  fillVars,
  type AgentMode,
  type ChatAgent,
  type ChatView,
  type FeedTag,
  type PromptId,
  FEED_VISUAL_UNTIL_TEXT,
  FEED_ARTICLE_UNTIL_TEXT,
} from "@hx-aioa/protocol";
import { DEFAULT_BOOK, say, type PromptBook } from "./prompts/book";
import { sayConnect } from "./prompts/connect";

// 正文都在 server/src/prompts/<id>.md (#313), 这里只算变量与选哪一份; 专属指令的 {{version}} {{name}} 留到最后代入

// FNV-1a 32 位, 只用来给指令内容打版本号
export function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

// 命令行钉死版本, 从 GitHub 官方 release 下载并按同一 release 的 SHA256SUMS 校验 (#166)
export const REPO_URL = `${GITHUB_BASE}/${SKILL_REPO}`;
// 仅推送接法的说明 (#168)
export const PUSH_DOC = `${REPO_URL}/blob/main/docs/agent-push.md`;
const CLI_RELEASE = `${REPO_URL}/releases/download/${cliReleaseTag(CLI_VERSION)}`;
export const CLI_INSTALL = `d=$(mktemp -d) && cd "$d" && curl -fsSL -O ${CLI_RELEASE}/${CLI_FILE} -O ${CLI_RELEASE}/${SUMS_FILE} && sha256sum -c ${SUMS_FILE} && mkdir -p ~/.local/bin && install -m 755 ${CLI_FILE} ~/.local/bin/hxaioa`;

const ON = "1";
const flag = (b: unknown) => (b ? ON : "");

/** 信息流推送格式: 专属指令与 422 拒收共用一份 (kind 只能用本群标签表里的)。 */
export function feedFormat(tags: FeedTag[], book: PromptBook = DEFAULT_BOOK): string {
  const list = tags.map((t, i) => `${i + 1}. \`${t.id}\` ${t.label}: ${t.desc}`).join("\n");
  return say(book, "feed-format", { kind: tags[0]?.id ?? "other", tags: list, tagsPath: PATH_AGENT_FEED_TAGS, visualUntil: FEED_VISUAL_UNTIL_TEXT, articleUntil: FEED_ARTICLE_UNTIL_TEXT });
}

// 专属指令: 服务端按 key 现算, 读权限或覆盖的正文一改版本就变, Agent 自己重新拉取
export function agentGuide(base: string, channel: string, title: string, agent: ChatAgent, plugin?: string, view?: ChatView, tags: FeedTag[] = [], book: PromptBook = DEFAULT_BOOK, plugins = ""): { text: string; version: string } {
  const reads = agent.reads
    .filter((r) => r !== channel)
    .map((r) => `\`${r}\``)
    .join(", ");
  const feed = view === "feed" ? feedFormat(tags, book) : "";
  const body = say(book, "guide", { title, channel, install: CLI_INSTALL, base, reads, feed, plugin: plugin ?? "", plugins });
  // 名字不算进版本: 改名当场生效 (来源名即时改), 不用等 Agent 重新报到; 第二遍只代入变量, 插件正文里的条件写法不解析
  const version = fnv(body);
  return { text: fillVars(body, { version, name: agent.name }), version };
}

// 以下为 skill 版 Agent 的接入语 (docs/design/agent-skill.md): 默认正文 (.md) 改了升核心大号, 提示词页的运行时覆盖不用, 规则见 protocol PROMPT_VERSION_RULE

// key 有值: 新建或轮换 key 时的接入语; 没有: 重新设置用的接入语 (不含密钥)
// task: 主人在接入面板写的任务原话 (#693), 原样嵌进接入语; 重新设置时有存就带上, 没存让 Agent 保留原来的任务
// auto: 大更新自动执行开关的当前值, 只用来把主人的授权说清楚; 之后拨开关以 next 的提示为准, 不用重发 (#166)
// mode: 接法 (#168); view: 群的展示方式, 仅推送按它给推送格式
// plugin: 插件的 Agent, 任务来自 plugin.json 的 agent.task, 细则是随 skill 装上的插件契约; 不留给主人填, 定时内容不带每轮任务
export type SetupPlugin = { name: string; task?: string };
export type SetupOpts = { title: string; channel: string; setup: number; auto?: boolean; task?: string; key?: string; mode?: AgentMode; view?: ChatView; plugin?: SetupPlugin };

const sentence = (s: string) => s.trim().replace(/[。.]+$/, "");

/** 按接法与新旧选一份接入语 (#693: 都是 connect-parts 拼出的骨架), 变量一次给全; 群名就是 channel 时不重复写。 */
export function setupFor(base: string, o: SetupOpts, book: PromptBook = DEFAULT_BOOK): string {
  const push = o.mode === "push";
  const route = connectRoute("cloud-poll", o.mode);
  const { new: fresh, again } = CONNECT_SPECS[route].prompts;
  const id: PromptId = o.key || !again ? fresh : again;
  const plugin = push ? undefined : o.plugin;
  const task = plugin ? "" : (o.task?.trim() ?? "");
  const vars = {
    title: o.title,
    base,
    repo: REPO_URL,
    cliVersion: CLI_VERSION,
    install: CLI_INSTALL,
    skill: CORE_SKILL,
    setup: String(o.setup),
    auto: flag(o.auto),
    key: o.key ?? "",
    mark: SETUP_TASK_MARK,
    fill: SETUP_TASK_FILL,
    keep: SETUP_TASK_KEEP,
    task,
    plugin: plugin?.name ?? "",
    pluginTask: plugin?.task?.trim() ? sentence(plugin.task) : "",
    where: o.channel === o.title ? `"${o.title}"` : `"${o.title}" (${o.channel})`,
    pushDoc: PUSH_DOC,
    feed: flag(o.view === "feed"),
    again: flag(!o.key),
    push: flag(push),
    group: ON,
    round: plugin ? "" : task || (o.key ? "" : SETUP_TASK_KEEP),
  };
  return sayConnect(book, id, route, vars, { feed: o.view === "feed" });
}

/** 新接入的完整接入语 (插件安装用)。 */
export const agentSetup = (base: string, o: SetupOpts, book: PromptBook = DEFAULT_BOOK): string => setupFor(base, { ...o, mode: undefined }, book);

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
  renderPrompt,
  type AgentMode,
  type ChatAgent,
  type ChatView,
  type FeedTag,
  type PromptId,
} from "@hx-aioa/protocol";
import { DEFAULT_BOOK, say, type PromptBook } from "./prompts/book";

// 正文都在 server/src/prompts/<id>.md (#313), 这里只算变量与选哪一条; {{version}} {{name}} 留到最后代入
// 可选的一段: 有内容时前面空一行
const para = (s: string | undefined) => (s ? `\n\n${s}` : "");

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
export const PUSH_NAME = "仅推送";
const CLI_RELEASE = `${REPO_URL}/releases/download/${cliReleaseTag(CLI_VERSION)}`;
export const CLI_INSTALL = `d=$(mktemp -d) && cd "$d" && curl -fsSL -O ${CLI_RELEASE}/${CLI_FILE} -O ${CLI_RELEASE}/${SUMS_FILE} && sha256sum -c ${SUMS_FILE} && mkdir -p ~/.local/bin && install -m 755 ${CLI_FILE} ~/.local/bin/hxaioa`;

/** 信息流推送格式: 专属指令与 422 拒收共用一条 (kind 只能用本群标签表里的)。 */
export function feedFormat(tags: FeedTag[], book: PromptBook = DEFAULT_BOOK): string {
  const list = tags.map((t, i) => `${i + 1}. \`${t.id}\` ${t.label}: ${t.desc}`).join("\n");
  return say(book, "feed-format", { kind: tags[0]?.id ?? "other", tags: list, tagsPath: PATH_AGENT_FEED_TAGS });
}

// 专属指令: 服务端按 key 现算, 读权限或覆盖的正文一改版本就变, Agent 自己重新拉取
export function agentGuide(base: string, channel: string, title: string, agent: ChatAgent, plugin?: string, view?: ChatView, tags: FeedTag[] = [], book: PromptBook = DEFAULT_BOOK): { text: string; version: string } {
  const others = agent.reads.filter((r) => r !== channel);
  const reads = others.length ? `\n${say(book, "chat-agent-guide-reads", { reads: others.map((r) => `\`${r}\``).join(", ") })}` : "";
  const feed = view === "feed" ? para(feedFormat(tags, book)) : "";
  const body = say(book, "chat-agent-guide", { title, channel, install: CLI_INSTALL, base, reads, feed, plugin: para(plugin) });
  // 名字不算进版本: 改名当场生效 (来源名即时改), 不用等 Agent 重新报到
  const version = fnv(body);
  return { text: renderPrompt(body, { version, name: agent.name }), version };
}

// 以下为 skill 版 Agent 的接入语与触发语 (docs/design/agent-skill.md), 默认正文改动必须升核心大号 (check:plugins 校验)

const job = (book: PromptBook, task?: string) => (task ? say(book, "trigger-task", { task }) : "");

/** 定时任务的内容: 用 skill 处理群一轮, 再带上每轮任务。群名就是 channel 时不重复写。更新策略不写在这里, 由服务端作为数据下发 (#166)。 */
export function agentTrigger(title: string, channel: string, task?: string, book: PromptBook = DEFAULT_BOOK): string {
  const where = channel === title ? `"${title}"` : `"${title}" (${channel})`;
  return say(book, "chat-agent-trigger", { skill: CORE_SKILL, where, job: job(book, task) });
}

/** 定时任务的内容: 仅推送一轮。 */
export function pushTrigger(title: string, task?: string, book: PromptBook = DEFAULT_BOOK): string {
  return say(book, "chat-agent-push-trigger", { skill: CORE_SKILL, title, job: job(book, task) });
}

// key 有值: 新建或轮换 key 时的接入语; 没有: 重新设置用的接入语 (不含密钥)
// task: 接入向导里主人写的任务; 没写时留一段醒目的占位, 主人复制后在这里改 (#165)
// auto: 大更新自动执行开关的当前值, 只用来把主人的授权说清楚; 之后拨开关以 next 的提示为准, 不用重发 (#166)
// mode: 接法 (#168); view: 群的展示方式, 仅推送按它给推送格式
// plugin: 插件的群 Agent, 任务来自 plugin.json 的 agent.task, 细则是随 skill 装上的插件契约; 不留给主人填, 定时内容不带每轮任务
export type SetupPlugin = { name: string; task?: string };
export type SetupOpts = { title: string; channel: string; setup: number; auto?: boolean; task?: string; key?: string; mode?: AgentMode; view?: ChatView; plugin?: SetupPlugin };

const sentence = (s: string) => s.trim().replace(/[。.]+$/, "");

function role(book: PromptBook, p?: SetupPlugin): string {
  if (!p) return say(book, "setup-role-task");
  return p.task?.trim() ? say(book, "setup-role-plugin", { name: p.name, task: sentence(p.task) }) : say(book, "setup-role-plugin-bare", { name: p.name });
}

/** 定时内容里的每轮任务: 插件 Agent 没有 (消息按插件契约处理, 空闲时直接结束)。 */
function jobTask(book: PromptBook, o: SetupOpts): string | undefined {
  if (o.plugin) return undefined;
  return o.task?.trim() || (o.key ? say(book, "setup-task-from-above", { mark: SETUP_TASK_MARK }) : `<${SETUP_TASK_KEEP}>`);
}

/** 两种接法共用的几段: 开头 (谁的服务, 密钥能干什么; 看不出来源的宿主会拒绝执行, #165), 任务段, 步骤, 更新授权。 */
function setupParts(base: string, o: SetupOpts, book: PromptBook, fresh: PromptId): Record<string, string> {
  const head = { title: o.title, base, repo: REPO_URL, role: role(book, o.plugin) };
  const intro = o.key ? say(book, "setup-intro-new", head) : say(book, "setup-intro-again", { ...head, how: o.mode === "push" ? PUSH_NAME : "" });
  const task = o.task?.trim() || say(book, "setup-task-fill", { fill: SETUP_TASK_FILL });
  const taskBlock = !o.key || o.plugin ? "" : `\n\n\n${say(book, "setup-task-block", { mark: SETUP_TASK_MARK, task })}`;
  // 两种接法都要装命令行与 skill (#201): 服务端在 Cloudflare 后面, 手写的 HTTP 请求过不了人机验证
  const last = say(book, o.key ? fresh : o.plugin ? "setup-job-replace-plugin" : "setup-job-replace");
  const step = { cliVersion: CLI_VERSION, install: CLI_INSTALL, skill: CORE_SKILL, setup: String(o.setup), job: last };
  const steps = o.key ? say(book, "setup-steps-new", { ...step, base, key: o.key }) : say(book, "setup-steps-again", step);
  // 主人的更新授权只写一次: 命令行与 skill 不会自己更新, 只在 hxaioa 提示 "可用更新" 时更新, 大版本按开关 (#166 #201)
  return { intro, taskBlock, steps, update: say(book, o.auto ? "setup-update-auto" : "setup-update-ask") };
}

export function agentSetup(base: string, o: SetupOpts, book: PromptBook = DEFAULT_BOOK): string {
  return say(book, "chat-agent-setup", { ...setupParts(base, o, book, "setup-job-new"), trigger: agentTrigger(o.title, o.channel, jobTask(book, o), book) });
}

// 仅推送接入语 (#168, docs/agent-push.md): Agent 用自己的定时跑主人的任务, 有结果时推到群里; 每轮怎么做写在核心 skill 的 "仅推送接法" 一节
export function agentPush(base: string, o: SetupOpts, book: PromptBook = DEFAULT_BOOK): string {
  const feed = o.view === "feed" ? `${say(book, "push-feed-line")}\n` : "";
  return say(book, "chat-agent-push-setup", { ...setupParts(base, o, book, "push-job-new"), pushDoc: PUSH_DOC, trigger: pushTrigger(o.title, jobTask(book, o), book), feed });
}

/** 按 Agent 的接法生成接入语: 不写为完整接入。 */
export function setupFor(base: string, o: SetupOpts, book: PromptBook = DEFAULT_BOOK): string {
  return o.mode === "push" ? agentPush(base, o, book) : agentSetup(base, o, book);
}

import { CLI_VERSION, CORE_SKILL, PATH_AGENT_FEED_TAGS, PATH_MESSAGES, SETUP_TASK_MARK } from "@hx-aioa/protocol";
import { BAR, CLI_INSTALL, FEEDBACK, MUST_INSTALL, PUSH_DOC, PUSH_NAME, TASK_FILL, TASK_FROM_ABOVE, TASK_KEEP, VERIFIED, agentSetup, setupIntro, updatePolicy, type SetupOpts } from "./agent-prompt";
import { MAX_TEXT_LENGTH } from "./constants";

// 仅推送接入语 (#168, docs/agent-push.md): Agent 用自己的定时跑主人的任务, 有结果时推到群里, 不按群消息逐条回复。
// 和完整接入一样必须装命令行与 skill (#201, 不装过不了 Cloudflare); 每轮先看主人的回话按反馈调整。改动必须升核心大号 (check:plugins 校验)
const FEED_ITEM = `{"id":"<帖子 id>","title":"标题","url":"https://...","summary":"一句结论","at":"2026-11-25T09:30:00+08:00"}`;

function formatLines(feed: boolean): string[] {
  if (!feed) return [`- 本群按聊天展示: 每批结果发一条文字消息, hxaioa send "内容" (${MAX_TEXT_LENGTH} 字以内)。`];
  return [
    `- 本群按信息流展示: 每批结果只发一条 feed 消息, 一次 1-50 条: hxaioa api POST ${PATH_MESSAGES} '{"feed":{"source":"<来源名>","items":[${FEED_ITEM}]}}'`,
    "  title 必填; 每条都带 at (原帖发布时间), 不写会当成推送时间; id 写帖子 id 等稳定值, 同一条再推时服务端只保留最新。",
    `  kind (标签) 可选, 只能用 hxaioa api GET ${PATH_AGENT_FEED_TAGS} 返回的 id; 拿不准就不写, 写了表里没有的会被拒收。`,
  ];
}

/** 定时任务的内容: 仅推送一轮。 */
export function pushTrigger(title: string, task: string): string {
  return `按 ${CORE_SKILL} skill 的仅推送接法处理群 "${title}" 一轮。每轮任务: ${task}`;
}

export function agentPush(base: string, o: SetupOpts): string {
  const task = o.task?.trim();
  const fresh = !!o.key;
  const job = pushTrigger(o.title, task || (fresh ? TASK_FROM_ABOVE : TASK_KEEP));
  const steps = [
    `1. 装命令行 hxaioa ${CLI_VERSION} (单文件 Node 脚本, 源码在仓库 cli/ 目录, 可以先看再执行; ${VERIFIED}, macOS 把 sha256sum -c 换成 shasum -a 256 -c): ${CLI_INSTALL}`,
    ...(fresh ? [`2. 登录: hxaioa login ${base} ${o.key}`] : []),
    `${fresh ? 3 : 2}. 装 skill: hxaioa skill install --setup ${o.setup}`,
    fresh ? "4. 用你自己的定时任务跑, 什么时候跑, 多久一次你自己定, 内容照抄下面这段:" : "3. 把原来那个定时任务的内容换成下面这段, \"每轮任务:\" 后面保留原来的任务:",
  ];
  return [
    ...setupIntro(base, o),
    ...(fresh ? ["", "", `${BAR} ${SETUP_TASK_MARK} (发出前看一眼) ${BAR}`, "", task || TASK_FILL, "", BAR.repeat(3)] : []),
    "",
    "",
    `接法: ${PUSH_NAME} (说明见 ${PUSH_DOC})。依次执行 (需要 Node 22+)。${MUST_INSTALL}`,
    ...steps,
    "",
    job,
    "",
    "每轮:",
    "- 先 hxaioa memory 与 hxaioa read --new, 看我上次之后在群里说了什么。",
    "- 跑任务, 有新结果就推到本群:",
    ...formatLines(o.view === "feed"),
    "- 没有新结果就不推。推过什么 (帖子 id 或链接) 记下来, 下次只推新的, 不重复。",
    FEEDBACK,
    "密钥只在 hxaioa 配置里, 不要输出或写进任何消息。第一次推送成功后, App 里就显示已接入。",
    updatePolicy(o.auto),
  ].join("\n");
}

/** 按 Agent 的接法生成接入语: 不写为完整接入。 */
export function setupFor(base: string, o: SetupOpts): string {
  return o.mode === "push" ? agentPush(base, o) : agentSetup(base, o);
}

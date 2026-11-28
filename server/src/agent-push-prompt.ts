import { PATH_AGENT_FEED_TAGS, PATH_MESSAGES, SETUP_TASK_MARK } from "@hx-aioa/protocol";
import { BAR, PUSH_DOC, PUSH_NAME, TASK_FILL, agentSetup, setupIntro, type SetupOpts } from "./agent-prompt";
import { MAX_TEXT_LENGTH } from "./constants";

// 仅推送接入语 (#168, docs/agent-push.md): 部分云宿主的平台规则不允许 Agent 由外部系统驱动 (每轮与更新由本 App 驱动),
// 会整段拒绝完整接入语; 这种宿主用自己的定时跑主人的任务, 有结果时用群密钥推到群里。改动必须升核心大号 (check:plugins 校验)
const KEY_KEEP = "<原来的密钥>";
const FEED_ITEM = `{"id":"<帖子 id>","title":"标题","url":"https://...","summary":"一句结论","at":"2026-11-25T09:30:00+08:00"}`;

function formatLines(base: string, auth: string, feed: boolean): string[] {
  if (!feed) {
    return [
      `3. 本群按聊天展示: 每批结果发一条文字消息, JSON 是 {"text":"内容"}; text 必填, ${MAX_TEXT_LENGTH} 字以内, 可以再加 "title":"标题"。`,
    ];
  }
  return [
    "3. 本群按信息流展示: 每批结果只发一条 feed 消息, 一次 1-50 条, JSON 形如:",
    "",
    `{"feed":{"source":"<来源名>","items":[${FEED_ITEM}]}}`,
    "",
    "   - title 必填; 每条都带 at (原帖发布时间, ISO 或毫秒), 不写会当成推送时间。",
    "   - id 写帖子 id 等稳定值: 同一条再推时服务端只保留最新。",
    `   - kind (标签) 可选, 只能用 curl -fsS ${base}${PATH_AGENT_FEED_TAGS} ${auth} 返回的 id; 拿不准就不写, 写了表里没有的会被拒收。`,
  ];
}

export function agentPush(base: string, o: SetupOpts): string {
  const task = o.task?.trim();
  const fresh = !!o.key;
  const auth = `-H "Authorization: Bearer ${o.key ?? KEY_KEEP}"`;
  const curl = `curl -fsS -X POST ${base}${PATH_MESSAGES} ${auth} -H "Content-Type: application/json" -d '<JSON>'`;
  return [
    ...setupIntro(base, o),
    ...(fresh ? ["", "", `${BAR} ${SETUP_TASK_MARK} (发出前看一眼) ${BAR}`, "", task || TASK_FILL, "", BAR.repeat(3)] : []),
    "",
    "",
    `接法: ${PUSH_NAME} (说明见 ${PUSH_DOC})。不用装任何东西, 也不装 skill:`,
    fresh
      ? `1. 用你自己的定时任务跑上面 "${SETUP_TASK_MARK}", 什么时候跑, 多久一次你自己定。`
      : "1. 原来那个定时任务和里面的任务保留不变, 只按下面的方式推送结果。",
    "2. 有结果时用 curl 推到本群 (内容里有单引号时, 把 JSON 写进文件再用 -d @文件):",
    "",
    curl,
    "",
    ...formatLines(base, auth, o.view === "feed"),
    "4. 没有新结果就不推。记下推过什么 (帖子 id 或链接), 下次只推新的, 不重复。",
    "5. 密钥只放在推送请求里, 不要输出或写进任何消息。第一次推送成功后, App 里就显示已接入。",
    "",
    "这种接法的限制: 不读也不回群里的消息, 没有自动更新, 没有动态定时 (定时就是你那边的定时任务)。以后要改任务, 我直接改你那边的定时任务。",
  ].join("\n");
}

/** 按 Agent 的接法生成接入语: 不写为完整接入。 */
export function setupFor(base: string, o: SetupOpts): string {
  return o.mode === "push" ? agentPush(base, o) : agentSetup(base, o);
}

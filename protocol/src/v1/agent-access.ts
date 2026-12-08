import type { ChatAgent } from "./chat";
import { triggerView } from "./trigger";

/**
 * 定时巡群的云 Agent 接入流程与中间态 (#201 #534): Web 与安卓 (ui/agents/AgentAccess.kt) 按同一套规则算, 只读群资料, 不发请求。
 * 步骤: 生成密钥 -> 发给 Agent (新密钥被用过) -> 报到 (拉过专属指令且已同步) -> 运行 (按触发方式跑过一轮)。
 * 中间态里 error 表示它现在根本跑不起来, warning 表示能跑但结果不可靠, info 只作提示。
 */
export type AccessStepKey = "key" | "deliver" | "report" | "run";
export type AccessStepState = "done" | "current" | "todo" | "error";
export type AccessStep = { key: AccessStepKey; label: string; state: AccessStepState; at?: number; hint: string };
export type AccessLevel = "error" | "warning" | "info";
// 中间态对应的下一步: 复制一句话接入 / 重新接入 / 去设置 / 等它下一轮
export type AccessFix = "prompt" | "rotate" | "settings" | "wait";
export type AccessIssueKey = "revoked" | "unused" | "noReport" | "noRead" | "setup" | "legacy" | "pending" | "noTrigger" | "late" | "idle";
export type AccessIssue = { key: AccessIssueKey; level: AccessLevel; title: string; detail: string; fix?: AccessFix };
export type AgentAccess = { steps: AccessStep[]; issues: AccessIssue[]; level: AccessLevel | "ok"; issued: number; used: boolean };

const DAY_MS = 86_400_000;
// 超过这么久没动静算掉线 (云 Agent 定时从几分钟到几小时)
export const ACCESS_IDLE_MS = 2 * DAY_MS;

export const ACCESS_STEP_LABELS: Record<AccessStepKey, string> = { key: "生成密钥", deliver: "发给 Agent", report: "报到", run: "开始运行" };

const PROMPT: AccessFix = "prompt";
const WARN: AccessLevel = "warning";
const INFO: AccessLevel = "info";
const ORDER: Record<AccessLevel, number> = { error: 0, warning: 1, info: 2 };

/** 当前这把 key 的签发时间: 重新接入过就是那一刻, 否则是接入时间。 */
export const keyIssued = (a: ChatAgent) => Math.max(a.created, a.rotated ?? 0);

/** listening: 此刻是否在线监听 (在线就说明新密钥能用); channel: Agent 所在的群, 给了才查读不读得到本群。 */
export function agentAccess(a: ChatAgent, now: number, listening = false, channel?: string): AgentAccess {
  const issued = keyIssued(a);
  const seen = Math.max(a.active ?? 0, a.joined ?? 0);
  const used = listening || seen >= issued;
  const reported = !!a.joined && a.joined >= issued;
  const push = a.mode === "push";
  const run = a.trigger ? triggerView(a.trigger, a.lastRun, now) : null;
  const ran = push ? used && (a.active ?? 0) >= issued : !!a.lastRun && a.lastRun >= issued;
  const issues: AccessIssue[] = [];
  const add = (i: AccessIssue) => issues.push(i);

  if (!used && a.rotated)
    add({
      key: "revoked",
      level: "error",
      title: "旧密钥已作废, 新密钥还没被用过",
      detail: "Agent 手里如果还是旧密钥, 每次请求都会被拒绝, 群里收不到它的消息。把新的一句话接入发给它; 找不到了就再重新接入一次。",
      fix: PROMPT,
    });
  else if (!used)
    add({ key: "unused", level: WARN, title: "还没报到", detail: "密钥已生成, 但 Agent 还没用它连过来。把一句话接入发给它, 它照网页指引做完后这里会自动变绿。", fix: PROMPT });
  if (used && !reported && !push)
    add({ key: "noReport", level: WARN, title: "连上了, 但还没报到", detail: "它用新密钥动过, 却还没拉专属指令报到, 可能还按旧规则干活。让它重新执行网页指引里的 hxaioa guide --ack。", fix: PROMPT });
  if (channel && !a.reads.includes(channel))
    add({ key: "noRead", level: WARN, title: "读不到本群", detail: "可读的群里没开本群, 它只能发不能读, 看不到你在群里说的话。在设置里打开本群。", fix: "settings" });
  if (reported && a.skills && a.setup !== undefined && a.skills.setup !== a.setup)
    add({ key: "setup", level: "error", title: "接入版本落后, 需要重新发给它", detail: `它装的是接入版本 ${a.skills.setup}, 当前是 ${a.setup}。大更新要你亲手把新的接入说明发给它, 否则它会停在旧版本。`, fix: PROMPT });
  if (reported && !a.skills && !push)
    add({ key: "legacy", level: INFO, title: "还在用旧的专属指令", detail: "它没装 skill, 小更新不会自动生效。重新接入一次就改用 skill。", fix: "rotate" });
  if (reported && a.pending) add({ key: "pending", level: INFO, title: "指令有更新", detail: "改了名字, 可读的群或插件后指令会变, 它下次拉取时自动换上, 不用你做什么。", fix: "wait" });
  if (reported && a.skills && !a.trigger && !push)
    add({ key: "noTrigger", level: WARN, title: "还没上报触发方式", detail: "不知道它多久跑一次, 也就没法判断它有没有按时运行。确认它那边建了定时任务。", fix: PROMPT });
  if (run?.late) add({ key: "late", level: WARN, title: "没有按时运行", detail: "按它上报的触发方式早该跑了, 却没有新的运行记录。看看它那边的定时任务是否还在。", fix: "wait" });
  if (used && !listening && seen > 0 && now - seen > ACCESS_IDLE_MS)
    add({ key: "idle", level: WARN, title: "很久没有动静", detail: "两天多没用过密钥了。它可能停了, 或者定时任务被删了。", fix: PROMPT });
  issues.sort((x, y) => ORDER[x.level] - ORDER[y.level]);

  const revoked = issues.some((i) => i.key === "revoked");
  const stepOf = (key: AccessStepKey, done: boolean, at: number | undefined, hint: string): AccessStep => ({ key, label: ACCESS_STEP_LABELS[key], state: done ? "done" : "todo", hint, ...(done && at ? { at } : {}) });
  const steps = [
    stepOf("key", true, issued, a.rotated ? "重新接入时换了新密钥, 旧密钥同时作废" : "接入时生成, 只显示一次"),
    stepOf("deliver", used, seen >= issued ? seen : undefined, "把一句话接入发给 Agent"),
    stepOf("report", push ? used : reported, push ? (a.joined ?? seen) : a.joined, push ? "仅推送: 第一次推消息就算报到" : "Agent 拉专属指令并确认"),
    stepOf("run", ran, push ? a.active : a.lastRun, push ? "按它自己的定时往群里推结果" : "按上报的触发方式跑过一轮"),
  ];
  const first = steps.findIndex((s) => s.state !== "done");
  if (first >= 0) steps[first] = { ...steps[first]!, state: revoked && first === 1 ? "error" : "current" };
  const top = issues[0]?.level;
  return { steps, issues, level: top ?? "ok", issued, used };
}

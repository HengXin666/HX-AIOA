import type { FeedRefillAsk } from "./feed-refill";
import { API_V1 } from "./constants";
import type { Envelope } from "./event";
import type { FeedTag } from "./feed-tags";
import type { ChatView } from "./mail";

// 云 Agent 的 skill 与版本 (docs/design/agent-skill.md): 知识在 Git 里装一次, 机制在命令行, 服务端只管数据
// 版本号 "大.小": 更新一律由 Agent 显式运行 hxaioa update, 只装 GitHub 官方 release 并校验 sha256 (#166);
// 大小号只决定要不要先问主人: 开关 autoMajor 作为数据随 X-Aioa-Want 下发, 关着时大版本要主人在群里同意

export const CORE_SKILL = "hx-aioa";
// 必须和 skills/hx-aioa/manifest.json 的 version 一致 (check:plugins 校验)
export const CORE_SKILL_VERSION = "13.85";
// 接入语钉死的命令行版本: 必须与 cli/package.json, 核心 skill manifest.json 的 cli 一致 (check:plugins 校验)
export const CLI_VERSION = "0.9.93";
// 官方 release (#166): 命令行 cli-v<版本>/hxaioa.mjs, skill skill-<id>-v<版本>/<id>.skill.json, 各带一份 SHA256SUMS
export const GITHUB_BASE = "https://github.com";
export const CLI_FILE = "hxaioa.mjs";
export const SUMS_FILE = "SHA256SUMS";
export const cliReleaseTag = (version: string): string => `cli-v${version}`;
export const skillReleaseTag = (id: string, version: string): string => `skill-${id}-v${version}`;
export const skillBundleName = (id: string): string => `${id}.skill.json`;
// 接入语里主人填任务的那一段的标题; 各端的接入提示按它指路 (#165)
export const SETUP_TASK_MARK = "要你做的事";
// 没写任务时那一段的占位开头, 与更新用接入语里 "保留原来任务" 的占位
export const SETUP_TASK_FILL = "发出前把这一行换成你的任务";
export const SETUP_TASK_KEEP = "原来定时任务里写的任务, 原样保留";
// 命令行 -> 服务端, 每个请求都带: setup=1,hx-aioa@1.0,hengxin666.todo@1.0
export const HEADER_SKILL = "X-Aioa-Skill";
// 服务端 -> 命令行, 定时巡群的云 Agent的每个响应都带: setup=1,hx-aioa@1.0,hengxin666.todo@1.0[,auto]
export const HEADER_SKILL_WANT = "X-Aioa-Want";
export const PATH_AGENT_NEXT = `${API_V1}/chat-agent/next`;
export const PATH_AGENT_DONE = `${API_V1}/chat-agent/done`;
export const PATH_AGENT_TRIGGER = `${API_V1}/chat-agent/trigger`;
// 简报里 skill 来源的 raw 地址: 0.5 及以前的命令行从这里拉; 新命令行对官方仓库改走 release, 第三方按提交拉
export const SKILL_GIT_BASE = "https://raw.githubusercontent.com";
export const SKILL_REPO = "HengXin666/HX-AIOA";
export const SKILL_REF = "main";
// 上一个大版本的兼容期; 剩这么多天时群里再提醒一次
export const MAJOR_COMPAT_DAYS = 14;
export const MAJOR_REMIND_DAYS = 3;
// 游标之后已处理的零散 seq 最多记这么多, 超出时把游标推到其中最小的连续段
export const HANDLED_SET_MAX = 64;
export const NEXT_LIMIT = 30;
export const AGENT_TRIGGER_MAX = 120;

export type SkillReport = { setup: number; skills: Record<string, string>; auto?: boolean };
export type SkillGap = "same" | "minor" | "major";
// 触发方式: expr 是 Agent 原样上报的定时表达式, every 是服务端能看懂时推算的间隔秒数, tz 是 Agent 宿主的 IANA 时区 (cron 按它算)
export type AgentTrigger = { expr: string; every?: number; at: number; tz?: string };
// 插件清单 agent.changes 的一项: 某个大版本改了什么, 不升级会少什么, 旧版兼容到哪天
export type MajorChange = { version: string; changes: string; missing: string; until?: string };
export type SkillSource = { id: string; version: string; url: string };
export type AgentBrief = {
  version: string;
  name: string;
  channel: string;
  title: string;
  reads: string[];
  view?: ChatView;
  feedTags?: FeedTag[];
  plugin?: { id: string; version: string };
  // 主人账号启用的插件与动作短名 (#1170, hxaioa plugin), 只陈述事实; 没有时不带
  plugins?: { id: string; name: string; actions: string[] }[];
  skills: SkillSource[];
  want: SkillReport;
  missing: MajorChange[];
  trigger?: AgentTrigger;
};
// GET next?brief=<本地简报版本>&start=1&memory=1: 游标之后没处理的人发消息, 简报只在版本不同时带全文
// mentioned: 这条消息 @ 了本 Agent 或全体 (#131)
export type AgentPending = Envelope & { mentioned?: true; turn?: import("./ctx-turn").CtxMsgTurn }; // turn: 回合卡的回合状态 (#2350), 同 CtxMsg.turn
// replan: 建议今天重算定时 (agent-plan.ts), 空闲时命令行以退出码 11 交给 Agent, 宿主允许改定时才采用
// GET next?update=1: hxaioa update 用, 大版本过了兼容期也给简报 (不给待处理消息), 好让 Agent 自己更新
// workspaces: 群映射的全部工作区, 渲染好的一段 (提示词 agent-workspaces, #700), 没有映射不带
// refill (#896): 上一轮之后信息流群有人刷到底, 这一轮先补一批短讯
export type AgentNext = { pending: AgentPending[]; head: number; cursor: number; briefVersion: string; brief?: AgentBrief; memory?: string; replan?: true; workspaces?: string; refill?: FeedRefillAsk; files?: import("./scoped-files").CtxFilesStamp };
// POST done 与 POST /messages 的 covers: 把这些 seq 记为已处理
export type AgentDoneInput = { seqs: number[] };
export type AgentDoneResult = { cursor: number; left: number };
export type AgentTriggerInput = { expr: string; tz?: string };

const VER = /^(\d+)\.(\d+)$/;

export function parseSkillVer(s: string | undefined): { major: number; minor: number } | null {
  const m = VER.exec(s ?? "");
  return m ? { major: Number(m[1]), minor: Number(m[2]) } : null;
}

export function formatSkillHeader(r: SkillReport): string {
  const parts = [`setup=${r.setup}`, ...Object.entries(r.skills).map(([id, v]) => `${id}@${v}`)];
  if (r.auto) parts.push("auto");
  return parts.join(",");
}

export function parseSkillHeader(v: string | null | undefined): SkillReport | null {
  if (!v) return null;
  const out: SkillReport = { setup: 0, skills: {} };
  for (const raw of v.split(",")) {
    const p = raw.trim();
    if (p === "auto") out.auto = true;
    else if (p.startsWith("setup=")) out.setup = Number.parseInt(p.slice(6), 10) || 0;
    else {
      const at = p.lastIndexOf("@");
      if (at > 0 && parseSkillVer(p.slice(at + 1))) out.skills[p.slice(0, at)] = p.slice(at + 1);
    }
  }
  return out;
}

/** 已装的和应有的差多少: 接入版本或任一大号不同算 major, 只差小号算 minor。 */
export function skillGap(have: SkillReport | null, want: SkillReport): SkillGap {
  if (!have || have.setup !== want.setup) return "major";
  let gap: SkillGap = "same";
  for (const [id, w] of Object.entries(want.skills)) {
    const a = parseSkillVer(have.skills[id]);
    const b = parseSkillVer(w);
    if (!a || !b || a.major !== b.major) return "major";
    if (a.minor !== b.minor) gap = "minor";
  }
  return gap;
}

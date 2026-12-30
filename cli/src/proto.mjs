// 协议常量与版本算法的命令行副本: 命令行是 .mjs 不能直接 import ts
// 来源 protocol/src/v1/agent-skill.ts 与 plugin-todo.ts, 改协议时两边一起改
// 路径常量来自生成的 paths.gen.mjs (pnpm run gen:paths), 不再手抄
import { API_V1 as API, PATH_AGENT_NEXT, PATH_AGENT_DONE, PATH_AGENT_TRIGGER, PATH_AGENT_ME, PATH_AGENT_PLAN, PATH_MESSAGES, PATH_FILES, PATH_FILE_COMMIT, PATH_CTX_FILES, PATH_CTX_FILE_COMMIT, PATH_PLUGIN_ACTIONS, PATH_CTX_PLUGIN_ACTIONS, PATH_FEED_SIGNALS } from "./paths.gen.mjs";
export { API, PATH_AGENT_NEXT, PATH_AGENT_DONE, PATH_AGENT_TRIGGER, PATH_AGENT_ME, PATH_AGENT_PLAN, PATH_MESSAGES, PATH_FILES, PATH_FILE_COMMIT, PATH_CTX_FILES, PATH_CTX_FILE_COMMIT, PATH_PLUGIN_ACTIONS, PATH_CTX_PLUGIN_ACTIONS, PATH_FEED_SIGNALS };
export const CORE_SKILL = "hx-aioa";
export const HEADER_SKILL = "X-Aioa-Skill";
export const HEADER_SKILL_WANT = "X-Aioa-Want";
// 来源 protocol/src/v1/trigger.ts
export const TRIGGER_TZ_MAX = 64;
// 来源 protocol/src/v1/topic.ts (#830)
export const TOPIC_STATUS_TEXT = { open: "进行中", done: "已结", dropped: "放弃" };
export const TOPIC_FIELD_TEXT = { title: "标题", goal: "目标", now: "现在", story: "来龙去脉", conclusion: "结论", refs: "引用", links: "关联", status: "状态", tag: "分类", state: "进行状态", owner: "负责人", acceptance: "验收", delivery: "交付", source: "原话", budget: "预算" };
// 来源 protocol/src/v1/topic-fields.ts (#2423)
export const TOPIC_STATES = ["doing", "wait_owner", "wait_external", "verify", "closed"];
export const TOPIC_DELIVERY_KINDS = ["pr", "commit", "deploy", "test"];
export const SKILL_GIT_BASE = "https://raw.githubusercontent.com";
// 官方 release (#166): 只从 GitHub 下载, 校验和也只从 GitHub 拿
export const CLI_VERSION = "0.9.94";
// 外接令牌读接口 max_chars=0 是全文, 与协议 CTX_FULL_CHARS 一致 (#872)
export const CTX_FULL_CHARS = 0;
// 来源 protocol/src/v1/agent-pick.ts PICK_USED_MAX (#1495): 已用超过 85% 不自动派, 额度读不出的也不当有额度
export const PICK_USED_MAX = 85;
export const PICK_LEFT_MIN = 100 - PICK_USED_MAX;
// 来源 protocol/src/v1/agent-pick.ts PICK_ROOM_MIN / quotaRoom / quotaAmple (#1589): 按量计剩余最少那项不少于 1M token 才算额度充足, 总量读不出的不算
export const PICK_ROOM_MIN = 1_000_000;
export function quotaRoom(a) {
  const rooms = (a.quotaMeters ?? []).filter((m) => m.unit === "token" && m.limit > 0).map((m) => Math.max(0, m.limit - m.used));
  return rooms.length ? Math.min(...rooms) : undefined;
}
export const quotaAmple = (a) => (quotaRoom(a) ?? 0) >= PICK_ROOM_MIN;
export const SKILL_REPO = "HengXin666/HX-AIOA";
export const GITHUB_BASE = "https://github.com";
export const GITHUB_API = "https://api.github.com";
export const CLI_FILE = "hxaioa.mjs";
export const SUMS_FILE = "SHA256SUMS";
export const cliReleaseTag = (version) => `cli-v${version}`;
export const skillReleaseTag = (id, version) => `skill-${id}-v${version}`;
export const skillBundleName = (id) => `${id}.skill.json`;
// 来源 server/src/constants.ts: next?update=1, 过了兼容期也给简报
export const QUERY_UPDATE = "update";
export const TODO_PLUGIN = "hengxin666.todo";
export const TODO_COLL = "items";
export const todoRowId = (channel, id) => `${channel}:${id}`;

const VER = /^(\d+)\.(\d+)$/;

export function parseSkillVer(s) {
  const m = VER.exec(s ?? "");
  return m ? { major: Number(m[1]), minor: Number(m[2]) } : null;
}

export function formatSkillHeader(r) {
  const parts = [`setup=${r.setup}`, ...Object.entries(r.skills).map(([id, v]) => `${id}@${v}`)];
  if (r.auto) parts.push("auto");
  return parts.join(",");
}

export function parseSkillHeader(v) {
  if (!v) return null;
  const out = { setup: 0, skills: {} };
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

/** 宿主的 IANA 时区, 随 me --trigger 上报 (cron 按它推算); 拿不到或太长返回 undefined。 */
export function hostTimeZone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz.length <= TRIGGER_TZ_MAX ? tz : undefined;
  } catch {
    return undefined;
  }
}

/** 已装的和应有的差多少: 接入版本或任一大号不同算 major, 只差小号算 minor。 */
export function skillGap(have, want) {
  if (!have || have.setup !== want.setup) return "major";
  let gap = "same";
  for (const [id, w] of Object.entries(want.skills)) {
    const a = parseSkillVer(have.skills?.[id]);
    const b = parseSkillVer(w);
    if (!a || !b || a.major !== b.major) return "major";
    if (a.minor !== b.minor) gap = "minor";
  }
  return gap;
}

/** major 时缺的是哪些: 接入版本不同写 "接入 N", 大号不同写 "<id>@<应有>"。 */
export function missingMajors(have, want) {
  const out = [];
  if (!have || have.setup !== want.setup) out.push(`接入 ${want.setup}`);
  for (const [id, w] of Object.entries(want.skills)) {
    const a = parseSkillVer(have?.skills?.[id]);
    const b = parseSkillVer(w);
    if (!a || !b || a.major !== b.major) out.push(`${id}@${w}`);
  }
  return out;
}

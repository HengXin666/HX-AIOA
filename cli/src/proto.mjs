// 协议常量与版本算法的命令行副本: 命令行是 .mjs 不能直接 import ts
// 来源 protocol/src/v1/agent-skill.ts 与 plugin-todo.ts, 改协议时两边一起改
export const API = "/api/v1";
export const CORE_SKILL = "hx-aioa";
export const HEADER_SKILL = "X-Aioa-Skill";
export const HEADER_SKILL_WANT = "X-Aioa-Want";
export const PATH_AGENT_NEXT = `${API}/chat-agent/next`;
export const PATH_AGENT_DONE = `${API}/chat-agent/done`;
export const PATH_AGENT_TRIGGER = `${API}/chat-agent/trigger`;
export const PATH_AGENT_ME = `${API}/chat-agent/me`;
// 来源 protocol/src/v1/agent-plan.ts
export const PATH_AGENT_PLAN = `${API}/chat-agent/plan`;
// 来源 protocol/src/v1/trigger.ts
export const TRIGGER_TZ_MAX = 64;
export const PATH_MESSAGES = `${API}/messages`;
// 文件 (#1033 片3): 群密钥按 channel 登记, 外接令牌按 room 登记; 两步传与分片提交同 Web
export const PATH_FILES = `${API}/files`;
export const PATH_FILE_COMMIT = `${PATH_FILES}/{id}/commit`;
export const PATH_CTX_FILES = `${API}/ctx/files`;
export const PATH_CTX_FILE_COMMIT = `${PATH_CTX_FILES}/{id}/commit`;
// 来源 protocol/src/v1/plugin-actions.ts (#1170)
export const PATH_PLUGIN_ACTIONS = `${API}/plugin-actions`;
export const PATH_CTX_PLUGIN_ACTIONS = `${API}/ctx/plugin-actions`;
// 来源 protocol/src/v1/feed-signal.ts
export const PATH_FEED_SIGNALS = `${API}/feed/signals`;
// 来源 protocol/src/v1/topic.ts (#830)
export const TOPIC_STATUS_TEXT = { open: "进行中", done: "已结", dropped: "放弃" };
export const TOPIC_FIELD_TEXT = { title: "标题", goal: "目标", now: "现在", story: "来龙去脉", conclusion: "结论", refs: "引用", links: "关联", status: "状态" };
export const SKILL_GIT_BASE = "https://raw.githubusercontent.com";
// 官方 release (#166): 只从 GitHub 下载, 校验和也只从 GitHub 拿
export const CLI_VERSION = "0.9.33";
// 外接令牌读接口 max_chars=0 是全文, 与协议 CTX_FULL_CHARS 一致 (#872)
export const CTX_FULL_CHARS = 0;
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
export const PATH_TODO_ITEMS = `${API}/pdata/${TODO_PLUGIN}/${TODO_COLL}`;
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

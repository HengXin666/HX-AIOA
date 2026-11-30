import {
  CORE_SKILL,
  CORE_SKILL_VERSION,
  HEADER_SKILL,
  MAJOR_COMPAT_DAYS,
  MAJOR_REMIND_DAYS,
  OFFICIAL_SOURCE,
  SKILL_GIT_BASE,
  SKILL_REF,
  SKILL_REPO,
  feedTagsOf,
  formatSkillHeader,
  parseSkillHeader,
  parseSkillVer,
  skillGap,
  type AgentBrief,
  type ChatAgent,
  type ChatMeta,
  type MajorChange,
  type SkillReport,
  type SkillSource,
} from "@hx-aioa/protocol";
import { fnv } from "./agent-prompt";
import { notice } from "./agent-sync";
import { saveAgents } from "./api-chats";
import { DAY_MS } from "./constants";
import type { Core } from "./core";

// 应有版本, 简报, 大更新提醒: 全部现算, 只在 Agent 资料真的变了时写一次
const RAW = `${SKILL_GIT_BASE}/${SKILL_REPO}/${SKILL_REF}`;
const CORE_URL = `${RAW}/skills/${CORE_SKILL}/`;
const SKILL_DIR = "skill/";
// 兼容截止日按东八区的那天结束
const TZ_MS = 8 * 3600_000;
const END_OF_DAY = "T23:59:59+08:00";
const WARN_NEW = ":new";
const WARN_REMIND = ":remind";
const CORE_CHANGE = {
  changes: "核心 skill 大版本更新: 去掉不装命令行的退路, 两种接法都必须装 hxaioa 与 skill (不装过不了 Cloudflare 验证); 仅推送接法改用 hxaioa, 每轮先看主人的回话按反馈调整推送; 只在 hxaioa 提示可用更新时更新 (#201)",
  missing: "旧版说明里仅推送用手写 curl, 过不了 Cloudflare 验证, 也不看主人的反馈; 兼容期过后本群停止处理",
};
// 第三方源的 raw 地址: 提醒里写明来源仓库与分支 (提交由命令行更新时解析)
const RAW_REPO = /^https:\/\/raw\.githubusercontent\.com\/([\w.-]+\/[\w.-]+)\/([\w.-]+)/;

export type Missing = MajorChange & { key: string; until: string; source?: string };
type PluginSkill = { id: string; version: string; url: string; changes: MajorChange[] };

/** 第三方源的插件从该源目录拉, 官方与内置插件从仓库拉。 */
function skillUrl(core: Core, id: string, source?: string): string {
  const src = source && source !== OFFICIAL_SOURCE ? core.market.sources().find((s) => s.id === source) : undefined;
  return src ? `${src.url}/${id}/${SKILL_DIR}` : `${RAW}/plugins/${id}/${SKILL_DIR}`;
}

/** 已装插件的 skill: 安装时记下的为准; 老安装记录只在白名单版本与已装一致时用白名单清单; 开发插件不在 Git 里, 不算。 */
export function pluginSkill(core: Core, id: string): PluginSkill | null {
  const rec = core.plugins.get(id);
  const row = core.kernel.get(id);
  if (!rec || row?.meta.dev) return null;
  const job = core.plugins.job(id);
  const same = row?.meta.version === rec.version ? row.manifest.agent : undefined;
  const version = job?.skill ?? same?.skill;
  if (!version || !parseSkillVer(version)) return null;
  return { id, version, url: skillUrl(core, id, row?.meta.source), changes: job?.changes ?? same?.changes ?? [] };
}

export function wantOf(core: Core, agent: ChatAgent): SkillReport {
  const p = agent.plugin ? pluginSkill(core, agent.plugin) : null;
  return { setup: agent.setup ?? 1, skills: { [CORE_SKILL]: CORE_SKILL_VERSION, ...(p ? { [p.id]: p.version } : {}) }, ...(agent.autoMajor ? { auto: true } : {}) };
}

/** 第三方插件 skill 的来源 "owner/repo (分支 ref)"; 官方仓库的不写。 */
export function sourceOf(url: string | undefined): string | undefined {
  const m = RAW_REPO.exec(url ?? "");
  if (!m || m[1] === SKILL_REPO) return undefined;
  return `${m[1]} (分支 ${m[2]})`;
}

const dayOf = (ms: number) => new Date(ms + TZ_MS).toISOString().slice(0, 10);
const endOf = (day: string) => Date.parse(`${day}${END_OF_DAY}`);
export const daysLeft = (m: Missing, now: number) => Math.ceil((endOf(m.until) - now) / DAY_MS);

/** 已装的比应有的少了哪些大版本 (只看 skill, 接入版本变化是主人自己拨的开关, 不在群里提醒)。 */
export function missingOf(core: Core, agent: ChatAgent, have: SkillReport | null | undefined, now = Date.now()): Missing[] {
  if (!have) return [];
  const out: Missing[] = [];
  for (const [id, v] of Object.entries(wantOf(core, agent).skills)) {
    const want = parseSkillVer(v);
    if (!want || parseSkillVer(have.skills[id])?.major === want.major) continue;
    const list = id === CORE_SKILL ? [] : (pluginSkill(core, id)?.changes ?? []);
    const ch = list.find((c) => parseSkillVer(c.version)?.major === want.major);
    const key = `${id}@${want.major}`;
    const until = ch?.until ?? dayOf(core.plugins.majorSince(key, now) + MAJOR_COMPAT_DAYS * DAY_MS);
    const source = id === CORE_SKILL ? undefined : sourceOf(pluginSkill(core, id)?.url);
    out.push({ key, version: v, changes: ch?.changes ?? CORE_CHANGE.changes, missing: ch?.missing ?? CORE_CHANGE.missing, until, ...(source ? { source } : {}) });
  }
  return out;
}

export function expiredOf(core: Core, agent: ChatAgent, have: SkillReport | null | undefined, now = Date.now()): Missing | undefined {
  return missingOf(core, agent, have, now).find((m) => now > endOf(m.until));
}

/** 简报: 版本是去掉 version 之后内容的 FNV, 命令行本地版本相同就不再带全文。 */
export function briefOf(core: Core, meta: ChatMeta, agent: ChatAgent, have: SkillReport | null | undefined, now = Date.now()): AgentBrief {
  const p = agent.plugin ? pluginSkill(core, agent.plugin) : null;
  const rec = agent.plugin ? core.plugins.get(agent.plugin) : null;
  const skills: SkillSource[] = [{ id: CORE_SKILL, version: CORE_SKILL_VERSION, url: CORE_URL }, ...(p ? [{ id: p.id, version: p.version, url: p.url }] : [])];
  const body: Omit<AgentBrief, "version"> = {
    name: agent.name,
    channel: meta.channel,
    title: meta.title || meta.channel,
    reads: agent.reads,
    ...(meta.view ? { view: meta.view } : {}),
    ...(meta.view === "feed" ? { feedTags: feedTagsOf(meta).tags } : {}),
    ...(rec ? { plugin: { id: rec.id, version: rec.version } } : {}),
    skills,
    want: wantOf(core, agent),
    missing: missingOf(core, agent, have, now).map(({ key: _k, source: _s, ...m }) => m),
    ...(agent.trigger ? { trigger: agent.trigger } : {}),
  };
  return { version: fnv(JSON.stringify(body)), ...body };
}

/** 改一个 Agent: 每次都按最新的群资料改, 不用调用方手里可能已旧的副本。 */
export function putAgent(core: Core, channel: string, keyId: string, fn: (a: ChatAgent) => ChatAgent): ChatAgent | null {
  const agents = core.chats.chat(channel)?.agents ?? [];
  const old = agents.find((a) => a.keyId === keyId);
  if (!old) return null;
  const next = fn(old);
  if (next !== old) saveAgents(core, channel, agents.map((a) => (a.keyId === keyId ? next : a)));
  return next;
}

// 大版本的群提醒: 开关开着时只说明它会自己更新; 关着时请主人在群里回 "同意更新", 不用回 App (#166)
function warnText(name: string, m: Missing, auto: boolean, left?: number): string {
  const head = left === undefined ? `${name} 有 ${m.version} 大版本可更新${m.source ? ` (来自 ${m.source})` : ""}` : `${name} 还没更新到 ${m.version} 大版本, 兼容期只剩 ${left} 天`;
  const how = auto
    ? `已开大更新自动执行, ${name} 下一轮会自己运行 hxaioa update`
    : `同意就在群里回 "同意更新", ${name} 下一轮运行 hxaioa update --major; 也可以在 App 里打开大更新自动执行`;
  return `${head}。改了什么: ${m.changes}; 不更新会少: ${m.missing}; 旧版兼容到 ${m.until}。${how} (只装 GitHub 官方 release 并校验 sha256)。`;
}

/**
 * Agent 的每个请求: 解析 X-Aioa-Skill, 只在已装版本变化时写; 新出现的大版本缺失在群里提醒一次。
 * 返回 X-Aioa-Want 的值。
 */
export async function noteSkill(core: Core, req: Request, meta: ChatMeta, agent: ChatAgent, now = Date.now()): Promise<string> {
  const want = wantOf(core, agent);
  const have = parseSkillHeader(req.headers.get(HEADER_SKILL));
  if (!have) return formatSkillHeader(want);
  const changed = !agent.skills || formatSkillHeader(agent.skills) !== formatSkillHeader(have);
  const warned = agent.warned ?? [];
  const fresh = skillGap(have, want) === "major" ? missingOf(core, agent, have, now).filter((m) => !warned.includes(m.key + WARN_NEW)) : [];
  if (changed || fresh.length) {
    putAgent(core, meta.channel, agent.keyId, (a) => ({ ...a, skills: have, ...(fresh.length ? { warned: [...(a.warned ?? []), ...fresh.map((m) => m.key + WARN_NEW)] } : {}) }));
  }
  for (const m of fresh) await notice(core, meta.channel, warnText(agent.name, m, !!agent.autoMajor));
  return formatSkillHeader(want);
}

/** 每天的 cron: 兼容期剩 MAJOR_REMIND_DAYS 天以内且还没过期的再提醒一次。 */
export async function majorRemind(core: Core, now = Date.now()): Promise<number> {
  let sent = 0;
  for (const meta of core.chats.chats()) {
    for (const agent of meta.agents ?? []) {
      const warned = agent.warned ?? [];
      const due = missingOf(core, agent, agent.skills, now).filter((m) => {
        const left = daysLeft(m, now);
        return left > 0 && left <= MAJOR_REMIND_DAYS && !warned.includes(m.key + WARN_REMIND);
      });
      if (!due.length) continue;
      putAgent(core, meta.channel, agent.keyId, (a) => ({ ...a, warned: [...(a.warned ?? []), ...due.map((m) => m.key + WARN_REMIND)] }));
      for (const m of due) await notice(core, meta.channel, warnText(agent.name, m, !!agent.autoMajor, daysLeft(m, now)));
      sent += due.length;
    }
  }
  return sent;
}

/** 插件更新安装时 skill 大号变了: 用这个插件的 Agent 接入版本加 1; Agent 下次 hxaioa update 时一并记上, 不用重发接入语。 */
export function bumpSetup(core: Core, plugin: string, before?: string, after?: string): void {
  const a = parseSkillVer(before);
  const b = parseSkillVer(after);
  if (!a || !b || a.major === b.major) return;
  for (const meta of core.chats.chats()) {
    for (const agent of meta.agents ?? []) {
      if (agent.plugin === plugin) putAgent(core, meta.channel, agent.keyId, (x) => ({ ...x, setup: (x.setup ?? 1) + 1 }));
    }
  }
}

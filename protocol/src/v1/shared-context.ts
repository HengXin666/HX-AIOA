import { fnv32 } from "./agent-face";
import { API_V1 } from "./constants";
import { inheritCompose, type InheritLayer, type InheritLevel } from "./inherit";
import type { RoomRole } from "./room";

// 共享上下文 (#2127, 设计 #1834 v2 "学 Orca BOT 记忆通用化"): 群里沉淀的约束规章 (能做, 不能做, 交付标准) 等是一份纯 Markdown 文件,
// 每层 (项目 / 域 / 群) 一份 共享上下文/SKILL.md, 正文存进主人的存储路由 (R2 / 网盘), 服务端只记修订与装载回执; 文件夹拷走照样能用
// 分节: "## 标题" 一节, 标题带 (锁定) 的节下层只读; 第一个 ## 之前的段落是导语 (键为空串); 合成走 inherit.ts, 近的层覆盖远的层
// 服务端 server/src/context/, 切点 context.write.allow (谁能改哪层) 与 ui.chat.info.context (群文件处的子页)

export const CONTEXT_DIR = "共享上下文";
export const CONTEXT_FILE = "SKILL.md";
export const CONTEXT_MIME = "text/markdown";
export const CONTEXT_LOCK_MARK = "(锁定)";
export const CONTEXT_TEXT_MAX = 64_000;
export const CONTEXT_REASON_MAX = 200;
// 修订历史与回执最多列这么多
export const CONTEXT_HISTORY_MAX = 30;
export const CONTEXT_ACKS_MAX = 100;

export const CONTEXT_LEVELS = ["project", "domain", "room"] as const satisfies readonly InheritLevel[];
export type ContextLevel = (typeof CONTEXT_LEVELS)[number];
export const isContextLevel = (v: unknown): v is ContextLevel => (CONTEXT_LEVELS as readonly unknown[]).includes(v);

// 装载方式: 全量 (第一次或本地没有上一版), 增量 (只拿增删行), 沿用 (没变, 0 字节正文)
export const CONTEXT_MODES = ["full", "delta", "same"] as const;
export type ContextMode = (typeof CONTEXT_MODES)[number];
export const CONTEXT_MODE_LABEL: Record<ContextMode, string> = { full: "全量", delta: "增量", same: "沿用" };
export const isContextMode = (v: unknown): v is ContextMode => (CONTEXT_MODES as readonly unknown[]).includes(v);

export type ContextUser = { id: string; name: string };
export type ContextSection = { key: string; title: string; body: string; locked: boolean };
export type ContextDiff = { added: string[]; removed: string[] };
// 一层的一版: scope 是 "project:<id>" / "domain:<id>" / "room:<群>"; added / removed 是相对上一版的增删行数
export type ContextRevision = { level: ContextLevel; scope: string; rev: number; sha: string; by: ContextUser; reason: string; added: number; removed: number; at: number };
// 一层的现状: 没写过的层 rev 为 0; editable 是看的人能不能改这层 (切点 context.write.allow); text 只给账号版的页面编辑用
export type ContextLayer = { level: ContextLevel; scope: string; rev: number; sha: string; editable: boolean; text: string };
export type ContextResolved = { key: string; title: string; level: ContextLevel; rev: number; locked: boolean; blocked: InheritLevel[] };
// 一个 Agent 的装载回执: current 是装的就是当前生效版
export type ContextAck = { who: string; name: string; rev: number; sha: string; mode: ContextMode; at: number; current: boolean };
// 影响: 群里的 Agent 数, 已装当前版的, 还落后的 (装过旧版或没装过)
export type ContextImpact = { agents: number; acked: number; behind: number };

// GET /chats/{群}/context: 生效版与每节出处, 各层, 修订历史 (新的在前), 最近一次修订的增删行, 影响与回执
export type ContextView = {
  room: string;
  rev: number;
  sha: string;
  text: string;
  sections: ContextResolved[];
  layers: ContextLayer[];
  history: ContextRevision[];
  last?: ContextRevision & { lines: ContextDiff };
  impact: ContextImpact;
  acks: ContextAck[];
};
// GET /ctx/context?room=&have=: have 等于当前 sha 时 same 为真且不带正文
export type CtxContextReply = { room: string; rev: number; sha: string; same: boolean; text?: string; sections?: Omit<ContextResolved, "blocked">[] };
export type ContextSaveReq = { level: ContextLevel; text: string; reason: string };
export type ContextSaveReply = { revision: ContextRevision | null; changed: boolean; view: ContextView };
export type ContextAckReq = { room?: string; rev: number; sha: string; mode: ContextMode };
export type ContextAckReply = { ok: true; current: boolean; changed: boolean };

export const PATH_CHAT_CONTEXT = `${API_V1}/chats/{channel}/context`;
export const PATH_CHAT_CONTEXT_DIFF = `${API_V1}/chats/{channel}/context/diff`;
export const PATH_CHAT_CONTEXT_ACK = `${API_V1}/chats/{channel}/context/ack`;
export const PATH_CTX_CONTEXT = `${API_V1}/ctx/context`;
export const PATH_CTX_CONTEXT_ACK = `${API_V1}/ctx/context/ack`;
export const PATH_CHAT_CONTEXT_SKILL = `${API_V1}/chats/{channel}/context/skill`;
export const PATH_CTX_CONTEXT_SKILL = `${API_V1}/ctx/context/skill`;

export const POINT_CONTEXT_WRITE_ALLOW = "context.write.allow";
export const POINT_INFO_CONTEXT = "ui.chat.info.context";
// 谁在改: 账号 (主人, 子号) 或外接令牌 (按颁发人的群角色); owner 是部署的主账号
export type ContextWriteAllowIn = { room: string; level: ContextLevel; scope: string; actor: ContextUser; role: RoomRole | null; owner: boolean; via: "user" | "ctx" };
export type ContextWriteAllowOut = { allow: boolean; reason?: string };

// 触发包带的共享上下文戳 (#2172): 只有版本与指纹, 不带正文; 群里写过共享上下文才有, CLI listen 按它自动装载, 文本包首部一行
export type CtxSharedStamp = { rev: number; sha: string };

export const contextScope = (level: ContextLevel, id: string): string => `${level}:${id}`;

const HEAD = /^##\s+(.+?)\s*$/;

/** 切成节: 导语 (键空串) 加每个 "## 标题"; 键是去掉 (锁定) 的标题。 */
export function contextSections(text: string): ContextSection[] {
  const out: ContextSection[] = [];
  let cur: ContextSection = { key: "", title: "", body: "", locked: false };
  const lines: string[] = [];
  const flush = () => {
    const body = lines.join("\n").trim();
    if (cur.key || body) out.push({ ...cur, body });
    lines.length = 0;
  };
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const m = HEAD.exec(line);
    if (!m) {
      lines.push(line);
      continue;
    }
    flush();
    const title = m[1]!;
    const locked = title.includes(CONTEXT_LOCK_MARK);
    cur = { key: title.replace(CONTEXT_LOCK_MARK, "").trim(), title, body: "", locked };
  }
  flush();
  return out;
}

export type ContextLayerText = { level: ContextLevel; rev: number; text: string };

/** 合成生效版: 每节取最近的层, 远层锁定的节下层只读; 返回正文与每节出处。 */
export function contextCompose(layers: readonly ContextLayerText[]): { text: string; sections: ContextResolved[] } {
  const inherit: InheritLayer<ContextSection>[] = layers.map((l) => ({ level: l.level, rev: l.rev, entries: contextSections(l.text).map((s) => ({ key: s.key, value: s, locked: s.locked })) }));
  const resolved = inheritCompose(inherit);
  const text = resolved.map((r) => (r.key ? `## ${r.value.title}\n\n${r.value.body}` : r.value.body)).join("\n\n").trim();
  const sections = resolved.map((r) => ({ key: r.key, title: r.value.title, level: r.level as ContextLevel, rev: r.rev, locked: r.locked, blocked: r.blocked }));
  return { text: text ? `${text}\n` : "", sections };
}

/** 生效版的指纹: 只由各层 (层, 版本, 正文指纹) 定, 不用读正文就能比 (简报与沿用判断都用它)。 */
export function contextSha(layers: readonly { level: ContextLevel; rev: number; sha: string }[]): string {
  const live = layers.filter((l) => l.rev > 0);
  if (!live.length) return "";
  return fnv32(live.map((l) => `${l.level}.${l.rev}.${l.sha}`).join("|")).toString(16).padStart(8, "0");
}

export const contextRev = (layers: readonly { rev: number }[]): number => layers.reduce((n, l) => n + l.rev, 0);

/** 增删行 (Orca 同款, 按行多重集比): 空行不算。 */
export function contextDiff(prev: string, next: string): ContextDiff {
  const count = (s: string) => {
    const m = new Map<string, number>();
    for (const l of s.split("\n")) if (l.trim()) m.set(l, (m.get(l) ?? 0) + 1);
    return m;
  };
  const a = count(prev);
  const b = count(next);
  const minus = (x: Map<string, number>, y: Map<string, number>) => [...x].flatMap(([l, n]) => Array<string>(Math.max(0, n - (y.get(l) ?? 0))).fill(l));
  return { added: minus(b, a), removed: minus(a, b) };
}

// 导出成标准 skill 包 (#2191, #1834 v2 "脱离平台仍可用"): SKILL.md (frontmatter 加生效版正文) 与 manifest.json (每节出处),
// 放进任意 Agent 的 skills 目录 (如 .claude/skills/<名>/) 就能装; 包里不带导出时间, 同一版导出两次逐字节相同, 没变不用重写
export const CONTEXT_SKILL_FILE = "SKILL.md";
export const CONTEXT_SKILL_MANIFEST = "manifest.json";
const SKILL_NAME = /^[a-z0-9-]{1,40}$/;
export type ContextSkillFile = { path: string; text: string };
export type ContextSkillBundle = { name: string; room: string; rev: number; sha: string; files: ContextSkillFile[] };
export type ContextSkillSource = { room: string; rev: number; sha: string; text: string; sections: readonly Pick<ContextResolved, "title" | "level" | "rev" | "locked">[] };

/** skill 名: 群号本身是小写字母数字就用它, 否则 (中文群名等) 用指纹, 保证是合法目录名。 */
export const contextSkillName = (room: string): string => `aioa-ctx-${SKILL_NAME.test(room.toLowerCase()) ? room.toLowerCase() : fnv32(room).toString(16).padStart(8, "0")}`;

export const contextReloadCmd = (room: string): string => `hxaioa ctx context ${room} --export <本目录的上一级>`;

/** 生效版 → skill 包; 群里没写过 (sha 为空) 时包里只有说明, 不编造条款。 */
export function contextSkill(src: ContextSkillSource): ContextSkillBundle {
  const name = contextSkillName(src.room);
  const reload = contextReloadCmd(src.room);
  const head = [
    "---",
    `name: ${name}`,
    `description: HX-AIOA 群 ${JSON.stringify(src.room)} 的共享上下文 (约束规章, 能做 / 不能做 / 交付标准), 第 ${src.rev} 版; 在这个群干活时每次动手前读并照此执行`,
    `version: ${src.rev}`,
    "metadata:",
    `  room: ${JSON.stringify(src.room)}`,
    `  sha: ${JSON.stringify(src.sha)}`,
    `  reload: ${JSON.stringify(reload)}`,
    "---",
    "",
    `# ${src.room} 共享上下文 v${src.rev}`,
    "",
    `> 由 HX-AIOA 按 项目 > 域 > 群 合成导出, 指纹 ${src.sha || "空"}。别在这里改: 改群文件 → ${CONTEXT_DIR}/ (要写理由), 再运行 \`${reload}\` 重载。`,
    "",
  ].join("\n");
  const body = src.sha ? src.text : "本群还没有共享上下文。\n";
  const manifest = { name, room: src.room, rev: src.rev, sha: src.sha, reload, sections: src.sections.map((s) => ({ title: s.title, level: s.level, rev: s.rev, locked: s.locked })) };
  return {
    name,
    room: src.room,
    rev: src.rev,
    sha: src.sha,
    files: [
      { path: CONTEXT_SKILL_FILE, text: `${head}\n${body}` },
      { path: CONTEXT_SKILL_MANIFEST, text: `${JSON.stringify(manifest, null, 2)}\n` },
    ],
  };
}

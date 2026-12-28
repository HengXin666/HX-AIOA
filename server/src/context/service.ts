import {
  CONTEXT_ACKS_MAX,
  CONTEXT_FILE,
  CONTEXT_HISTORY_MAX,
  CONTEXT_MIME,
  contextCompose,
  contextDiff,
  contextRev,
  contextScope,
  contextSections,
  contextSha,
  ctxSharedLine,
  ctxSourceId,
  INHERIT_LEVEL_LABEL,
  inheritLockedFor,
  type ContextAck,
  type ContextLayer,
  type ContextLevel,
  type ContextMode,
  type ContextResolved,
  type ContextRevision,
  type ContextUser,
  type ContextView,
  type ContextWriteAllowIn,
  type CtxGrant,
  type CtxSharedStamp,
} from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN } from "../constants";
import type { Core } from "../core";
import { storageOf } from "../files/storage";
import { ApiFail } from "../http";
import { ctxCanSee } from "../perm";
import { chatPlace } from "../repo/points";
import { contextWriteAllow } from "./points";
import type { ContextRevRecord } from "./store";

// 共享上下文 (#2127) 的读写: 层由群的位置定 (项目 > 域 > 群), 正文按文件 id 读 (同一版不变, 进程内缓存), 生效版指纹只由各层版本算
const TEXT_CACHE_MAX = 64;
const texts = new Map<string, string>();
const ERR_STORAGE = "存储后端没配好, 共享上下文存不了 (群管理 → 存储)";
const ERR_TEXT_GONE = "这一版的正文读不到了";

export type ContextActor = Omit<ContextWriteAllowIn, "room" | "level" | "scope">;
type Slot = { level: ContextLevel; scope: string; head: ContextRevRecord | null };

/** 群的各层 (远到近); 不在项目里的群只有群层。 */
export function slotsOf(core: Core, room: string): Slot[] {
  const at = chatPlace(core, room);
  const ids: [ContextLevel, string | undefined][] = [["project", at.project || undefined], ["domain", at.domain], ["room", room]];
  return ids.flatMap(([level, id]) => {
    if (!id) return [];
    const scope = contextScope(level, id);
    return [{ level, scope, head: core.chats.context.head(scope) }];
  });
}

async function textOf(core: Core, file: string): Promise<string> {
  const hit = texts.get(file);
  if (hit !== undefined) return hit;
  const t = await core.files.text(file);
  if (t === null) throw new ApiFail(410, CODE_BAD_REQUEST, ERR_TEXT_GONE);
  if (texts.size >= TEXT_CACHE_MAX) texts.delete(texts.keys().next().value!);
  texts.set(file, t);
  return t;
}

/** 一版的正文 (作用域文件的 context/SKILL.md 读它, #2263)。 */
export const revText = (core: Core, rec: ContextRevRecord): Promise<string> => textOf(core, rec.file);

const headText = (core: Core, s: Slot) => (s.head ? textOf(core, s.head.file) : Promise.resolve(""));

export const shaOf = (slots: readonly Slot[]) => contextSha(slots.map((s) => ({ level: s.level, rev: s.head?.rev ?? 0, sha: s.head?.sha ?? "" })));
export const revOf = (slots: readonly Slot[]) => contextRev(slots.map((s) => ({ rev: s.head?.rev ?? 0 })));

/** 共享上下文戳 (#2172, 触发包带它): 只读各层修订表头, 不读正文; 群里没写过就是 null。 */
export function stampOf(core: Core, room: string): CtxSharedStamp | null {
  const slots = slotsOf(core, room);
  const sha = shaOf(slots);
  return sha ? { rev: revOf(slots), sha } : null;
}

/** 触发包里的那一段: 有戳给 { shared }, 没有给空对象 (packetOf 直接展开)。 */
export function stampPart(core: Core, room: string): { shared?: CtxSharedStamp } {
  const shared = room ? stampOf(core, room) : null;
  return shared ? { shared } : {};
}

/** 桥接转发 (网关) 里的共享上下文戳 (#2172 补网关): 与触发包首部同一行 "shared=v<版本>.<指纹> ... 动手前装载", 群里没写过为空; 网关 Agent 见版本变了就重载。 */
export function sharedForward(core: Core, room: string): string {
  const st = stampPart(core, room).shared;
  return st ? ctxSharedLine(room, st) : "";
}

/** 生效版正文与每节出处。 */
export async function composeOf(core: Core, slots: readonly Slot[]): Promise<{ text: string; sections: ContextResolved[]; bodies: string[] }> {
  const bodies = await Promise.all(slots.map((s) => headText(core, s)));
  return { ...contextCompose(slots.map((s, i) => ({ level: s.level, rev: s.head?.rev ?? 0, text: bodies[i]! }))), bodies };
}

/** 一版相对上一版的增删行 (现读两版正文)。 */
export async function diffOf(core: Core, rec: ContextRevRecord): Promise<{ added: string[]; removed: string[] }> {
  const prev = rec.rev > 1 ? core.chats.context.get(rec.scope, rec.rev - 1) : null;
  return contextDiff(prev ? await textOf(core, prev.file) : "", await textOf(core, rec.file));
}

const plainRev = ({ file: _f, ...r }: ContextRevRecord): ContextRevision => r;

/** 群里的 Agent: 定时巡群 / 接入 key 的 (key:<id>) 与能看到本群且已接入的外接令牌 (ctx:<id>)。 */
function agentsOf(core: Core, room: string): { who: string; name: string }[] {
  const keys = (core.chats.chat(room)?.agents ?? []).map((a) => ({ who: `key:${a.keyId}`, name: a.name }));
  const grants = core.ctx.store
    .live(Date.now())
    .filter((g: CtxGrant) => g.joined && core.users.get(g.uid) && ctxCanSee(core, g, room))
    .map((g: CtxGrant) => ({ who: ctxSourceId(g.id), name: g.name }));
  return [...keys, ...grants];
}

export async function viewOf(core: Core, room: string, actor: ContextActor): Promise<ContextView> {
  const slots = slotsOf(core, room);
  const sha = shaOf(slots);
  const { text, sections, bodies } = await composeOf(core, slots);
  const layers: ContextLayer[] = await Promise.all(
    slots.map(async (s, i) => ({ level: s.level, scope: s.scope, rev: s.head?.rev ?? 0, sha: s.head?.sha ?? "", editable: (await contextWriteAllow(core, { room, level: s.level, scope: s.scope, ...actor })).allow, text: bodies[i]! })),
  );
  const history = core.chats.context.history(slots.map((s) => s.scope), CONTEXT_HISTORY_MAX);
  const top = history[0];
  const last = top ? { ...plainRev(top), lines: await diffOf(core, top).catch(() => ({ added: [], removed: [] })) } : undefined;
  const agents = agentsOf(core, room);
  const acks: ContextAck[] = core.chats.context.acks(room, CONTEXT_ACKS_MAX).map((a) => ({ ...a, current: a.sha === sha }));
  const acked = agents.filter((g) => acks.some((a) => a.who === g.who && a.current)).length;
  return { room, rev: revOf(slots), sha, text, sections, layers, history: history.map(plainRev), ...(last ? { last } : {}), impact: { agents: agents.length, acked, behind: agents.length - acked }, acks };
}

export async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 保存一层: 先过切点判权, 再查远层锁定的节; 正文没变不写 (changed 假)。 */
export async function saveLayer(core: Core, room: string, level: ContextLevel, raw: string, reason: string, actor: ContextActor): Promise<{ revision: ContextRevision | null; changed: boolean }> {
  const slots = slotsOf(core, room);
  const slot = slots.find((s) => s.level === level);
  if (!slot) throw new ApiFail(400, CODE_BAD_REQUEST, `本群不在${INHERIT_LEVEL_LABEL[level]}里`);
  const verdict = await contextWriteAllow(core, { room, level, scope: slot.scope, ...actor });
  if (!verdict.allow) throw new ApiFail(403, CODE_FORBIDDEN, verdict.reason || "不能改这一层");
  const text = raw.replace(/\r\n/g, "\n").trim() ? `${raw.replace(/\r\n/g, "\n").trim()}\n` : "";
  const bodies = await Promise.all(slots.map((s) => headText(core, s)));
  const far = slots.flatMap((s, i) => (s.level === level ? [] : [{ level: s.level, rev: s.head?.rev ?? 0, entries: contextSections(bodies[i]!).map((x) => ({ key: x.key, value: x.body, locked: x.locked })) }]));
  const mine = contextSections(text).filter((x) => x.key);
  const blocked = inheritLockedFor(far, level, mine.map((x) => x.key));
  if (blocked.size) throw new ApiFail(403, CODE_FORBIDDEN, `这些节被上层锁定, 本层不能写: ${[...blocked].map(([k, l]) => `${k} (${INHERIT_LEVEL_LABEL[l]})`).join(", ")}`);
  const sha = await sha256(text);
  if (slot.head?.sha === sha) return { revision: null, changed: false };
  const ref = await core.files.save(slot.scope, CONTEXT_FILE, text, CONTEXT_MIME, actor.actor.id, storageOf(await core.config.settings()));
  if (!ref) throw new ApiFail(503, CODE_BAD_REQUEST, ERR_STORAGE);
  core.chats.context.keepFile(ref.id);
  texts.set(ref.id, text);
  const old = slot.head ? bodies[slots.indexOf(slot)]! : "";
  const d = contextDiff(old, text);
  const rec: ContextRevRecord = { level, scope: slot.scope, rev: (slot.head?.rev ?? 0) + 1, sha, file: ref.id, by: actor.actor, reason, added: d.added.length, removed: d.removed.length, at: Date.now() };
  core.chats.context.add(rec);
  return { revision: plainRev(rec), changed: true };
}

/** 装载回执: 记谁装了哪一版, 用什么方式; 返回装的是不是当前生效版。 */
export function ackLoad(core: Core, room: string, who: ContextUser, rev: number, sha: string, mode: ContextMode): { current: boolean; changed: boolean } {
  const current = sha === shaOf(slotsOf(core, room));
  const changed = core.chats.context.ack(room, { who: who.id, name: who.name, rev, sha, mode, at: Date.now() });
  return { current, changed };
}


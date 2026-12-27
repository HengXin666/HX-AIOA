import {
  REPLACE_HANDOFF_TURNS,
  AGENT_GROUP_NONE,
  AGENT_NAME_EMPTY,
  AGENT_NAME_TAKEN,
  CTX_TOKEN_PREFIX,
  ERR_REGISTER_PERM,
  HANDOFF_EMPTY,
  HANDOFF_MAX,
  HANDOFF_PARTS,
  agentNameError,
  agentNameTaken,
  groupField,
  handoffBlank,
  handoffMerge,
  handoffSize,
  handoffText,
  isFamilyProduct,
  productName,
  registerNoticeText,
  type CtxAgentGroup,
  type CtxGrant,
  type CtxHandoff,
  type CtxHandoffPatch,
  type CtxPerm,
  type CtxRegisterReq,
  type CtxRegistered,
  type HandoffCause,
  type PromptId,
} from "@hx-aioa/protocol";
import { agentSays } from "../agent-joined";
import { bearerOf, mintSecret, sha256 } from "../auth";
import { CODE_CONFLICT, CODE_FORBIDDEN } from "../constants";
import type { Core } from "../core";
import { ApiFail, json, readJson } from "../http";
import { agentBook, say } from "../prompts/book";
import { ctxRooms, scopeText } from "./access";
import { ERR_CTX_PRODUCT, ERR_CTX_SCOPE } from "./constants";
import { type GrantPoints, issueGrant } from "./grant-points";
import { aop } from "../aop/run";
import { ctxSource, roomNames, scopeNames } from "./mention";
import { bad } from "./read";
import { HEADER_HANDOFF_ASK, handoffLatest, handoffMirror, withHandoffReach } from "./handoff-vps";
import type { CtxReq } from "./route";
import type { GrantReq } from "./store";
import { homeTopic, topicReachStrict } from "./topic-scope";
import { recentTurns } from "./replace-side";

// 云 Agent 自助接入与交接包 (#877): 子令牌一律是用户触发的云 Agent, 颁发人记父令牌的颁发人, 权限不沿链扩散
const KIND = "cloud-user";
const NOT_INHERITED: readonly CtxPerm[] = ["register", "dispatch", "provision"];
const HANDOFF_KEY = "handoff:";
const HANDOFF_PROMPT: PromptId = "agent-handoff";
const ROOM_MAX = 64;
const ERR_NO_PERMS = "父令牌除了自助接入与调度没有别的权限, 接进来的 Agent 什么都做不了";
const ERR_HANDOFF_SHAPE = `交接包要是 {${HANDOFF_PARTS.join(", ")}} 里的若干段文字`;
const errHandoffSize = (n: number) => `交接包四段合计最多 ${HANDOFF_MAX} 字, 现在 ${n} 字: 合并旧条目再存`;

type P<K extends keyof GrantPoints> = GrantPoints[K];

/** agent.register.allow 的 core: 父令牌有 register 才放行; 指定群要在父令牌范围内, 否则沿用父令牌范围; 权限去掉 register 与 dispatch; 谁能 @ 沿用父令牌。 */
export const allowCore =
  (core: Core) =>
  async ({ parent, req }: P<"agent.register.allow">["in"]): Promise<P<"agent.register.allow">["out"]> => {
    const perms = parent.perms.filter((p) => !NOT_INHERITED.includes(p));
    // 父令牌是单群 (含议题范围 #844) 时只能接进同一个群, 范围原样沿用, 不放大到整个群
    const scope = req.room && parent.scope.kind !== "room" ? ({ kind: "room", channel: req.room } as const) : parent.scope;
    const roomOk = !req.room || (parent.scope.kind === "room" ? parent.scope.channel === req.room : ctxRooms(core, parent).includes(req.room));
    const mention = parent.mention ? { mention: parent.mention } : {};
    if (!parent.perms.includes("register")) return { allow: false, reason: ERR_REGISTER_PERM, scope, perms: [], ...mention };
    if (!roomOk) return { allow: false, reason: ERR_CTX_SCOPE, scope, perms, ...mention };
    if (!perms.length) return { allow: false, reason: ERR_NO_PERMS, scope, perms, ...mention };
    return { allow: true, scope, perms, ...mention };
  };

/** agent.register.group 的 core: 自报的项目 / 用途 / 账号; 没报项目用父令牌范围的中文名, 没报用途用产品名, 没报账号写未注明。 */
export const groupCore =
  (core: Core) =>
  async ({ parent, req }: P<"agent.register.group">["in"]): Promise<P<"agent.register.group">["out"]> => ({
    group: {
      project: groupField(req.project) ?? groupField(scopeText(core, parent.scope)) ?? AGENT_GROUP_NONE,
      purpose: groupField(req.purpose) ?? groupField(req.product ? productName(KIND, req.product) : undefined) ?? AGENT_GROUP_NONE,
      account: groupField(req.account) ?? AGENT_GROUP_NONE,
    },
  });

/** agent.register.notice 的 core: "<名字> 经 <父令牌名> 自助接入了本群, 归入 <分组>" (协议 registerNoticeText)。 */
export const noticeCore = async ({ parent, child, group }: P<"agent.register.notice">["in"]): Promise<P<"agent.register.notice">["out"]> => ({ text: registerNoticeText(child.name, parent.name, group) });

/** 接进单个群时在群里以子 Agent 身份说一句 (群成员都看得到, 不响铃, 议题范围说在议题里), 即人确认一次的可见凭证; 切面出错不挡接入。 */
async function notice(core: Core, parent: CtxGrant, child: CtxGrant, group: CtxAgentGroup): Promise<void> {
  if (child.scope.kind !== "room") return;
  const room = child.scope.channel;
  const out = await aop.run(core, "agent.register.notice", { parent, child, group, room }, noticeCore).catch(() => ({ skip: true }) as P<"agent.register.notice">["out"]);
  if (out.skip || !out.text) return;
  await agentSays(core, room, out.text, await ctxSource(core, child, room), homeTopic(topicReachStrict(core, child), child)).catch(() => undefined);
}

function registerArg(raw: unknown): CtxRegisterReq {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const err = typeof b.name === "string" ? agentNameError(b.name) : AGENT_NAME_EMPTY;
  if (err) throw bad(err);
  if (b.product !== undefined && !isFamilyProduct("cloud", b.product)) throw bad(ERR_CTX_PRODUCT);
  if (b.room !== undefined && (typeof b.room !== "string" || !b.room || b.room.length > ROOM_MAX)) throw bad(ERR_CTX_SCOPE);
  const opt = (k: "purpose" | "project" | "account") => (typeof b[k] === "string" ? { [k]: b[k] as string } : {});
  return { name: (b.name as string).trim(), ...opt("purpose"), ...opt("project"), ...opt("account"), ...(b.product ? { product: b.product as CtxRegisterReq["product"] } : {}), ...(b.room ? { room: b.room as string } : {}) };
}

/** POST /ctx/register: 父令牌经两个切点判权限与分组, 发一把子令牌 (不比父令牌活得久), 分组与父令牌 id 记在子令牌上。 */
export async function register(c: CtxReq): Promise<Response> {
  const parent = c.grant;
  const req = registerArg(await readJson(c.req));
  const now = Date.now();
  const ok = await aop.run(c.core, "agent.register.allow", { parent, req, now }, allowCore(c.core));
  if (!ok.allow) throw new ApiFail(403, CODE_FORBIDDEN, ok.reason ?? ERR_REGISTER_PERM);
  const { group } = await aop.run(c.core, "agent.register.group", { parent, req }, groupCore(c.core));
  const minted = await mintSecret(CTX_TOKEN_PREFIX);
  // 判重名到落库不能有 await (#592), 同 grants-api 的颁发
  const peers = ok.scope.kind === "room" ? roomNames(c.core, ok.scope.channel, now) : scopeNames(c.core, parent.uid, ok.scope, now);
  if (agentNameTaken(req.name, peers)) throw new ApiFail(409, CODE_CONFLICT, AGENT_NAME_TAKEN);
  const greq: GrantReq = { kind: KIND, name: req.name, scope: ok.scope, perms: ok.perms, ttlMs: Math.max(0, parent.expires - now), ...(ok.mention ? { mention: ok.mention } : {}), ...(req.product ? { product: req.product } : {}) };
  const out = await issueGrant(c.core, { uid: parent.uid, req: greq, minted, now, workspace: false });
  const grant: CtxGrant = { ...out.grant, group, parent: parent.id };
  c.core.ctx.store.update(grant);
  await notice(c.core, parent, grant, group);
  return json({ grant, token: out.token, group } satisfies CtxRegistered);
}

const handoffWho = (g: CtxGrant) => `${HANDOFF_KEY}${g.id}`;

/** 存着的交接包; 重置 (#811) 换令牌不换 id, 所以按令牌 id 存。 */
export function handoffOf(core: Core, g: CtxGrant): CtxHandoff | null {
  const m = core.chats.memory(handoffWho(g));
  if (!m.text) return null;
  try {
    return { ...HANDOFF_EMPTY, ...(JSON.parse(m.text) as Partial<CtxHandoff>), updated: m.updated };
  } catch {
    return null;
  }
}

/** 最新的交接包 (#23241): 库里那份与主人 VPS 那份 (Worker 直接存的) 取新的; VPS 连不上用库里的。 */
export const handoffNow = (core: Core, g: CtxGrant): Promise<CtxHandoff | null> => handoffLatest(core, g, handoffOf(core, g));

/** agent.handoff.save 的 core: 只合并给了的段, 存进 Agent 记忆表 (hxaioa memory 同表), 合计超过上限拒收; 存完写进 VPS (#23241), hash 是经 Hub 认过的这把令牌。 */
export const saveCore =
  (core: Core, hash?: string) =>
  async ({ grant, patch, now }: P<"agent.handoff.save">["in"]): Promise<P<"agent.handoff.save">["out"]> => {
    const cur = await handoffNow(core, grant);
    // Worker 存过的那份可能比 now 新 (同一毫秒), 存的时刻至少比它晚 1 毫秒, 读时才取得到这份
    const next = handoffMerge(cur, patch, Math.max(now, (cur?.updated ?? 0) + 1));
    const n = handoffSize(next);
    if (n > HANDOFF_MAX) throw bad(errHandoffSize(n));
    const { updated: _u, ...body } = next;
    const saved = core.chats.setMemory(handoffWho(grant), handoffBlank(next) ? "" : JSON.stringify(body), next.updated);
    const out = { ...next, updated: saved.updated || next.updated };
    await handoffMirror(core, grant, out, hash);
    return { handoff: out };
  };

/** agent.handoff.inject 的 core: 有内容时渲染提示词 agent-handoff, 空包给空。 */
export const injectCore =
  (core: Core) =>
  async ({ grant, handoff, cause, turns = [] }: P<"agent.handoff.inject">["in"]): Promise<P<"agent.handoff.inject">["out"]> => {
    const blank = !handoff || handoffBlank(handoff);
    if (blank && !turns.length && cause !== "replace") return { text: "" };
    const updated = blank ? "" : `${new Date(handoff.updated).toISOString().slice(0, 16).replace("T", " ")} UTC`;
    // 替换 (#2153): 续接摘要带最近几回合要点, 交接包是空的也给
    return { text: say(agentBook(core.prompts, grant), HANDOFF_PROMPT, { name: grant.name, updated, body: blank ? "" : handoffText(handoff), reset: cause === "reset" ? "1" : "", replace: cause === "replace" ? "1" : "", turns: turns.join("\n") }).trim() };
  };

/** 接入语里拼的交接包一段 (代发接入说明与桥接重置都走这里); 切面出错不挡接入。 */
export async function handoffForPrompt(core: Core, g: CtxGrant, cause: HandoffCause): Promise<string> {
  const handoff = (await handoffNow(core, g)) ?? undefined;
  const turns = cause === "replace" ? await recentTurns(core, g.id, REPLACE_HANDOFF_TURNS) : [];
  const out = await aop.run(core, "agent.handoff.inject", { grant: g, ...(handoff ? { handoff } : {}), cause, ...(turns.length ? { turns } : {}) }, injectCore(core)).catch(() => ({ text: "" }));
  return out.text;
}

function patchArg(raw: unknown): CtxHandoffPatch {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const keys = Object.keys(b);
  if (!keys.length || !keys.every((k) => (HANDOFF_PARTS as readonly string[]).includes(k) && typeof b[k] === "string")) throw bad(ERR_HANDOFF_SHAPE);
  return b as CtxHandoffPatch;
}

/** GET /ctx/handoff: 最新那份; Worker 问了就在回包头给直连地址 (#23241)。 */
export async function handoffGet(c: CtxReq): Promise<Response> {
  const h = await handoffNow(c.core, c.grant);
  // 经 Hub 认过这把令牌: VPS 那份还没有或不是这把时写一份, 之后 Worker 认得出
  if (c.req.headers.get(HEADER_HANDOFF_ASK) === "1") await handoffMirror(c.core, c.grant, h ?? { ...HANDOFF_EMPTY, updated: 0 }, await sha256(bearerOf(c.req)));
  return withHandoffReach(c.core, c.req, json(h ?? HANDOFF_EMPTY));
}

export async function handoffPut(c: CtxReq): Promise<Response> {
  const patch = patchArg(await readJson(c.req));
  const out = await aop.run(c.core, "agent.handoff.save", { grant: c.grant, patch, now: Date.now() }, saveCore(c.core, await sha256(bearerOf(c.req))));
  return withHandoffReach(c.core, c.req, json(out.handoff));
}

import { MANUAL_PASTE_LINE, resetSession, sessionStep, type AgentDispatched, type AgentSession, type AgentSessionReset, type CtxGrant, type PromptId, type SessionStep } from "@hx-aioa/protocol";
import { CODE_CONFLICT, CODE_FORBIDDEN, ERR_FORBIDDEN } from "../constants";
import type { Core } from "../core";
import { scopeText } from "../ctx/access";
import { adapterFor, sendSession, workspacesToAgent, type GrantAdvices, type GrantPoints } from "../ctx/grant-points";
import { ApiFail } from "../http";
import { say } from "../prompts/book";
import { postAsGrant } from "../ctx/send";
import { mappingAllowed } from "./mapping-api";
import type { HxoaHub } from "./plugin";

// 读一台 hxoad 的状态最多等这么久, 不拖慢整张列表; 读不到时记下原因 (#1260), 心跳新鲜的那台仍认它活着
// 开通工作区 (#1212) 是主动等的慢操作: 读状态等到这么久, 慢的机器 (vps 上 12 秒) 也读得到真状态, 不按快照猜在不在线
/**
 * stateMs 读状态, provisionMs 开通目标机; issueMs 列清单时签发一次, sideMs 列清单时的补标 / 收回 / 取提示词 (#1660):
 * 以前这几步都按调 hxoad 的默认 20 秒, 一台推送心跳在却不回话的 vps 上 补标 → 签发 → 收旧 → 提示词 → 收回 串着各等满, 整单过 120 秒, 签发失败的 note 也等不到。
 * 收回失败照旧记待删由补删接着做, 补标失败下次再标, 可见行为不变。
 */
/**
 * queueMs (#1660 续): 同一把令牌的签发队 (topping) 前面有人没做完时, 查清单与补签最多等这么久, 到点先回不排队的结果。
 * listMs: 读完状态起清单 (排队 + 签发 + 提示词) 最多等这么久, 到点先回不签发的清单; 读状态 6 秒 + 20 秒, 最坏约 30 秒内回来。
 */
/** probeMs (#1980): 上次没读到状态又不在线的那台只短探这么久, 不在 DO 里再干等 stateMs; 回来了的一般远快于它。 */
export const timing = { stateMs: 6000, probeMs: 1500, provisionMs: 45_000, issueMs: 10_000, sideMs: 5000, queueMs: 5000, listMs: 20_000 };

const ERR_ENDED = "这个 Agent 已吊销, 会话已结束";
const ERR_NO_TARGET = "第一次给这个云 Agent 派活要给它所在的网关与 Agent (gateway, agentId)";
const ERR_NOTHING = "还没派过活, 不用重置: 第一次派活会自动发初始化提示";
const INIT: PromptId = "agent-init";
const DELTA: PromptId = "agent-init-delta";
const HARK_GUIDE: PromptId = "agent-hark-guide";
const KB_GUIDE: PromptId = "agent-kb-guide";
const READ_PERM = "read";
const GAP = "\n\n";
const SEND_PERM = "send";
const conflict = (t: string) => new ApiFail(409, CODE_CONFLICT, t);

type Op = { core: Core; hub: HxoaHub; grant: CtxGrant; by: string; base: string; version: number; now: number };

/** 同一把令牌的派活与重置排成一队: 并发的两次派活不会各发一遍初始化提示。 */
export class Serial {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, f: () => Promise<T>): Promise<T> {
    const out = (this.tails.get(key) ?? Promise.resolve()).catch(() => undefined).then(f);
    const tail = out.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => this.tails.get(key) === tail && this.tails.delete(key));
    return out;
  }

  /**
   * 排队最多等 wait 毫秒 (#1660 续): 前面那次 (topUp 串着签发, 或另一次查清单) 到点还没做完就不进队, 回 null,
   * 调用方当场给不排队的结果; 等到了就照 run 进队。
   */
  async within<T>(key: string, wait: number, f: () => Promise<T>): Promise<{ ok: T } | null> {
    const end = Date.now() + wait;
    // 等到队尾空了才进: 等的那一下被别人插了队就接着等它, 总共不超过 wait
    for (let prev = this.tails.get(key); prev; prev = this.tails.get(key)) {
      const left = end - Date.now();
      if (left <= 0) return null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<false>((ok) => (timer = setTimeout(() => ok(false), left)));
      const done = await Promise.race([prev.then(() => true as const), late]);
      if (timer) clearTimeout(timer);
      if (!done) return null;
      // tail 收尾是在 then 里删的, 让它先跑完
      await Promise.resolve();
      if (this.tails.get(key) === prev) break;
    }
    return { ok: await this.run(key, f) };
  }
}

function allow(o: Op, owner: string): void {
  if (!mappingAllowed(o.core, o.by, { act: "workspace.agent.session", owner, issuer: o.grant.uid })) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
}

function live(s: AgentSession | null): AgentSession | null {
  if (s?.endedAt) throw conflict(ERR_ENDED);
  return s;
}

const adapterOf = (o: Op) => adapterFor(o.core, o.grant.product);
// 与 Hark 交流的指南 (#899): 给不给由产品适配器定 (Hark 类不给, #1167), 正文是提示词 agent-hark-guide (提示词页与 prompt.render 可改写)
const harkGuide = async (o: Op): Promise<string> => (await adapterOf(o)).guide(() => say(o.core.prompts, HARK_GUIDE));
// 知识库与引用规矩 (#972): 能读群 (有 read, 才查得了 hxaioa ctx kb) 的都给, 正文是提示词 agent-kb-guide
const kbGuide = (o: Op): string => (o.grant.perms.includes(READ_PERM) ? say(o.core.prompts, KB_GUIDE) : "");

/** 初始化提示 (提示词页可改): 接了什么, 有哪些工具, 怎么回报; 不含任何令牌, 登录已按网页指引做过。 */
async function initText(o: Op): Promise<string> {
  // Hark 这类: 发只用来归档每轮回复, 不写回帖
  const manual = (await adapterOf(o)).manualSession(o.grant.target);
  const workspaces = await workspacesToAgent(o.core, { grant: o.grant });
  return say(o.core.prompts, INIT, { name: o.grant.name, base: o.base, scope: scopeText(o.core, o.grant.scope), workspaces, send: o.grant.perms.includes(SEND_PERM) && !manual ? SEND_PERM : "", archive: o.grant.perms.includes(SEND_PERM) && manual ? "1" : "", kbGuide: kbGuide(o), harkGuide: await harkGuide(o) });
}

// 工作区一段只随初始化提示给 (#854): 同一轮对话里再派活不补, 后加的绑定与登录 Agent 自己 hxaioa workspaces 查
async function lead(o: Op, s: AgentSession, step: SessionStep): Promise<string[]> {
  if (step === "init") return [await initText(o)];
  return step === "delta" ? [say(o.core.prompts, DELTA, { name: o.grant.name, from: String(s.initVersion), to: String(o.version), kbGuide: kbGuide(o), harkGuide: await harkGuide(o) })] : [];
}

const pasteLine = (s: AgentSession, step: SessionStep): string => (step !== "init" ? MANUAL_PASTE_LINE.reuse : s.gen > 1 ? MANUAL_PASTE_LINE.reset : MANUAL_PASTE_LINE.init);

/** 发出这一条并算出发完的会话: 网关经切点 agent.session.send 发; Hark 不发, 交给主人贴。补了初始化或增量才记新版本, 发失败什么都不记。 */
async function deliver(o: Op, s: AgentSession, step: SessionStep, text: string): Promise<Omit<AgentDispatched, "step">> {
  const inited = step === "reuse" ? {} : { initAt: o.now, initVersion: o.version };
  if (!s.gateway) return { session: { ...s, ...inited }, manual: { line: pasteLine(s, step), text } };
  const title = `${o.grant.name} · 第 ${s.gen} 轮`;
  const out = await sendSession(o.core, { uid: o.grant.uid, gateway: s.gateway, agentId: s.agentId, ...(s.accountId ? { accountId: s.accountId } : {}), ...(s.projectId ? { projectId: s.projectId } : {}), title, text });
  const bound = { ...(out.accountId ? { accountId: out.accountId } : {}), ...(out.projectId ? { projectId: out.projectId } : {}) };
  return { session: { ...s, ...bound, ...inited }, ...(out.messageId ? { messageId: out.messageId } : {}) };
}

async function firstRound(o: Op, target: GrantPoints["agent.session.dispatch"]["in"]["target"]): Promise<AgentSession> {
  const base = { grant: o.grant.id, gen: 1, initVersion: 0 };
  if ((await adapterOf(o)).manualSession(o.grant.target)) return { ...base, via: "manual" };
  // 接入时选了网关账号 (#640) 就用它
  const picked = target ?? o.grant.target ?? undefined;
  if (!picked) throw conflict(ERR_NO_TARGET);
  // 自动接入时记下的对话 (#645): 第一次派活进同一个对话
  return { ...base, via: "gateway", gateway: picked.gateway, agentId: picked.agentId, ...(picked.accountId ? { accountId: picked.accountId } : {}), ...(picked.projectId ? { projectId: picked.projectId } : {}) };
}

/** 管理里改了网关账号 (#640): 新目标另开一轮, 旧对话保留, 下一句活发到新账号的新对话。 */
function retarget(s: AgentSession, target: GrantPoints["agent.session.dispatch"]["in"]["target"] | null | undefined, now: number): AgentSession {
  if (target === undefined) return s;
  const cur = s.gateway ? { gateway: s.gateway, agentId: s.agentId, accountId: s.accountId } : undefined;
  const same = target ? cur && s.gateway === target.gateway && s.agentId === target.agentId && (s.accountId ?? "") === (target.accountId ?? "") : !cur;
  if (same) return s;
  if (!target) {
    const { gateway: _gateway, agentId: _agentId, accountId: _accountId, projectId: _projectId, ...rest } = resetSession(s, now);
    return { ...rest, via: "manual" };
  }
  const { accountId: _old, ...rest } = resetSession(s, now);
  return { ...rest, via: "gateway", gateway: target.gateway, agentId: target.agentId, ...(target.accountId ? { accountId: target.accountId } : {}) };
}

/** 派活: 没有会话就开第 1 轮, 要重置就开新一轮 (先落库再发, 旧轮次不动); 按 sessionStep 补初始化或增量, 和活拼成一条发到最新一轮。 */
async function dispatch(o: Op, owner: string, x: GrantPoints["agent.session.dispatch"]["in"]): Promise<AgentDispatched> {
  allow(o, owner);
  const cur = live(o.hub.mappings.session(o.grant.id));
  const target = x.target !== undefined ? x.target : o.grant.target;
  const s = !cur ? await firstRound(o, target ?? undefined) : retarget(x.mode === "reset" ? resetSession(cur, o.now) : cur, target, o.now);
  if (s !== cur) o.hub.mappings.putSession(s, o.grant.uid);
  const step = sessionStep(s, o.version);
  const out = await deliver(o, s, step, [...(await lead(o, s, step)), x.text].join(GAP));
  o.hub.mappings.putSession(out.session, o.grant.uid);
  return { step, ...out };
}

/** 重置: 新开一轮, 只发初始化提示; 旧对话一律保留 (主人 01:48), 之后派活只到这一轮。 */
async function reset(o: Op, owner: string): Promise<AgentSessionReset> {
  allow(o, owner);
  const cur = live(o.hub.mappings.session(o.grant.id));
  if (!cur) throw conflict(ERR_NOTHING);
  const s = resetSession(cur, o.now);
  o.hub.mappings.putSession(s, o.grant.uid);
  const out = await deliver(o, s, "init", await initText(o));
  o.hub.mappings.putSession(out.session, o.grant.uid);
  return { session: out.session, ...(out.manual ? { manual: out.manual } : {}) };
}

/** 会话 (#612 P12, 设计第 7 节): 只接经映射接入的令牌 (有 AgentLink), 其余交给下一层。 */
const ARCHIVE_HEAD = "归档 · {name} 回复";
const ARCHIVE_FAIL = "归档 · {name} 回复出错";

/** 切点 agent.reply.archive 上 hxoa 插件的一层 (#641): 网关回复落定, 以绑定这个对话的授权身份发进它接入的群, 本地 Agent 读群就能接续。 */
export const ARCHIVE_ASPECTS: GrantAdvices<HxoaHub> = {
  "agent.reply.archive": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const before = await next();
    const core = ctx.core();
    let sent = before.sent;
    for (const id of hub.mappings.grantsAt(x.gateway, x.accountId, x.projectId)) {
      const g = core.ctx.store.grant(id);
      if (!g || g.uid !== x.uid || g.scope.kind !== "room" || g.archive === false) continue;
      const head = (x.status === "done" ? ARCHIVE_HEAD : ARCHIVE_FAIL).replace("{name}", g.name);
      if (await postAsGrant(core, g, g.scope.channel, `${head}\n${x.text}`)) sent++;
    }
    return { sent };
  },
};

export const SESSION_ASPECTS: GrantAdvices<HxoaHub> = {
  "agent.session.dispatch": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const link = hub.mappings.linkByGrant(x.grant.id);
    return link ? hub.serial.run(x.grant.id, () => dispatch({ ...x, core: ctx.core(), hub }, link.owner, x)) : next();
  },
  "agent.session.reset": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const link = hub.mappings.linkByGrant(x.grant.id);
    return link ? hub.serial.run(x.grant.id, () => reset({ ...x, core: ctx.core(), hub }, link.owner)) : next();
  },
};

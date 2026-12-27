// hxaioa ctx dispatch 失败换人 (#998 片2): 失败按原因分类, 经切点 agent.dispatch.fail 定重试 / 换人 / 放弃, 次数有上限
import { PATH_CTX } from "./ctx-listen.mjs";
import { PATH_CTX_AGENTS } from "./paths.gen.mjs";
import { streamWait } from "./ctx-watch.mjs";
import { ApiError, call, enc, quotaOpts } from "./http.mjs";
import { quotaAmple } from "./proto.mjs";
import { pickTier } from "./agents-compose.gen.mjs";

export const POINT_DISPATCH_FAIL = "agent.dispatch.fail";
// 失败原因, 与 protocol/src/v1/aop.ts agent.dispatch.fail 的 DispatchFailCause 一致
export const CAUSES = { quota: "无额度", blocked: "不可派", local: "仅本地使用", network: "网络", 502: "502", unconfirmed: "未确认" };
// 最多试几次 (含第一次); HXAIOA_DISPATCH_ATTEMPTS 可改
export const MAX_ATTEMPTS = Number(process.env.HXAIOA_DISPATCH_ATTEMPTS) > 0 ? Number(process.env.HXAIOA_DISPATCH_ATTEMPTS) : 3;
// 网络 / 502 先原样重试这么多次再换人
const SAME_RETRIES = 1;
// 本机与服务端时钟差的余量; ts 是秒时换成毫秒
const CLOCK_SLACK_MS = 30_000;
const msOf = (ts) => (ts < 1e12 ? ts * 1000 : ts);
// 来源 protocol/src/v1/agent-quota.ts QUOTA_ERROR_RE
const QUOTA_RE = /额度|配额|余额不足|quota|insufficient|credit|usage limit|limit reached|exhausted/i;
const STATUS_CONFLICT = 409;
// 来源 server/src/cloud-agent/workspace.ts CODE_ACCOUNT_LOCKED_LOCAL_ONLY (403); 422 是工作区没接上 (server/src/ctx/pool.ts wsLanded)
const STATUS_FORBIDDEN = 403;
const CODE_LOCAL_ONLY = "account_locked_local_only";
const STATUS_WS = 422;
// 来源 protocol/src/v1/agent-quota.ts QUOTA_STATUSES (#1158): 402 额度用完, 429 限流, 服务端原样带回
const STATUS_QUOTA = [402, 429];
const STATUS_BAD_GATEWAY = 502;

const idOf = (a) => `${a.gateway}/${a.agentId}`;
const nameOf = (a) => a.name ?? idOf(a);

/**
 * 失败原因: 402 / 429 或原话像额度用完是 quota; 其余 409 选人闸门拦下 (忙, 卡住, 拒接过, 工作区不通) 与 422 工作区没接上是 blocked (#2024: 以前 409 一律报无额度);
 * 403 仅本地使用是 local; 这三类不原样重试, 直接换下一个; 502, 连不上 / 超时是 network; 其余 (参数错, 没权限) 不归类, 原样报。
 */
export function failCause(e) {
  if (!(e instanceof ApiError)) return undefined;
  if (e.status === STATUS_FORBIDDEN && (e.data?.code === CODE_LOCAL_ONLY || e.message.includes(CODE_LOCAL_ONLY) || e.message.includes("仅本地使用"))) return "local";
  if (STATUS_QUOTA.includes(e.status) || (e.status >= 400 && QUOTA_RE.test(e.message))) return "quota";
  if (e.status === STATUS_CONFLICT || e.status === STATUS_WS) return "blocked";
  if (e.status === STATUS_BAD_GATEWAY) return "502";
  if (e.status === 0 && e.data?.network) return "network";
  return undefined;
}

// 来源 protocol/src/v1/agent-quota.ts quotaPick: 剩得最多的 (>0), 一样多取靠前的
export const quotaPick = (list) => list.filter((c) => c.left > 0).reduce((best, c) => (!best || c.left > best.left ? c : best), undefined);

/** agent.dispatch.fail 的 core: 网络 / 502 先原样重试一次; 无额度与其余或重试过了换候选里剩得最多的; 没有就放弃。 */
export const failCore = async ({ cause, attempt, candidates }) => {
  if ((cause === "network" || cause === "502") && attempt <= SAME_RETRIES) return { retry: true };
  const to = quotaPick(candidates);
  return to ? { to: to.id } : { skip: true };
};

// 进程内插件在这里挂切面 (aspect(input, next)), 条件短路各自共存; 最里层是 failCore
export const failAspects = [];

export function runFailPoint(input, core = failCore) {
  const chain = failAspects.reduceRight((next, aspect) => (i) => aspect(i, next), core);
  return chain(input);
}

// 候选排序加分 (同 ctx-swap 把偏好折进 left): 额度充足 (#1589) 最先, 已接入 (AIOA使用中 下, #1158) 次之, 再与第一次选的同组, 再按剩得多
const AMPLE_BONUS = 4000;
const ATTACHED_BONUS = 2000;
const SAME_GROUP_BONUS = 1000;

/** 候选: 没试过, 且按协议同一判据可派 (pickTier, #1929: 不忙, 不卡, 没拒接, 不是仅本地, 额度读得出, 已用不超过 85%, 总量不小); 额度充足的在前, 已接入次之, 同组再次, 别组也给 (#1158)。 */
export function candidatesOf(list, origin, tried) {
  const o = list.find((a) => idOf(a) === idOf(origin)) ?? origin;
  const group = o.groupId ?? o.group;
  return list
    .filter((a) => !tried.has(idOf(a)) && pickTier(a) !== undefined)
    .map((a) => ({ id: idOf(a), name: a.name, left: a.quotaLeft + (quotaAmple(a) ? AMPLE_BONUS : 0) + (a.attached ? ATTACHED_BONUS : 0) + (group !== undefined && (a.groupId ?? a.group) === group ? SAME_GROUP_BONUS : 0) }));
}

/**
 * 等它报到: 窗口内群 (议题) 里出现它发的消息 (服务端在它第一次用令牌时以它的名义发 "已接入") 算确认; 先读一次 (报到可能早于连上流), 再从读到的 head 起等流 (#1044)。
 * 同一条流上服务端推它的操作状态 (#1053): switching (换 IP 等新出口) 算还在送, 窗口顺延到 retryAt 之后再给满 seconds; failed 与 unacked (#1055, 网关收下 90 秒没开始) 立即结束, 原因用服务端的。
 * 返回 { ok, op? }: op 是让它结束的那帧 failed / unacked。
 */
export async function confirmed(p, body, grant, seconds, since, wait = streamWait) {
  const until = Date.now() + seconds * 1000;
  const path = body.topic ? `${PATH_CTX}/topics/${body.topic}?format=json` : `${PATH_CTX}/messages?room=${enc(body.room)}&format=json`;
  const mine = (m) => m.from?.includes(grant.id) || m.name === grant.name;
  const r = await call(p, "GET", path).catch(() => ({}));
  const msgs = r.messages ?? r.msgs ?? [];
  if (msgs.some((m) => mine(m) && msOf(m.ts ?? since) >= since - CLOCK_SLACK_MS)) return { ok: true };
  const head = Number.isInteger(r.head) ? r.head : msgs.length ? Math.max(...msgs.map((m) => m.seq)) : undefined;
  const filters = { room: String(body.room), ...(body.topic ? { topic: String(body.topic) } : {}) };
  let failed;
  const onOp = (o, ctl) => {
    if (o.agent !== grant.id) return;
    // unacked (#1055): 网关收下 90 秒上游还没开始, 不再等, 按未确认交给换人
    if (o.state === "failed" || o.state === "unacked") return void ((failed = o), ctl.stop());
    if (o.state === "switching" && o.retryAt) ctl.extend(msOf(o.retryAt) + seconds * 1000);
  };
  const got = await wait(p, { cursor: head, filters, deadline: until, pick: (e) => mine({ from: e.from, name: e.fromName }), onOp, caller: "confirm" }).catch(() => ({ events: [] }));
  return got.events.length > 0 ? { ok: true } : { ok: false, ...(failed ? { op: failed } : {}) };
}

// 点名派活 (#1929): 只认点名的人, 没接成就原样报, 不换别人
export const namedStuck = (name, why) => `派活没成: 点名的 ${name} ${why}; 点名不换人, 要系统挑可派的人用 hxaioa ctx dispatch auto`;

/**
 * 派活带换人: send(agent) 发一次; 失败或 confirm 秒内没报到就经切点定下一步, 打印 "已换 X, 原因: Y"。
 * named (#1929): 点名的只原样重试同一个 (网络 / 502), 要换人时停下报原因。返回 {r, agent, attempts}; 用尽时抛错, 正文是卡点。
 */
export async function dispatchWithFailover(p, origin, { send, confirm = 0, log = () => {}, list, named = false }) {
  const tried = new Set([idOf(origin)]);
  const loadList = list ?? (async () => (await call(p, "GET", `${PATH_CTX_AGENTS}?quota=1`, undefined, quotaOpts)).agents ?? []);
  let agent = origin;
  const trail = [];
  for (let attempt = 1; ; attempt++) {
    let cause;
    let r;
    const since = Date.now();
    try {
      r = await send(agent);
    } catch (e) {
      cause = failCause(e);
      if (!cause) throw e;
      trail.push(`${nameOf(agent)}: ${CAUSES[cause]} (${e.message})`);
    }
    const c = r && confirm > 0 && !r.res.reused ? await confirmed(p, r.body, r.res.grant, confirm, since) : { ok: true };
    if (!c.ok) {
      cause = "unconfirmed";
      trail.push(`${nameOf(agent)}: ${CAUSES.unconfirmed} (${c.op ? `服务端: ${c.op.text || c.op.reason}` : `${confirm} 秒内没报到`})`);
      // 没报到的令牌收回, 免得它晚到和接手的撞车
      await call(p, "POST", `${PATH_CTX}/grants/${enc(r.res.grant.id)}/release`, { action: "revoke" }).catch(() => {});
    }
    if (!cause) return { ...r, agent, attempts: attempt };
    if (attempt >= MAX_ATTEMPTS) throw new ApiError(0, `派活卡住: 试了 ${attempt} 次都没成, 最后原因 ${CAUSES[cause]}\n${trail.join("\n")}`);
    const all = await loadList().catch(() => []);
    const out = await runFailPoint({ agent, cause, attempt, candidates: candidatesOf(all, origin, tried) });
    if (out.retry && !out.skip) {
      log(`${nameOf(agent)} ${CAUSES[cause]}, 原样重试第 ${attempt} 次`);
      continue;
    }
    if (named) throw new ApiError(0, `${namedStuck(nameOf(agent), CAUSES[cause])}\n${trail.join("\n")}`);
    if (out.skip || !out.to) throw new ApiError(0, `派活卡住: ${nameOf(agent)} ${CAUSES[cause]}, 没有空闲且有额度的可换\n${trail.join("\n")}`);
    const next = all.find((a) => idOf(a) === out.to);
    if (!next) throw new ApiError(0, `派活卡住: 切点给的 ${out.to} 不在可调度列表里\n${trail.join("\n")}`);
    tried.add(out.to);
    log(`已换 ${next.name} (${out.to}), 原因: ${CAUSES[cause]} (${nameOf(agent)})`);
    agent = next;
  }
}

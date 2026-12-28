import { CLOUD_AGENT_HOOK_EVENT, CLOUD_AGENT_HOOK_VPS_HEADER, CLOUD_AGENT_MESSAGE_LIMIT, CLOUD_AGENT_PLUGIN, CLOUD_AGENT_RUN_EVENTS, CLOUD_AGENT_RUN_STARTED, HXOA_PLUGIN, type CloudAgentHookVps } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { BridgeWatch } from "./bridge-watch";
import { gwHitsDone, parseGwHits, withGwHits, type GwHit } from "./gw-prefetch";
import { HEADER_HOOK_FETCH, HEADER_HOOK_HITS, HEADER_HOOK_QUIET, HOOK_FETCH_MS, HOOK_QUIET_MS, type HookFetch, type HookQuiet } from "./hook-worker";
import { PREFIX } from "./service";
import type { CloudAgentHub } from "./plugin";
import { bareId } from "./render";

// 网关回调按种类计量与告知 Worker 在盯 (#1882): 只读内存 (盯梢表, 接入行稳定缓存), 不写库, 不改回调处理本身
const ON = "1";
// hxoa 插件只用到接入地址 (稳定结果缓存, 不出网), 按形状取, 不引它的模块
type Bases = { of(uid: string): { bases(): { id: string; base: string }[] } };
type Body = { type?: unknown; replyTo?: unknown; status?: unknown; final?: unknown; via?: unknown; accountId?: unknown; projectId?: unknown };
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export const parseHookBody = (raw: string): Body | null => {
  try {
    const v = JSON.parse(raw) as unknown;
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Body) : null;
  } catch {
    return null;
  }
};

const hubOf = (core: Core): CloudAgentHub | null => (core.l2a.on(CLOUD_AGENT_PLUGIN) ? (core.l2a.get(CLOUD_AGENT_PLUGIN) as CloudAgentHub | undefined) ?? null : null);

/** replyTo 对上的盯梢行 (网关回调的 replyTo 可能带前缀, 同 sentFor 去掉再认)。 */
function watchOf(hub: CloudAgentHub, gateway: string, replyTo: string): BridgeWatch | undefined {
  if (!hub.bridges || !replyTo) return undefined;
  const ids = new Set([`${gateway}:${replyTo}`, `${gateway}:${bareId(replyTo)}`]);
  return hub.bridges.list().find((w) => ids.has(w.id));
}

/**
 * 回调种类 (计量后缀): 运行 (run.started / failed), 出错, 定稿 (final), 后续在盯 (回合已开张且 hxoad 接手), 后续 (已开张, CF 自己盯), 首条 (转发后等回调), 非桥接, 其他;
 * hxoad 自己的回调不加 (User-Agent 已标 "接口 hxoad")。在处理前按内存盯梢表判。
 */
export function hookKind(core: Core, gateway: string, body: Body | null): string {
  if (!body || str(body.via) === "hxoad") return "";
  if ((CLOUD_AGENT_RUN_EVENTS as readonly string[]).includes(str(body.type))) return "运行";
  if (str(body.type) !== CLOUD_AGENT_HOOK_EVENT) return "其他";
  const status = str(body.status) || "done";
  if (status === "error" || status === "interrupted") return "出错";
  if (body.final === true) return "定稿";
  const hub = hubOf(core);
  const w = hub ? watchOf(hub, gateway, str(body.replyTo)) : undefined;
  if (!w) return "非桥接";
  if (w.pre) return "首条";
  return w.vps ? "后续在盯" : "后续";
}

/** 这一回合此刻交给哪台 hxoad 盯 (处理后读): 行上有 vps, 没盯完, 兜底时刻没过, 接入行找得到地址; 否则 null。 */
export function hookVps(core: Core, gateway: string, replyTo: string, now = Date.now()): CloudAgentHookVps | null {
  const hub = hubOf(core);
  const w = hub && replyTo ? watchOf(hub, gateway, replyTo) : undefined;
  if (!hub || !w || w.pre || w.done || !w.vps || !w.vpsUntil || w.vpsUntil <= now) return null;
  const uid = hub.ownerOf(gateway);
  const hx = uid && core.l2a.on(HXOA_PLUGIN, uid) ? (core.l2a.get(HXOA_PLUGIN) as Bases | undefined) : undefined;
  const base = hx?.of(uid!).bases().find((b) => b.id === w.vps)?.base.replace(/\/+$/, "");
  return base ? { replyTo, watch: w.id, base, until: w.vpsUntil } : null;
}

/**
 * 安静会话 (#2145, 处理后读): 网关自己的 run.started 带着会话, 这一条没对上转发, 会话也不是桥接会话 (没过期的接入目标指着它, 也没有群记着它),
 * 它的 run.started 进主 Hub 什么都不做; 给 Worker 一段时限, 同会话的 run.started 在 Worker 当场回 200。别的种类, 对上转发的, 认不出会话的给 null。
 */
export function hookQuiet(core: Core, gateway: string, body: Body | null, now = Date.now()): HookQuiet | null {
  const accountId = str(body?.accountId), projectId = str(body?.projectId), replyTo = str(body?.replyTo);
  const hub = hubOf(core), store = core.ctx?.store;
  const uid = hub && store && accountId && projectId && str(body?.type) === CLOUD_AGENT_RUN_STARTED && str(body?.via) !== "hxoad" ? hub.ownerOf(gateway) : null;
  if (!uid || !store || (replyTo && (store.bridgeByMid(gateway, replyTo) || store.bridgeByMid(gateway, bareId(replyTo))))) return null;
  const mine = store.grants(uid).filter((g) => g.target?.gateway === gateway && g.expires > now);
  if (mine.some((g) => g.target?.projectId === projectId)) return null;
  const ids = new Set(mine.map((g) => g.id));
  if (store.sql.exec<{ gid: string }>("SELECT gid FROM ctx_session WHERE account = ? AND project = ?", accountId, projectId).toArray().some((r) => ids.has(r.gid))) return null;
  return { accountId, projectId, until: now + HOOK_QUIET_MS };
}

/** 这次回调所在会话的取会话地址 (#23241): 网关自己的回调带着 accountId / projectId 时给 Worker 记下, 同会话下一次回调由它先取; 认不出会话或接入不在给 null。 */
export async function hookFetchOf(core: Core, gateway: string, body: Body | null): Promise<HookFetch | null> {
  const accountId = str(body?.accountId), projectId = str(body?.projectId);
  const hub = hubOf(core);
  const uid = hub && accountId && projectId && str(body?.via) !== "hxoad" ? hub.ownerOf(gateway) : null;
  const d = uid ? await hub!.of(uid).direct(gateway).catch(() => null) : null;
  if (!d) return null;
  const url = `${d.base}${PREFIX}/accounts/${encodeURIComponent(accountId)}/projects/${encodeURIComponent(projectId)}/messages?limit=${CLOUD_AGENT_MESSAGE_LIMIT}`;
  return { accountId, projectId, f: { url, token: d.token, ms: HOOK_FETCH_MS } };
}

/** Worker 包过的回调 (#23241): 正文是 {raw, hits}, raw 是网关原文 (验签按它), hits 是 Worker 先取回的会话; 形状不对当没包。 */
function unwrap(text: string): { raw: string; hits: GwHit[] } | null {
  try {
    const v = JSON.parse(text) as { raw?: unknown };
    return typeof v?.raw === "string" ? { raw: v.raw, hits: parseGwHits(v) } : null;
  } catch {
    return null;
  }
}

/**
 * POST cloud-agent/hook/{id} 的出口 (#1882): 入口名加回调种类后缀; Worker 问了 (请求头 "1") 且处理成功时, 回包头告知这一回合在哪台 hxoad 盯。
 * Worker 包了先取的会话 (#23241) 就在它的作用域里处理 (取会话按地址重放, DO 不陪等网关), 处理完作废; Worker 要会话地址时回包头给它。
 * 请求体在这里读一次, 原样交给 handleCloudAgentHook。
 */
export async function hookRoute(core: Core, req: Request, gateway: string, run: (req: Request) => Promise<Response>): Promise<Response> {
  const text = await req.text();
  const wrapped = req.headers.get(HEADER_HOOK_HITS) === ON ? unwrap(text) : null;
  const raw = wrapped?.raw ?? text;
  const body = parseHookBody(raw);
  const kind = hookKind(core, gateway, body);
  // 带着 Worker 先取的会话进来的另标 "先取" (#23241), 量首条有多少不陪等网关
  const tag = kind && wrapped?.hits.length ? `${kind} · 先取` : kind;
  if (tag && core.meter) core.meter.relabel(`${core.meter.current()} · ${tag}`);
  const go = () => run(new Request(req.url, { method: req.method, headers: req.headers, body: raw }));
  const res = wrapped?.hits.length ? await withGwHits(wrapped.hits, () => go().finally(gwHitsDone)) : await go();
  if (req.headers.get(CLOUD_AGENT_HOOK_VPS_HEADER) !== ON || !res.ok || !body || str(body.via) === "hxoad") return res;
  const vps = hookVps(core, gateway, str(body.replyTo));
  const fetch = req.headers.get(HEADER_HOOK_FETCH) === ON ? await hookFetchOf(core, gateway, body) : null;
  const quiet = hookQuiet(core, gateway, body);
  if (!vps && !fetch && !quiet) return res;
  const out = new Response(res.body, res);
  if (vps) out.headers.set(CLOUD_AGENT_HOOK_VPS_HEADER, JSON.stringify(vps));
  if (fetch) out.headers.set(HEADER_HOOK_FETCH, JSON.stringify(fetch));
  if (quiet) out.headers.set(HEADER_HOOK_QUIET, JSON.stringify(quiet));
  return out;
}

import { FLOW_NAME_MAX, FLOW_QUERY_CHANNEL, FLOW_RUNS_SHOWN, FLOW_RUN_ACTS, PATH_FLOW, PATH_FLOWS, PATH_FLOW_RUN_ACT, PATH_FLOW_START, defaultFlowGraph, flowSpec, flowTriggerNode, parseFlowGraph, type Flow, type FlowItem, type FlowResp, type FlowsResp } from "@hx-aioa/protocol";
import { canRead } from "../api-chats";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, GET, POST, PUT } from "../constants";
import { type ReqCtx, type Route, ROOM, route } from "../core";
import { ApiFail, json } from "../http";
import { bad, body, idParam, isIn, uidOf } from "../projects/access";
import { ERR_FLOW_GONE, ERR_FLOW_NAME, ERR_FLOW_OFF, ERR_FLOW_OWNER, ERR_FLOW_RUN_GONE, ERR_FLOW_RUN_STATE, ERR_FLOW_STORE, flowNoteStopped } from "./constants";
import type { FlowStore } from "./flow-store";
import { answerConfirm, nodeKinds } from "./flow-points";
import { continueFlow, flowProblem, startFlow, stopFlow } from "./flow-run";

// 用户工作流 (#819) 的接口: 只有创建者改 (保存, 开关, 删除, 运行, 停止, 继续), 看得到那个群的人能看; 页面打开时取一次, 不轮询
const gone = (t = ERR_FLOW_GONE) => new ApiFail(404, CODE_NOT_FOUND, t);
const conflict = (t: string) => new ApiFail(409, CODE_CONFLICT, t);
const flowId = () => `fl_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

function storeOf(c: ReqCtx): FlowStore {
  if (!c.core.flows) throw conflict(ERR_FLOW_STORE);
  return c.core.flows;
}

function nameArg(v: unknown): string {
  const name = typeof v === "string" ? v.trim() : "";
  if (!name || name.length > FLOW_NAME_MAX) throw bad(ERR_FLOW_NAME);
  return name;
}

async function itemOf(store: FlowStore, f: Flow, uid: string): Promise<FlowItem> {
  const t = flowTriggerNode(f.graph);
  const s = t ? flowSpec(t) : null;
  const last = (await store.runs(f.id, 1))[0];
  return { ...f, trigger: s?.kind === "trigger" ? s.mode : "manual", ...(s?.kind === "trigger" && s.mode === "keyword" ? { keyword: s.keyword } : {}), canEdit: f.owner === uid, ...(last ? { last: { id: last.id, state: last.state, at: last.at, ...(last.end ? { end: last.end } : {}) } } : {}) };
}

/** 看得到: 创建者, 或读得到它所在群的人; 看不到按不存在答。 */
async function seen(c: ReqCtx): Promise<{ store: FlowStore; flow: Flow; uid: string }> {
  const store = storeOf(c);
  const uid = uidOf(c);
  const flow = await store.flow(idParam(c));
  if (!flow || (flow.owner !== uid && !canRead(c.core, c.who, flow.channel))) throw gone();
  return { store, flow, uid };
}

async function owned(c: ReqCtx): Promise<{ store: FlowStore; flow: Flow; uid: string }> {
  const x = await seen(c);
  if (x.flow.owner !== x.uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FLOW_OWNER);
  return x;
}

async function list(c: ReqCtx): Promise<Response> {
  const store = storeOf(c);
  const uid = uidOf(c);
  const channel = c.url.searchParams.get(FLOW_QUERY_CHANNEL);
  if (channel && !canRead(c.core, c.who, channel)) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FLOW_GONE);
  const flows = await (channel ? store.inChannel(channel) : store.ownedBy(uid));
  return json({ flows: await Promise.all(flows.map((f) => itemOf(store, f, uid))) } satisfies FlowsResp);
}

async function create(c: ReqCtx): Promise<Response> {
  const store = storeOf(c);
  const uid = uidOf(c);
  const b = await body(c);
  const name = nameArg(b.name);
  const channel = typeof b.channel === "string" ? b.channel : "";
  if (!channel || !canRead(c.core, c.who, channel)) throw bad("选一个你在的群");
  const now = Date.now();
  const flow: Flow = { id: flowId(), name, channel, owner: uid, enabled: true, graph: defaultFlowGraph(), created: now, updated: now };
  await store.save(flow);
  return json({ flow: await itemOf(store, flow, uid), runs: [] } satisfies FlowResp);
}

async function read(c: ReqCtx): Promise<Response> {
  const { store, flow, uid } = await seen(c);
  const { kinds } = await nodeKinds(c.core, { uid, channel: flow.channel });
  const [item, runs] = await Promise.all([itemOf(store, flow, uid), store.runs(flow.id, FLOW_RUNS_SHOWN)]);
  return json({ flow: item, runs, kinds } satisfies FlowResp);
}

async function save(c: ReqCtx): Promise<Response> {
  const { store, flow, uid } = await owned(c);
  const b = await body(c);
  const next: Flow = { ...flow, updated: Date.now() };
  if ("name" in b) next.name = nameArg(b.name);
  if ("enabled" in b) {
    if (typeof b.enabled !== "boolean") throw bad("enabled 要是布尔值");
    next.enabled = b.enabled;
  }
  if ("graph" in b) {
    const g = parseFlowGraph(b.graph);
    if (typeof g === "string") throw bad(g);
    next.graph = g;
  }
  await store.save(next);
  const [item, runs] = await Promise.all([itemOf(store, next, uid), store.runs(next.id, FLOW_RUNS_SHOWN)]);
  return json({ flow: item, runs } satisfies FlowResp);
}

async function remove(c: ReqCtx): Promise<Response> {
  const { store, flow } = await owned(c);
  await store.remove(flow.id);
  return json({ ok: true });
}

async function start(c: ReqCtx): Promise<Response> {
  const { flow, uid } = await owned(c);
  if (!flow.enabled) throw conflict(ERR_FLOW_OFF);
  const problem = await flowProblem(c.core, flow);
  if (problem) throw conflict(problem);
  const b = await body(c).catch(() => ({}) as Record<string, unknown>);
  const text = typeof b.text === "string" ? b.text : "";
  const out = await startFlow(c.core, { flow, trigger: { mode: "manual", text, by: uid }, now: Date.now() });
  if (!out.run) throw conflict(out.error ?? ERR_FLOW_RUN_STATE);
  return json({ run: out.run });
}

async function act(c: ReqCtx): Promise<Response> {
  const store = storeOf(c);
  const uid = uidOf(c);
  const r = await store.run(idParam(c));
  const what = c.params[1];
  const flow = r && (await store.flow(r.flow));
  if (!r || !flow || (flow.owner !== uid && !canRead(c.core, c.who, flow.channel))) throw gone(ERR_FLOW_RUN_GONE);
  if (!isIn(FLOW_RUN_ACTS, what)) throw gone(ERR_FLOW_RUN_GONE);
  const ok = await answerConfirm(c.core, { run: r, flow, by: uid, act: what });
  if (!ok.allowed) throw new ApiFail(403, CODE_FORBIDDEN, ok.reason ?? ERR_FLOW_OWNER);
  const u = c.core.users.get(uid);
  const out = what === "stop" ? await stopFlow(c.core, r, flow, uid, flowNoteStopped(u ? u.display || u.name : uid)) : r.state === "waiting" ? await continueFlow(c.core, r, flow, uid) : null;
  if (!out) throw conflict(ERR_FLOW_RUN_STATE);
  return json({ run: out });
}

export const FLOW_ROUTES: Route[] = [route(GET, PATH_FLOWS, ROOM, list), route(POST, PATH_FLOWS, ROOM, create), route(GET, PATH_FLOW, ROOM, read), route(PUT, PATH_FLOW, ROOM, save), route(DELETE, PATH_FLOW, ROOM, remove), route(POST, PATH_FLOW_START, ROOM, start), route(POST, PATH_FLOW_RUN_ACT, ROOM, act)];

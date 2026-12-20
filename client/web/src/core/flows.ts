import { FLOW_QUERY_CHANNEL, PATH_FLOW, PATH_FLOWS, PATH_FLOW_RUN_ACT, PATH_FLOW_START, type FlowGraph, type FlowResp, type FlowRun, type FlowRunAct, type FlowsResp } from "@hx-aioa/protocol";
import { api, fill } from "./auth";

// 用户工作流 (#819) 的接口: 页面打开时取一次, 改了重取, 不轮询; 权限只认服务端下发的 canEdit
const send = (body: unknown) => ({ body: JSON.stringify(body) });

export const listFlows = (channel?: string) => api<FlowsResp>(channel ? `${PATH_FLOWS}?${FLOW_QUERY_CHANNEL}=${encodeURIComponent(channel)}` : PATH_FLOWS).then((r) => r.flows);
export const createFlow = (name: string, channel: string) => api<FlowResp>(PATH_FLOWS, { method: "POST", ...send({ name, channel }) });
export const readFlow = (id: string) => api<FlowResp>(fill(PATH_FLOW, id));
export const saveFlow = (id: string, patch: { name?: string; enabled?: boolean; graph?: FlowGraph }) => api<FlowResp>(fill(PATH_FLOW, id), { method: "PUT", ...send(patch) });
export const deleteFlow = (id: string) => api<{ ok: boolean }>(fill(PATH_FLOW, id), { method: "DELETE" });
export const startFlow = (id: string, text = "") => api<{ run: FlowRun }>(fill(PATH_FLOW_START, id), { method: "POST", ...send({ text }) }).then((r) => r.run);
export const actRun = (run: string, act: FlowRunAct) => api<{ run: FlowRun }>(fill(PATH_FLOW_RUN_ACT, run, act), { method: "POST" }).then((r) => r.run);

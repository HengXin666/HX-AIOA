import { type CtxScope, type EventInput, type Topic } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import type { Principal } from "../src/core";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { ApiFail } from "../src/http";
import { Pipeline } from "../src/pipeline";
import { TOPIC_ROUTES } from "../src/topic/api";
import { BASE, OWNER_UID, call, chatCore } from "./chat-core";

// 议题单测共用 (#830 #844): 两个群, 按人发消息, 人用的议题接口, 发外接令牌并用它调 /ctx/*
export const G = "1001";
export const OTHER = "1002";
export const STRANGER = "u_out";
export const MIN = 60_000;
export const T0 = 1_700_000_000_000;

export function setup() {
  const t = chatCore([STRANGER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const config = { rules: async () => [], settings: async () => ({}), tz: async () => "Asia/Shanghai" };
  const pipeline = new Pipeline({} as never, {} as never, t.store, config as never, {} as never, t.core.sockets, {} as never);
  pipeline.onSaved = (ev) => ctx.onSaved(ev);
  Object.assign(t.core, { ctx, config, pipeline });
  for (const ch of [G, OTHER]) t.chats.patchChat(ch, { title: `群${ch}` });
  const post = async (text: string, x: { ts?: number; topic?: number; mentions?: string[]; channel?: string; from?: { id: string; name: string; type: string; by?: string } } = {}) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: x.channel ?? G, ...(x.ts ? { ts: x.ts } : {}), ...(x.topic ? { topic: x.topic } : {}), ...(x.mentions ? { mentions: x.mentions } : {}) });
    const f = x.from ?? { id: `user:${OWNER_UID}`, name: "主人", type: "user", by: OWNER_UID };
    return pipeline.fromInput(input, { source: { id: f.id, name: f.name, type: f.type }, ...(f.by ? { by: f.by } : {}) } as never);
  };
  const api = async (who: Principal, method: string, path: string, body?: unknown) => {
    try {
      return await call(t.core, TOPIC_ROUTES, who, method, path, body);
    } catch (e) {
      if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message } as Record<string, unknown> };
      throw e;
    }
  };
  const grant = async (scope: CtxScope, perms: ("read" | "listen" | "send")[] = ["read", "listen", "send"]) => {
    const r = await ctx.store.issue(OWNER_UID, { kind: "local", name: "助手", scope, perms, ttlMs: 86_400_000 });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    const req = async (method: string, path: string, body?: unknown) => {
      const url = new URL(`${BASE}/api/v1/ctx${path}${path.includes("?") ? "&" : "?"}format=json`);
      const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${r.token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
      return { status: res.status, body: (await res.json()) as Record<string, any> };
    };
    return { id: r.grant.id, req };
  };
  const cards = (id: number) => t.store.groupBefore(G, Number.MAX_SAFE_INTEGER, 500).filter((e) => e.kind === "event" && e.data.topic?.id === id);
  return { ...t, ctx, post, api, grant, cards };
}

export const topicOf = (r: { body: Record<string, unknown> }) => r.body.topic as Topic;

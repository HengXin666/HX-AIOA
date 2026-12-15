import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type CloudMessage, type CtxGrantTarget, type EventInput, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { fireBridge, watchBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WatchStore } from "../src/cloud-agent/watch";
import { CtxService } from "../src/ctx/service";
import { fileOf, FileStore } from "../src/files/store";
import { legacyText } from "../src/legacy";
import { OWNER_UID, chatCore } from "./chat-core";

// #696: 桥接回复里的图片 / 文件存成群文件, 以 Agent 身份发成与人发图片同结构的消息; 取不到或超限才留 "[图片] 名字"
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const BASE = "https://cloud.test";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const MB = 1024 * 1024;
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const tick = () => new Promise((r) => setTimeout(r, 20));

type Upstream = Record<string, { status: number; type?: string; size?: number; len?: number }>;

async function setup(upstream: Upstream) {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const objs = new Map<string, Uint8Array>();
  const bucket = {
    put: async (id: string, body: Uint8Array) => (objs.set(id, body), { size: body.byteLength }),
    get: async (id: string) => (objs.has(id) ? { arrayBuffer: async () => objs.get(id)!.slice().buffer } : null),
  };
  const files = new FileStore(t.sql, bucket as never, undefined);
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: "m1" }) };
  Object.assign(t.core, { ctx, files, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
  ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: TARGET });
  ctx.store.join(ctx.store.grant(r.grant.id)!);
  const hark = r.grant.id;
  const input = messageInput({ text: "@Hark 出个布局图" }) as EventInput;
  Object.assign(input, { channel: G1, mentions: [ctxMention(hark)] });
  await t.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, ROUTE_ROOM);
  await tick();
  // 上游附件接口: ref -> 状态, 类型, 实际字节数, 报的长度
  const fetched: string[] = [];
  const svc = {
    direct: async () => ({ base: BASE, token: "tk" }),
    fetch: async (url: string) => {
      const ref = new URL(url).searchParams.get("ref") ?? "";
      fetched.push(ref);
      const u = upstream[ref] ?? { status: 404 };
      const body = u.status === 200 ? new Uint8Array(u.size ?? 4).fill(7) : null;
      const headers: Record<string, string> = { "content-type": u.type ?? "image/png" };
      if (u.len !== undefined || body) headers["content-length"] = String(u.len ?? body!.byteLength);
      return new Response(body, { status: u.status, headers });
    },
  };
  const msgs: CloudMessage[] = [];
  const add = (id: string, role: "user" | "assistant", raw: Record<string, unknown>) => msgs.push(normalizeMessage({ id, role, createdAt: msgs.length + 1, ...raw }, { gateway: "gw", base: BASE, accountId: "acc" }));
  const store = new WatchStore<BridgeWatch>(t.sql, "p_bridge");
  const pctx = { core: () => t.core, timers: { set: async () => undefined, clear: async () => undefined } } as never;
  add("m1", "user", { text: "转发" });
  add("r1", "assistant", { text: "先画一下" });
  await ctx.bridged("gw", "m1", "先画一下", true);
  const t0 = Date.now();
  await watchBridge(store, pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", cur: "r1", seen: t0 }, t0);
  const fire = () => fireBridge(() => ({ ...svc, messages: async () => msgs }) as never, store, pctx, t0 + 15_000);
  const mine = () => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${hark}`);
  return { add, fire, mine, files, objs, fetched, store, pctx, t0 };
}

const pic = (ref: string, name: string) => ({ kind: "image", path: ref, name, mimeType: "image/png" });

test("回复里的图片 (#696): 存成本群文件, 以 Agent 身份发成与人发图片同结构的消息 (data.file + [文件] 名字), 不再只有 [图片] 占位; 同一附件只存一次", async () => {
  const k = await setup({ "harkatt://a/layout-v4.png": { status: 200, size: 5 } });
  k.add("r2", "assistant", { text: "画好了", media: [pic("harkatt://a/layout-v4.png", "layout-v4.png"), pic("harkatt://a/layout-v4.png", "layout-v4.png")] });
  k.add("r3", "assistant", { media: [pic("harkatt://a/layout-v4.png", "layout-v4.png")] });
  await k.fire();
  const all = k.mine();
  assert.deepEqual(all.map(legacyText), ["先画一下\n\n画好了", "[文件] layout-v4.png", "[文件] layout-v4.png"], "正文接成一条, 图片各成一条, 只有图片的那条不再发占位文字");
  const f = fileOf(all[1])!;
  assert.equal(f.name, "layout-v4.png", "名字保留成文件名");
  assert.equal(f.mime, "image/png");
  assert.equal(f.size, 5);
  assert.deepEqual(await k.files.bytes(f.id), new Uint8Array(5).fill(7), "字节经代理取回存进 AIOA 文件");
  assert.equal(k.files.row(f.id)!.grp, G1, "存在本群, 进群相册");
  assert.equal(fileOf(all[2])!.id, f.id, "后一条消息里同一附件复用已存的文件");
  assert.equal(k.objs.size, 1, "同一附件只存一次");
  assert.deepEqual(k.fetched, ["harkatt://a/layout-v4.png"], "也只取一次");
  assert.ok(!all.some((e) => legacyText(e).startsWith("[图片]")), "没有 [图片] 占位");
});

test("回复里的图片 (#696): 超过 10 MB 不存, 留 [图片] 名字 占位", async () => {
  const k = await setup({ "harkatt://a/big.png": { status: 200, size: 4, len: 10 * MB + 1 } });
  k.add("r2", "assistant", { media: [pic("harkatt://a/big.png", "big.png")] });
  await k.fire();
  assert.deepEqual(k.mine().map(legacyText), ["先画一下\n\n[图片] big.png"]);
  assert.equal(fileOf(k.mine()[0]), undefined);
  assert.equal(k.objs.size, 0);
});

test("回复里的附件 (#696): 取不到 (上游 404) 或类型不允许的留占位, 能取的照常成文件消息", async () => {
  const k = await setup({ "harkatt://a/r.pdf": { status: 200, type: "application/pdf", size: 3 }, "harkatt://a/x.html": { status: 200, type: "text/html", size: 3 } });
  k.add("r2", "assistant", { text: "见附件", media: [pic("harkatt://a/gone.png", "gone.png"), { kind: "file", path: "harkatt://a/r.pdf", name: "r.pdf", mimeType: "application/pdf" }, { kind: "file", path: "harkatt://a/x.html", name: "x.html" }] });
  await k.fire();
  const all = k.mine();
  assert.deepEqual(all.map(legacyText), ["先画一下\n\n见附件\n[图片] gone.png\n[文件] x.html", "[文件] r.pdf"]);
  assert.equal(fileOf(all[1])!.mime, "application/pdf", "文件成可下载的文件消息");
});

test("首段带图: 回调只发正文不取字节 (网关回调 10 秒就断), 附件随盯梢 1 秒后存成群文件发出, 不重复", async () => {
  const k = await setup({ "harkatt://a/p.png": { status: 200, size: 3 } });
  const media = normalizeMessage({ id: "x", media: [pic("harkatt://a/p.png", "p.png")] }, { gateway: "gw", base: BASE, accountId: "acc" }).media!;
  await watchBridge(k.store, k.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", cur: "r1", seen: k.t0, media }, k.t0);
  assert.equal(k.store.list()[0]!.next, k.t0 + 1000, "带附件第一次 1 秒后就取");
  assert.deepEqual(k.fetched, [], "登记时不取字节");
  await k.fire();
  assert.deepEqual(k.fetched, ["harkatt://a/p.png"]);
  assert.deepEqual(k.mine().map(legacyText), ["先画一下", "[文件] p.png"], "正文之后图片成群文件消息");
  assert.deepEqual(k.store.list()[0]?.media ?? [], [], "发过就清掉");
});

test("回复正文里的 Markdown 图片 (Agent 贴链接而不是 media): 抽成附件, 正文删掉图片语法, 同名文字不动", () => {
  const m = normalizeMessage({ id: "r", role: "assistant", text: "看 A 图\n\n![布局 A](harkatt://a/A.png)\n\n![](https://cdn.test/b.png \"b\")\n\n完" }, { gateway: "gw", base: BASE, accountId: "acc" });
  assert.equal(m.text, "看 A 图\n\n完");
  assert.deepEqual(m.media?.map((x) => [x.kind, x.name, x.url?.startsWith("https://cdn.test/") || x.url?.includes("ref=harkatt")]), [["image", "布局 A", true], ["image", "b.png", true]]);
  assert.equal(normalizeMessage({ id: "s", role: "assistant", text: "[链接](https://x.test) 与 ![本地](a.png)" }).media, undefined, "普通链接与相对路径不当附件");
});

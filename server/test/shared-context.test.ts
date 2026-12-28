import assert from "node:assert/strict";
import { test } from "node:test";
import { contextCompose, contextDiff, contextSections, contextSkillName, inheritCompose, inheritLockedFor, renderCtxPacket, type ContextSkillBundle, type ContextView, type CtxMsg } from "@hx-aioa/protocol";
import { CONTEXT_ROUTES } from "../src/context/api";
import { sharedForward, stampOf } from "../src/context/service";
import { DEFAULT_BOOK, say } from "../src/prompts/book";
import type { Core, Principal } from "../src/core";
import { FileStore } from "../src/files/store";
import { ApiFail } from "../src/http";
import { call, chatCore, memberWho, ownerWho } from "./chat-core";

// 共享上下文 (#2127): 群层保存留修订, 没变不写, 远层锁定的节下层只读, 回执记版本与方式, 落后的算进影响
const CH = "规章群";
const PATH = `/api/v1/chats/${encodeURIComponent(CH)}/context`;

function fakeBucket(): R2Bucket {
  const m = new Map<string, string>();
  return {
    put: async (k: string, body: string) => (m.set(k, body), { size: body.length }),
    get: async (k: string) => (m.has(k) ? { text: async () => m.get(k)!, arrayBuffer: async () => new TextEncoder().encode(m.get(k)!).buffer } : null),
    delete: async (k: string) => void m.delete(k),
  } as unknown as R2Bucket;
}

function room() {
  const t = chatCore(["u_mem", "u_out"]);
  t.rooms.add(CH, "u_mem", "member");
  t.chats.replaceChat({ channel: CH, updated: 1, agents: [{ keyId: "k1", name: "巡群小助" }] } as never);
  const files = new FileStore(t.sql, fakeBucket(), undefined);
  Object.assign(t.core, { files, config: { settings: async () => ({}) }, ctx: { ...(t.core as { ctx?: object }).ctx, store: { live: () => [] } } });
  return t;
}

async function req(core: Core, w: Principal, method: string, p: string, body?: unknown) {
  try {
    return await call(core, CONTEXT_ROUTES, w, method, p, body);
  } catch (e) {
    if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message } as Record<string, unknown> };
    throw e;
  }
}

test("分节与合成: 近的层覆盖远的层, 远层锁定的节下层只读", () => {
  assert.deepEqual(contextSections("导语\n## 能做\n- 读\n## 交付 (锁定)\n- PR").map((s) => [s.key, s.locked]), [["", false], ["能做", false], ["交付", true]]);
  const r = contextCompose([
    { level: "project", rev: 1, text: "## 交付 (锁定)\n- 带 PR 链接\n## 能做\n- 读代码" },
    { level: "room", rev: 2, text: "## 能做\n- 改前端\n## 交付\n- 随便" },
  ]);
  assert.match(r.text, /带 PR 链接/);
  assert.match(r.text, /改前端/);
  assert.doesNotMatch(r.text, /随便/);
  assert.deepEqual(r.sections.find((s) => s.key === "交付")?.blocked, ["room"]);
  const layers = [{ level: "domain" as const, rev: 1, entries: [{ key: "a", value: 1, locked: true }] }];
  assert.deepEqual([...inheritLockedFor(layers, "room", ["a", "b"])], [["a", "domain"]]);
  assert.equal(inheritCompose(layers)[0]?.level, "domain");
  assert.deepEqual(contextDiff("a\nb\n", "a\nc\n"), { added: ["c"], removed: ["b"] });
});

test("群成员保存群层: 修订一行带理由与增删行, 没变不写, 不在群里的 404", async () => {
  const t = room();
  const v0 = (await req(t.core, ownerWho, "GET", PATH)).body as unknown as ContextView;
  assert.equal(v0.rev, 0);
  assert.equal(v0.sha, "");
  assert.deepEqual(v0.layers.map((l) => [l.level, l.editable]), [["room", true]]);
  const noReason = await req(t.core, memberWho("u_mem"), "PUT", PATH, { level: "room", text: "## 能做\n- 读" });
  assert.equal(noReason.status, 400);
  const s1 = await req(t.core, memberWho("u_mem"), "PUT", PATH, { level: "room", text: "## 能做\n- 读\n- 写", reason: "首版" });
  assert.equal(s1.status, 200, JSON.stringify(s1.body));
  assert.equal(s1.body.changed, true);
  const view = s1.body.view as ContextView;
  assert.equal(view.rev, 1);
  assert.ok(view.sha);
  assert.equal(view.history[0]?.reason, "首版");
  assert.equal(view.history[0]?.added, 3);
  assert.deepEqual(view.last?.lines.added, ["## 能做", "- 读", "- 写"]);
  assert.match(view.text, /## 能做/);
  const same = await req(t.core, ownerWho, "PUT", PATH, { level: "room", text: "## 能做\n- 读\n- 写\n", reason: "再存" });
  assert.equal(same.body.changed, false);
  const s2 = await req(t.core, ownerWho, "PUT", PATH, { level: "room", text: "## 能做\n- 读\n- 部署", reason: "换一条" });
  const v2 = s2.body.view as ContextView;
  assert.equal(v2.rev, 2);
  assert.deepEqual(v2.last?.lines, { added: ["- 部署"], removed: ["- 写"] });
  const out = await req(t.core, memberWho("u_out"), "GET", PATH);
  assert.equal(out.status, 404);
  const proj = await req(t.core, memberWho("u_mem"), "PUT", PATH, { level: "project", text: "x", reason: "y" });
  assert.equal(proj.status, 400, "不在项目里的群没有项目层");
});

test("回执: 记版本与方式, 同版同方式不重写; 落后与已装算进影响", async () => {
  const t = room();
  const s1 = await req(t.core, ownerWho, "PUT", PATH, { level: "room", text: "## 能做\n- 读", reason: "首版" });
  const v1 = s1.body.view as ContextView;
  assert.deepEqual(v1.impact, { agents: 1, acked: 0, behind: 1 });
  const key: Principal = { owner: false, key: { id: "k1", userId: "", name: "巡群小助", scopes: ["events:read"], channels: [CH] } as never };
  const a1 = await req(t.core, key, "POST", `${PATH}/ack`, { rev: v1.rev, sha: v1.sha, mode: "full" });
  assert.deepEqual(a1.body, { ok: true, current: true, changed: true });
  const a2 = await req(t.core, key, "POST", `${PATH}/ack`, { rev: v1.rev, sha: v1.sha, mode: "full" });
  assert.equal(a2.body.changed, false);
  const v = (await req(t.core, ownerWho, "GET", PATH)).body as unknown as ContextView;
  assert.deepEqual(v.impact, { agents: 1, acked: 1, behind: 0 });
  assert.deepEqual(v.acks.map((a) => [a.who, a.mode, a.current]), [["key:k1", "full", true]]);
  const s2 = await req(t.core, ownerWho, "PUT", PATH, { level: "room", text: "## 能做\n- 写", reason: "改了" });
  assert.deepEqual((s2.body.view as ContextView).impact, { agents: 1, acked: 0, behind: 1 });
});

test("触发包戳 (#2172): 没写过没有戳; 写过后戳与生效版一致, 文本包首部带装载命令", async () => {
  const t = room();
  assert.equal(stampOf(t.core, CH), null);
  const v = (await req(t.core, ownerWho, "PUT", PATH, { level: "room", text: "## 能做\n- 读", reason: "首版" })).body.view as ContextView;
  const shared = stampOf(t.core, CH);
  assert.deepEqual(shared, { rev: v.rev, sha: v.sha });
  const trigger = { seq: 5, ts: 1, room: CH, from: "u_mem", name: "成员", kind: "text", text: "@我 做 #1" } as unknown as CtxMsg;
  const text = renderCtxPacket({ trigger, chain: [], context: [], cursor: 5, shared: shared! });
  assert.equal(text.split("\n")[1], `shared=v${v.rev}.${v.sha} 本群有共享上下文 (约束规章), 动手前装载: hxaioa ctx context ${CH}`);
  assert.doesNotMatch(renderCtxPacket({ trigger, chain: [], context: [], cursor: 5 }), /shared=/);
});

test("网关转发戳 (#2172 补网关): 写过共享上下文时转发正文带 shared= 行, 没写过为空", async () => {
  const t = room();
  const vars = { from: "成员", room: CH, text: "帮看下这个报错" };
  assert.equal(sharedForward(t.core, CH), "");
  assert.doesNotMatch(say(DEFAULT_BOOK, "agent-mention-forward", { ...vars, shared: sharedForward(t.core, CH) }), /shared=/);
  const v = (await req(t.core, ownerWho, "PUT", PATH, { level: "room", text: "## 能做\n- 读", reason: "首版" })).body.view as ContextView;
  const line = `shared=v${v.rev}.${v.sha} 本群有共享上下文 (约束规章), 动手前装载: hxaioa ctx context ${CH}`;
  assert.equal(sharedForward(t.core, CH), line);
  const text = say(DEFAULT_BOOK, "agent-mention-forward", { ...vars, shared: line });
  assert.equal(text.split("\n")[1], line);
  assert.match(text, /帮看下这个报错/);
  const dispatch = say(DEFAULT_BOOK, "agent-dispatch", { name: "Hark", issue: "25768", note: "做 #25768", shared: line });
  assert.ok(dispatch.split("\n").includes(line), "派活正文也带同一行");
});

test("导出 skill 包 (#2191): 没写过只有说明, 写过带 frontmatter 与每节出处, 同一版导出逐字节相同", async () => {
  const t = room();
  const SKILL = `${PATH}/skill`;
  const empty = (await req(t.core, ownerWho, "GET", SKILL)).body as unknown as ContextSkillBundle;
  assert.equal(empty.sha, "");
  assert.match(empty.files[0]!.text, /还没有共享上下文/);
  await req(t.core, memberWho("u_mem"), "PUT", PATH, { level: "room", text: "## 不能做 (锁定)\n- 直推主分支", reason: "首版" });
  const a = (await req(t.core, memberWho("u_mem"), "GET", SKILL)).body as unknown as ContextSkillBundle;
  const b = (await req(t.core, ownerWho, "GET", SKILL)).body as unknown as ContextSkillBundle;
  assert.deepEqual(a, b);
  assert.equal(a.name, contextSkillName(CH));
  assert.match(a.name, /^aioa-ctx-[0-9a-f]{8}$/);
  assert.deepEqual(a.files.map((f) => f.path), ["SKILL.md", "manifest.json"]);
  assert.match(a.files[0]!.text, /^---\nname: aioa-ctx-/);
  assert.match(a.files[0]!.text, /- 直推主分支/);
  const m = JSON.parse(a.files[1]!.text);
  assert.equal(m.rev, 1);
  assert.deepEqual(m.sections, [{ title: "不能做 (锁定)", level: "room", rev: 1, locked: true }]);
  assert.equal((await req(t.core, memberWho("u_out"), "GET", `/api/v1/chats/${encodeURIComponent(CH)}/context/skill`)).status, 404);
  assert.equal(contextSkillName("100008"), "aioa-ctx-100008");
});

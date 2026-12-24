import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CTX_WORKSPACES, type CtxGrantIssued, type CtxProvisioned } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { BASE as HUB } from "./chat-core";
import { timing } from "../src/hxoa/logical";
import { BINDS, LOCAL, SPACES, VPS, setup } from "./hxoa-logical-setup";

// #1212 线上重跑第二轮: 心跳在别判离线, 不留错映射, check 不超时
async function harness(workspace = true) {
  const spaces = structuredClone(SPACES);
  const t = await setup(spaces, BINDS);
  const resp = await t.req("u_pa", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", name: "PM", scope: { kind: "project", id: "j:a" }, perms: ["read", "provision"], workspace });
  const issued = resp.body as unknown as CtxGrantIssued;
  const post = async (body: unknown) => {
    const url = new URL(HUB + PATH_CTX_WORKSPACES);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${issued.token}` }, body: JSON.stringify(body) }), url);
    return { status: res.status, body: (await res.json()) as CtxProvisioned & { error?: string } };
  };
  const beat = () => t.hub.live.heartbeat(t.conn[LOCAL]!, { type: "heartbeat", at: Date.now(), server: "hxoad/2.30.0", publicUrl: LOCAL, workspaces: spaces[LOCAL]!.map((w) => ({ id: w.id, name: w.name, tokens: 0, online: [] })), lanes: [] }, Date.now());
  return { t, spaces, issued, post, beat };
}

const ok = (r: CtxProvisioned) => Object.fromEntries(r.steps.map((s) => [s.id, s.skipped ? "skip" : s.ok]));
const J = { kind: "project", id: "j:a" } as const;

test("读不到状态但推送心跳在: 照开不判离线; 心跳也没有才 409", async () => {
  const h = await harness();
  h.t.f.stateFail.add(LOCAL);
  h.t.f.stateFail.add(VPS);
  const off = await h.post({ name: "e2e-a", near: "HX-AIOA", project: "j:a" });
  assert.equal(off.status, 409, JSON.stringify(off.body));
  assert.match(off.body.error ?? "", /推送心跳也没有/);
  assert.ok(!h.t.hub.mappings.get(J)!.binds.some((b) => b.name === "e2e-a"), "409 不留映射");
  h.beat();
  const r = await h.post({ name: "e2e-a", near: "HX-AIOA", project: "j:a" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(ok(r.body), { workspace: true, grant: true, mapping: true, github: "skip", login: true }, "五项都配上, 新工作区记进心跳快照当场给登录");
  assert.equal(h.spaces[LOCAL]!.filter((w) => w.name === "e2e-a").length, 1);
  h.beat();
  const again = await h.post({ name: "e2e-a", near: "HX-AIOA", project: "j:a" });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.match(again.body.steps[0]!.note, /^已有/, "心跳报的同名认得出, 不重复建");
  assert.equal(h.spaces[LOCAL]!.filter((w) => w.name === "e2e-a").length, 1);
});

test("不留错映射: 映射里同名但工作区已不在的旧绑定换成这次的; 同仓的另一个在用工作区不重复加", async () => {
  const h = await harness();
  const first = await h.post({ name: "e2e-b", near: "HX-AIOA", repo: "HengXin666/e2e-b", project: "j:a" });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const oldWs = h.t.hub.mappings.get(J)!.binds.find((b) => b.name === "e2e-b")!.ws;
  // 主人清理: 工作区与目录删了, 映射没动
  h.spaces[LOCAL] = h.spaces[LOCAL]!.filter((w) => w.id !== oldWs);
  h.t.f.dirs.delete("/home/hx/e2e-b");
  const r = await h.post({ name: "e2e-b", near: "HX-AIOA", repo: "HengXin666/e2e-b", project: "j:a" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.steps.find((s) => s.id === "mapping")!.note, /换掉 1 个/);
  const binds = h.t.hub.mappings.get(J)!.binds.filter((b) => b.name === "e2e-b");
  assert.equal(binds.length, 1);
  assert.notEqual(binds[0]!.ws, oldWs, "指向新建的工作区");
  assert.ok(h.spaces[LOCAL]!.some((w) => w.id === binds[0]!.ws));
  const check = await h.post({ name: "e2e-b", near: "HX-AIOA", project: "j:a", check: true });
  assert.equal(check.body.steps.find((s) => s.id === "mapping")!.ok, true);
});

test("check: 读不到状态也不抛 409 不等慢机器, 各项回 ✗ 和原因; 不排在正在建库的那次后面", async () => {
  const h = await harness();
  let release!: () => void;
  const gate = new Promise<void>((ok) => (release = ok));
  h.t.f.onMint = () => gate;
  const building = h.post({ name: "e2e-c", near: "HX-AIOA" });
  await new Promise((ok) => setTimeout(ok, 20));
  h.t.f.onMint = null;
  const t0 = Date.now();
  const check = await h.post({ name: "e2e-c", near: "HX-AIOA", check: true });
  assert.equal(check.status, 200, JSON.stringify(check.body));
  assert.ok(Date.now() - t0 < 2000, "check 没排队等建库");
  release();
  assert.equal((await building).status, 200);
  h.t.f.stateFail.add(LOCAL);
  h.t.f.stateFail.add(VPS);
  const down = await h.post({ name: "e2e-c", near: "HX-AIOA", check: true });
  assert.equal(down.status, 200, JSON.stringify(down.body));
  assert.equal(down.body.steps[0]!.ok, false);
  assert.match(down.body.steps[0]!.note, /连不上/);
});

test("一条命令五项全 ✓: 接入时没勾同时接入工作区也给登录; 别的机器读状态慢不拖住开通", async () => {
  const h = await harness(false);
  const real = { ...timing };
  Object.assign(timing, { stateMs: 30, provisionMs: 3000 });
  h.t.f.slow.add(VPS);
  h.t.f.slowMs = 1500;
  try {
    const pre = await h.post({ name: "e2e-d", near: "HX-AIOA", project: "j:a", check: true });
    assert.equal(pre.status, 200);
    const t0 = Date.now();
    const r = await h.post({ name: "e2e-d", near: "HX-AIOA", project: "j:a" });
    const took = Date.now() - t0;
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(ok(r.body), { workspace: true, grant: true, mapping: true, github: "skip", login: true }, JSON.stringify(r.body.steps));
    assert.ok(took < 1000, `只等目标机, 慢的 VPS 不拖 (用了 ${took} ms)`);
    const check = await h.post({ name: "e2e-d", near: "HX-AIOA", project: "j:a", check: true });
    assert.deepEqual(ok(check.body), { workspace: true, grant: true, mapping: true, github: "skip", login: true }, JSON.stringify(check.body.steps));
  } finally {
    Object.assign(timing, real);
  }
});

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PATH_CTX_WORKSPACES, type CtxGrantIssued, type CtxProvisioned } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { timing } from "../src/hxoa/logical";
import { BASE as HUB } from "./chat-core";
import { BINDS, LOCAL, SPACES, VPS, setup } from "./hxoa-logical-setup";

// VPS 一律连不上, 只看本机那台
// #1260: hxoad 的 state 慢 (vps 上 104 个 worker 串行 git 要 12 秒), AIOA 只等 6 秒; 推送心跳还在就不能判离线, 判离线时要说原因
const real = timing.stateMs;
before(() => (timing.stateMs = 20));
after(() => (timing.stateMs = real));

async function harness() {
  const spaces = structuredClone(SPACES);
  const t = await setup(spaces, BINDS);
  const resp = await t.req("u_pa", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", name: "PM", scope: { kind: "project", id: "j:a" }, perms: ["read", "provision"], workspace: true });
  const issued = resp.body as unknown as CtxGrantIssued;
  const post = async (body: unknown) => {
    const url = new URL(HUB + PATH_CTX_WORKSPACES);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${issued.token}` }, body: JSON.stringify(body) }), url);
    return { status: res.status, body: (await res.json()) as CtxProvisioned & { error?: string } };
  };
  const beat = () => t.hub.live.heartbeat(t.conn[LOCAL]!, { type: "heartbeat", at: Date.now(), server: "hxoad/2.30.15", publicUrl: LOCAL, workspaces: spaces[LOCAL]!.map((w) => ({ id: w.id, name: w.name, tokens: 0, online: [] })), lanes: [] }, Date.now());
  return { t, spaces, issued, post, beat };
}

test("state 慢且没心跳: 列表判离线并写出读状态超时; 开通是主动等的, 等到真状态照常开 (#1212)", async () => {
  const h = await harness();
  h.t.f.slow.add(LOCAL);
  h.t.f.down.add(VPS);
  const list = await h.t.list(h.issued.token);
  const aioa = list.body.workspaces.find((w) => w.profile === "hx-aioa")!;
  assert.equal(aioa.pick.online, false, JSON.stringify(list.body));
  assert.match(aioa.note ?? "", /本机: 读状态超过 0\.02 秒没回/);
  const r = await h.post({ name: "HX-CTF", near: "HX-AIOA", project: "j:a" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.steps.every((s) => s.ok), JSON.stringify(r.body.steps));
});

test("机器真连不上: 开通 409, 带连不上的原话", async () => {
  const h = await harness();
  h.t.f.down.add(LOCAL);
  h.t.f.down.add(VPS);
  const r = await h.post({ name: "HX-CTF", near: "HX-AIOA" });
  assert.equal(r.status, 409);
  assert.match(r.body.error ?? "", /连不上/);
});

test("state 慢但推送心跳新鲜: 按在线, 给登录, 开通照常", async () => {
  const h = await harness();
  h.t.f.slow.add(LOCAL);
  h.t.f.down.add(VPS);
  h.beat();
  h.t.directAll(h.issued.grant.id); // #1316: 登录只给直授的项
  const list = await h.t.list(h.issued.token);
  const aioa = list.body.workspaces.find((w) => w.profile === "hx-aioa")!;
  assert.equal(aioa.pick.online, true, JSON.stringify(aioa));
  assert.equal(aioa.pick.host, "本机");
  assert.ok(aioa.login, "能给登录");
  const r = await h.post({ name: "HX-CTF", near: "HX-AIOA", project: "j:a" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.steps.find((s) => s.id === "workspace")!.ok, true);
});

test("hxoad 报错: 离线提示带 hxoa 的原话", async () => {
  const h = await harness();
  h.t.f.stateFail.add(LOCAL);
  h.t.f.down.add(VPS);
  const aioa = (await h.t.list(h.issued.token)).body.workspaces.find((w) => w.profile === "hx-aioa")!;
  assert.match(aioa.note ?? "", /本机: hxoa 500: 忙/);
});

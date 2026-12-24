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

test("重跑换了仓库: origin 改成这次的, 清单 key 与 profile 跟新名字走, 旧绑定换掉, 登录不重复写 HXOA_PROFILE", async () => {
  const h = await harness();
  const first = await h.post({ name: "e2e-y", near: "HX-AIOA", repo: "HengXin666/e2e-x", project: "j:a" });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const ws = h.t.hub.mappings.get(J)!.binds.find((b) => b.name === "e2e-y")!.ws;
  h.spaces[LOCAL]!.find((w) => w.id === ws)!.remotes = [{ name: "origin", url: "https://github.com/HengXin666/e2e-x.git" }];
  const r = await h.post({ name: "e2e-y", near: "HX-AIOA", repo: "HengXin666/e2e-y", project: "j:a" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(h.t.f.execs.at(-1)!.cmd, /set-url origin 'https:\/\/github\.com\/HengXin666\/e2e-y\.git'/);
  assert.match(r.body.steps[0]!.note, /origin 从 github\.com\/hengxin666\/e2e-x 改成 github\.com\/hengxin666\/e2e-y/);
  assert.equal(r.body.key, "github.com/hengxin666/e2e-y");
  const login = r.body.steps.find((s) => s.id === "login")!;
  assert.equal(login.ok, true);
  assert.equal((login.note.match(/HXOA_PROFILE=/g) ?? []).length, 1, login.note);
  assert.match(login.note, /^HXOA_PROFILE=e2e-y /);
  const binds = h.t.hub.mappings.get(J)!.binds.filter((b) => b.ws === ws || b.name === "e2e-y");
  assert.equal(binds.length, 1, JSON.stringify(binds));
  assert.equal(binds[0]!.key, "github.com/hengxin666/e2e-y");
  assert.ok(!h.t.hub.mappings.get(J)!.binds.some((b) => b.key === "github.com/hengxin666/e2e-x"), "旧键的绑定没了");
  assert.deepEqual(h.t.hub.grantWs.rows(h.issued.grant.id).map((x) => x.key), ["github.com/hengxin666/e2e-y"]);
  const list = (await h.t.list(h.issued.token)).body.workspaces.filter((w) => w.name === "e2e-y");
  assert.equal(list.length, 1);
  assert.equal(list[0]!.key, "github.com/hengxin666/e2e-y");
  assert.equal(list[0]!.profile, "e2e-y");
});

test("标记之前建的同名工作区 (#1212 线上 e2e-prov-y): 只靠心跳也去改 origin, 空仓库才改; 同一工作区重复的旧绑定收成一条, profile 跟新名字", async () => {
  const h = await harness();
  assert.equal((await h.post({ name: "e2e-z", near: "HX-AIOA", repo: "HengXin666/e2e-x", project: "j:a" })).status, 200);
  const m0 = h.t.hub.mappings.get(J)!;
  const b0 = m0.binds.find((b) => b.name === "e2e-z")!;
  // 模拟线上: 没有开通标记, 映射里同一工作区先有一条旧名旧键的绑定
  h.t.hub.mappings.unflag("prov:ws:", "");
  h.t.hub.mappings.put({ ...m0, binds: [{ ...b0, name: "e2e-x", key: "github.com/hengxin666/e2e-x" }, ...m0.binds] });
  h.t.f.stateFail.add(LOCAL);
  h.t.f.stateFail.add(VPS);
  h.beat();
  const r = await h.post({ name: "e2e-z", near: "HX-AIOA", repo: "HengXin666/e2e-z", project: "j:a" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.steps[0]!.note, /origin 从 github\.com\/hengxin666\/e2e-x 改成 github\.com\/hengxin666\/e2e-z/);
  assert.match(h.t.f.execs.at(-1)!.cmd, /rev-list --count/, "没标记的带守卫");
  assert.equal(h.spaces[LOCAL]!.find((w) => w.id === b0.ws)!.remotes![0].url, "https://github.com/HengXin666/e2e-z.git");
  const mine = h.t.hub.mappings.get(J)!.binds.filter((b) => b.ws === b0.ws);
  assert.deepEqual(mine.map((b) => [b.name, b.key]), [["e2e-z", "github.com/hengxin666/e2e-z"]]);
  h.t.f.stateFail.clear();
  const list = (await h.t.list(h.issued.token)).body.workspaces.filter((w) => w.pick.ws === b0.ws);
  assert.deepEqual(list.map((w) => [w.key, w.profile]), [["github.com/hengxin666/e2e-z", "e2e-z"]]);
  assert.equal((list[0]!.login!.match(/HXOA_PROFILE=/g) ?? []).length, 1);
});

test("没标记且有多个提交的同名工作区 (真项目): 不改 origin, 如实写出, 不报错", async () => {
  const h = await harness();
  assert.equal((await h.post({ name: "proj", near: "HX-AIOA", repo: "HengXin666/proj", project: "j:a" })).status, 200);
  const ws = h.t.hub.mappings.get(J)!.binds.find((b) => b.name === "proj")!.ws;
  h.t.hub.mappings.unflag("prov:ws:", "");
  h.t.f.commits.set(ws, 42);
  const r = await h.post({ name: "proj", near: "HX-AIOA", repo: "HengXin666/other", project: "j:a" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.steps[0]!.note, /42 个提交, 不是开通建的空仓库, 不改 origin/);
  assert.equal(h.spaces[LOCAL]!.find((w) => w.id === ws)!.remotes![0].url, "https://github.com/HengXin666/proj.git");
});

test("hxoad 缓存旧远端 (#1212 线上: origin 已改, 状态里还是旧的, 清单同目录两条): 重跑叫 hello 重读, 清单只剩一条新键; 重读不到也不出两条", async () => {
  const h = await harness();
  assert.equal((await h.post({ name: "e2e-w", near: "HX-AIOA", repo: "HengXin666/e2e-old", project: "j:a" })).status, 200);
  const ws = h.t.hub.mappings.get(J)!.binds.find((b) => b.name === "e2e-w")!.ws;
  const row = h.spaces[LOCAL]!.find((w) => w.id === ws)!;
  assert.equal(row.remotes![0].url, "https://github.com/HengXin666/e2e-old.git", "新建时 hello 让 hxoad 读到了远端");
  // 线上现状: 盘上 origin 已是新仓库, hxoad 状态缓存旧的; 映射绑定的键被状态学回旧的, 直授是新键
  h.t.f.disk.set(ws, "https://github.com/HengXin666/e2e-w.git");
  const g = h.issued.grant.id;
  const rows = h.t.hub.grantWs.rows(g).map((r) => ({ key: r.key === "github.com/hengxin666/e2e-old" ? "github.com/hengxin666/e2e-w" : r.key, conn: r.conn, ws: r.ws, name: r.name, host: r.host, path: r.path }));
  h.t.hub.grantWs.set(g, "u_pa", rows);
  const two = (await h.t.list(h.issued.token)).body.workspaces.filter((w) => w.pick.ws === ws);
  assert.equal(two.length, 1, "同一工作区的映射绑定与直授只出一条: " + JSON.stringify(two.map((w) => w.key)));
  h.t.f.helloStale = true;
  const lag = await h.post({ name: "e2e-w", near: "HX-AIOA", repo: "HengXin666/e2e-w", project: "j:a" });
  assert.equal(lag.status, 200, JSON.stringify(lag.body));
  assert.match(lag.body.steps[0]!.note, /hxoad 还没重读远端/);
  h.t.f.helloStale = false;
  const r = await h.post({ name: "e2e-w", near: "HX-AIOA", repo: "HengXin666/e2e-w", project: "j:a" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.steps[0]!.note, /origin 已是 github\.com\/hengxin666\/e2e-w$/);
  assert.equal(row.remotes![0].url, "https://github.com/HengXin666/e2e-w.git", "hello 后 hxoad 状态是新的");
  const list = (await h.t.list(h.issued.token)).body.workspaces.filter((w) => w.pick.ws === ws);
  assert.deepEqual(list.map((w) => [w.key, w.profile]), [["github.com/hengxin666/e2e-w", "e2e-w"]]);
  assert.equal((list[0]!.login!.match(/HXOA_PROFILE=/g) ?? []).length, 1);
});

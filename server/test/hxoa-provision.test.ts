import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CTX_WORKSPACES, type CtxGrantIssued, type CtxProvisioned } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { BASE as HUB } from "./chat-core";
import { BINDS, LOCAL, SPACES, setup } from "./hxoa-logical-setup";

// #1212: hxoa 切面开通工作区 (假 hxoad): 建在 near 同级, 直授, 并进项目映射, 登录; 重跑与 check 只核验
async function harness() {
  const spaces = structuredClone(SPACES);
  const t = await setup(spaces, BINDS);
  const resp = await t.req("u_pa", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", name: "PM", scope: { kind: "project", id: "j:a" }, perms: ["read", "provision"], workspace: true });
  if (resp.status !== 200) throw new Error(JSON.stringify(resp));
  const issued = resp.body as unknown as CtxGrantIssued;
  const post = async (body: unknown) => {
    const url = new URL(HUB + PATH_CTX_WORKSPACES);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${issued.token}` }, body: JSON.stringify(body) }), url);
    return { status: res.status, body: (await res.json()) as CtxProvisioned & { error?: string } };
  };
  return { t, spaces, issued, post };
}

const ok = (r: CtxProvisioned) => Object.fromEntries(r.steps.map((s) => [s.id, s.skipped ? "skip" : s.ok]));

test("开通: 建在 near 同级目录, 直授, 并进项目映射, 列表里带登录", async () => {
  const h = await harness();
  const r = await h.post({ name: "HX-CTF", near: "HX-AIOA", repo: "HengXin666/HX-CTF", project: "j:a" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.path, "/home/hx/HX-CTF");
  assert.deepEqual(ok(r.body), { workspace: true, grant: true, mapping: true, github: false, login: true }, "没启用 GitHub 授权插件时这一项如实标未配");
  assert.equal(r.body.next, undefined, "建库已在开通里做完, 不再让人手动 clone");
  const exec = h.t.f.execs.at(-1)!;
  assert.match(exec.cmd, /git clone -q -- 'https:\/\/github\.com\/HengXin666\/HX-CTF\.git' \./, "有仓库先整库 clone");
  assert.match(exec.cmd, /git init -q -b main/, "clone 不到就 init");
  assert.match(exec.cmd, /commit -q --allow-empty/, "补初始提交, workers 才能开工作树");
  assert.deepEqual(h.t.f.patched.at(-1), { ws: exec.ws, workers: true }, "先非 worker 登记建库, 再开 workers");
  assert.ok(![...h.t.f.live.values()].some((v) => v.secret === exec.secret), "建库用的临时连接令牌删掉了");
  assert.ok(h.spaces[LOCAL]!.some((w) => w.name === "HX-CTF"), "那台 hxoad 上登记了工作区");
  assert.equal(h.t.hub.grantWs.rows(h.issued.grant.id).length, 1, "直授给这把令牌");
  assert.ok(h.t.hub.mappings.get({ kind: "project", id: "j:a" })!.binds.some((b) => b.name === "HX-CTF" && b.remote === "https://github.com/HengXin666/HX-CTF"), "项目映射加了它, 远端按仓库记");
  const list = await h.t.list(h.issued.token);
  assert.ok(list.body.workspaces.find((w) => w.name === "HX-CTF")?.login, "hxaioa workspaces 里能直接登录");
});

test("重跑与 check: 已开通的只核验不重复建; check 不写", async () => {
  const h = await harness();
  await h.post({ name: "HX-CTF", near: "HX-AIOA" });
  const n = h.spaces[LOCAL]!.length;
  const again = await h.post({ name: "HX-CTF", near: "HX-AIOA" });
  assert.equal(again.status, 200);
  assert.match(again.body.steps[0]!.note, /^已有/);
  assert.equal(h.spaces[LOCAL]!.length, n, "没再建");
  const check = await h.post({ name: "Blog", near: "HX-AIOA", check: true });
  assert.equal(check.status, 200);
  assert.equal(check.body.steps.find((s) => s.id === "workspace")!.ok, false);
  assert.ok(!h.spaces[LOCAL]!.some((w) => w.name === "Blog"), "check 不建");
});

test("不收编: 同级同名的是别人的 git 仓库 409; near 不是能用的 400", async () => {
  const h = await harness();
  h.t.f.dirs.add("/home/hx/taken");
  h.t.f.gitDirs.add("/home/hx/taken");
  assert.equal((await h.post({ name: "taken", near: "HX-AIOA" })).status, 409);
  assert.ok(!h.spaces[LOCAL]!.some((w) => w.name === "taken"), "没登记");
  assert.equal((await h.post({ name: "x1", near: "别的仓" })).status, 400);
  assert.equal((await h.post({ name: "x2" })).status, 400, "能用的不止一个时要 near");
});

test("没给仓库也建成 git 仓库 (#1212 线上: workers 需要工作区是 git 仓库); 建库失败撤掉登记", async () => {
  const h = await harness();
  const r = await h.post({ name: "Blog", near: "HX-AIOA" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const cmd = h.t.f.execs.at(-1)!.cmd;
  assert.doesNotMatch(cmd, /git clone|remote add/, "没仓库不 clone 不挂 origin");
  assert.match(cmd, /git init -q -b main/);
  h.t.f.execCode = 1;
  const n = h.spaces[LOCAL]!.length;
  const bad = await h.post({ name: "Broken", near: "HX-AIOA" });
  assert.equal(bad.status, 502);
  assert.match(bad.body.error ?? "", /建库失败/);
  assert.equal(h.spaces[LOCAL]!.length, n, "失败的登记撤掉了");
});

test("同名重跑接着半成品 (#1212 线上: 上次失败留下的目录挡住重跑): 留下的空目录与上次建好的仓库都认领, 配齐五项", async () => {
  const h = await harness();
  h.t.f.dirs.add("/home/hx/e2e-prov-x");
  const r = await h.post({ name: "e2e-prov-x", near: "HX-AIOA", project: "j:a" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.steps[0]!.note, /接着上次留下的目录/);
  assert.deepEqual(ok(r.body), { workspace: true, grant: true, mapping: true, github: "skip", login: true });
  h.t.f.execCode = 1;
  assert.equal((await h.post({ name: "e2e-prov-z", near: "HX-AIOA" })).status, 502, "建库失败");
  h.t.f.gitDirs.add("/home/hx/e2e-prov-z");
  h.t.f.execCode = 0;
  const again = await h.post({ name: "e2e-prov-z", near: "HX-AIOA" });
  assert.equal(again.status, 200, "开通自己上次建的目录 (已是 git 仓库) 也认领: " + JSON.stringify(again.body));
  assert.equal(h.spaces[LOCAL]!.filter((w) => w.name === "e2e-prov-z").length, 1);
});

test("同名并发 (客户端超时重发): 排队跑, 后一次按重跑核验, 只建一个工作区, 不留错映射", async () => {
  const h = await harness();
  const [a, b] = await Promise.all([h.post({ name: "e2e-prov-y", near: "HX-AIOA", project: "j:a" }), h.post({ name: "e2e-prov-y", near: "HX-AIOA", project: "j:a" })]);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.match(b.body.steps[0]!.note, /^已有/);
  assert.equal(h.spaces[LOCAL]!.filter((w) => w.name === "e2e-prov-y").length, 1);
  const binds = h.t.hub.mappings.get({ kind: "project", id: "j:a" })!.binds.filter((x) => x.name === "e2e-prov-y");
  assert.equal(binds.length, 1);
  assert.equal(h.t.hub.grantWs.rows(h.issued.grant.id).length, 1);
});

test("开通者换了一把令牌重跑: 上次开通建的同名工作区接着配给新令牌", async () => {
  const h = await harness();
  assert.equal((await h.post({ name: "Solo", near: "HX-AIOA" })).status, 200);
  const resp = await h.t.req("u_pa", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", name: "PM2", scope: { kind: "project", id: "j:a" }, perms: ["read", "provision"], workspace: true });
  const tok = (resp.body as unknown as CtxGrantIssued).token;
  const url = new URL(HUB + PATH_CTX_WORKSPACES);
  const res = await handleCtx(h.t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${tok}` }, body: JSON.stringify({ name: "Solo", near: "HX-AIOA" }) }), url);
  const body = (await res.json()) as CtxProvisioned;
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.match(body.steps[0]!.note, /^已有/);
  assert.equal(body.steps.find((s) => s.id === "grant")!.ok, true);
});

test("drop (#1327): 收开通建的工作区与目录, 直授, 映射绑定, 连接令牌; 别人的不动; 重跑幂等", async () => {
  const h = await harness();
  const made = await h.post({ name: "HX-CTF", near: "HX-AIOA", repo: "HengXin666/HX-CTF", project: "j:a" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  await h.t.list(h.issued.token);
  const ws = h.spaces[LOCAL]!.find((w) => w.name === "HX-CTF")!.id;
  const toks = h.t.hub.mappings.linksOnWs(h.t.conn[LOCAL]!, ws).map((l) => l.tok);
  assert.ok(toks.length > 0, "开通后有连接令牌");
  const others = h.spaces[LOCAL]!.filter((w) => w.name !== "HX-CTF").map((w) => w.id);
  const r = await h.post({ name: "HX-CTF", drop: true, repo: "HengXin666/HX-CTF" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.steps.every((s) => s.ok), JSON.stringify(r.body.steps));
  assert.ok(!h.spaces[LOCAL]!.some((w) => w.name === "HX-CTF"), "hxoad 上撤掉登记");
  assert.deepEqual(h.spaces[LOCAL]!.map((w) => w.id), others, "别的工作区不动");
  assert.match(h.t.f.execs.at(-1)!.cmd, /rm -rf -- "\$n"/, "删了开通建的目录");
  assert.equal(h.t.hub.grantWs.rows(h.issued.grant.id).length, 0, "直授去掉");
  assert.ok(!h.t.hub.mappings.get({ kind: "project", id: "j:a" })!.binds.some((b) => b.ws === ws), "映射绑定去掉");
  for (const tk of toks) assert.equal(h.t.f.live.has(tk), false, "连接令牌收回");
  const again = await h.post({ name: "HX-CTF", drop: true });
  assert.equal(again.status, 200);
  assert.match(again.body.steps[0]!.note, /不用清/);
});

test("drop 不收不是开通建的同名工作区; check 与 drop 不能一起", async () => {
  const h = await harness();
  const r = await h.post({ name: "HX-AIOA", drop: true });
  assert.equal(r.status, 200);
  assert.match(r.body.steps[0]!.note, /没有开通建的/);
  assert.ok(h.spaces[LOCAL]!.some((w) => w.name === "HX-AIOA"), "别人的不动");
  assert.equal((await h.post({ name: "x", drop: true, check: true })).status, 400);
});

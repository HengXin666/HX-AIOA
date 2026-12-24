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
  assert.match(r.body.next ?? "", /git clone https:\/\/github.com\/HengXin666\/HX-CTF\.git/);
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

test("不收编: 同级已有同名目录 409; near 不是能用的 400", async () => {
  const h = await harness();
  h.t.f.dirs.add("/home/hx/taken");
  assert.equal((await h.post({ name: "taken", near: "HX-AIOA" })).status, 409);
  assert.equal((await h.post({ name: "x1", near: "别的仓" })).status, 400);
  assert.equal((await h.post({ name: "x2" })).status, 400, "能用的不止一个时要 near");
});

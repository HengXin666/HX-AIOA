import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { hxoaLazyClone, hxoaPlaceholders } = await import("@hx-aioa/protocol");
const { HxoaHub } = await import("../src/hxoa/plugin");
const { renderHxoa } = await import("../src/hxoa/view");
const { actHxoa } = await import("../src/hxoa/view-act");
const { expectView } = await import("./expect-view");

const env = { TOKEN_SECRET: "s3cret" } as never;
const OWNER = "u-owner";
const TOKEN = "hxadm_abcdefgh12345678";
const REPO = "git@github.com:HengXin666/HX-AIOA.git";
const SECRET_REPO = "https://github.com/HengXin666/secret.git";

const ws = (id: string, name: string, path: string, url?: string, extra: object = {}) => ({ id, name, path, workers: true, exec: true, git: true, online: 0, tokens: [], ...(url ? { remotes: [{ name: "origin", url }] } : {}), ...extra });
// hx-arch (本地) 有 HX-AIOA, secret 与一个没远端的目录; VPS 只有别的仓库
const ARCH = [ws("a1", "HX-AIOA", "/home/hx/code/HX-AIOA", REPO), ws("a2", "secret", "/home/hx/code/secret", SECRET_REPO), ws("a3", "scratch", "/home/hx/scratch")];
const VPS = [ws("b1", "hxoa", "/home/loli/ai-dev/hxoa-ws/hxoa", "https://github.com/HengXin666/hxoa.git")];

type Call = { host: string; k: string; auth: string | null; body?: Record<string, unknown> };

function fake(calls: Call[], vps: object[], clone = { code: 0 }) {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const k = `${init?.method ?? "GET"} ${u.pathname}`;
    const auth = new Headers(init?.headers).get("Authorization");
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ host: u.host, k, auth, ...(body ? { body } : {}) });
    const list = u.host === "arch.example" ? ARCH : vps;
    if (k === "GET /v1/admin/hello") return Response.json({ ok: true, server: "hxoad/2.30.0", admin: "aioa", public_url: `https://${u.host}` });
    if (k === "GET /v1/admin/state") return Response.json({ ok: true, server: "hxoad/2.30.0", public_url: `https://${u.host}`, workspaces: list });
    if (k === "GET /v1/admin/activity") return Response.json({ now: new Date().toISOString(), agents: [] });
    if (k === "POST /v1/admin/mkdir") return Response.json({ ok: true, path: `${body!.parent}/${body!.name}` });
    if (k === "POST /v1/admin/workspaces") return Response.json({ ok: true, workspace: { id: "c9" } });
    if (k === "POST /v1/admin/workspaces/c9/tokens") return Response.json({ ok: true, token: { id: "t1", secret: "hx_lazy_secret", label: body!.label, ops: 0 } });
    if (k === "POST /v1/exec") return auth === "Bearer hx_lazy_secret" ? Response.json({ ok: true, ...clone, stdout: "", stderr: clone.code ? "fatal: repository not found" : "" }) : Response.json({ ok: false }, { status: 401 });
    if (["DELETE /v1/admin/tokens/t1", "PATCH /v1/admin/workspaces/c9", "DELETE /v1/admin/workspaces/c9"].includes(k)) return Response.json({ ok: true });
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  }) as typeof fetch;
}

async function setup(calls: Call[], vps: object[] = VPS, clone?: { code: number }) {
  globalThis.fetch = fake(calls, vps, clone);
  const hub = new HxoaHub(env, memSql(), OWNER);
  const s = hub.of(OWNER);
  const arch = await s.add({ name: "hx-arch", base: "https://arch.example", token: TOKEN }, 1);
  const vpsC = await s.add({ name: "VPS", base: "https://vps.example", token: TOKEN }, 2);
  return { s, arch, vps: vpsC };
}

type Row = { id: string; title: string; badges?: { text: string }[]; detail?: unknown[] };
const holesOf = (v: unknown, name: string): { fold?: boolean; summary?: string; rows: Row[] } | undefined => {
  const sec = (v as { nodes: { t: string; title?: string; nodes: unknown[] }[] }).nodes.find((n) => n.t === "section" && n.title === name)!;
  const h = sec.nodes.find((n) => (n as { title?: string }).title?.startsWith("占位")) as { fold?: boolean; summary?: string; nodes: { rows: Row[] }[] } | undefined;
  return h && { fold: h.fold, summary: h.summary, rows: h.nodes[0]!.rows };
};

test("懒建命令: blobless + sparse, 只收安全的远端地址", () => {
  assert.equal(hxoaLazyClone(REPO), `git clone --filter=blob:none --sparse -- '${REPO}' .`);
  for (const bad of ["https://x.com/a.git; rm -rf ~", "file:///etc", "https://x.com/'a", "$(id)", "ext::sh -c id"]) assert.equal(hxoaLazyClone(bad), null, bad);
});

test("占位: 别的机器有、这台没有的带远端项目才出; 禁止映射的不出; 没远端的不出", () => {
  const m = [
    { id: "A", name: "hx-arch", state: { server: "", publicUrl: "", workspaces: ARCH } },
    { id: "B", name: "VPS", state: { server: "", publicUrl: "", workspaces: VPS } },
    { id: "C", name: "离线", state: null },
  ] as never;
  const all = hxoaPlaceholders(m, new Set());
  assert.deepEqual(all.get("B")!.map((p) => p.name), ["HX-AIOA", "secret"], "本地有的远程出占位, 没远端的 scratch 不出");
  assert.deepEqual(all.get("A")!.map((p) => [p.name, p.from, p.dir]), [["hxoa", "VPS", "hxoa"]], "反过来也一样");
  assert.equal(all.has("C"), false, "离线那台不出");
  const key = all.get("B")!.find((p) => p.name === "secret")!.key;
  assert.deepEqual(hxoaPlaceholders(m, new Set([key])).get("B")!.map((p) => p.name), ["HX-AIOA"], "禁止映射的不出现");
});

test("插件页: 占位一组默认收起; 禁止映射开关; 点开才同步 (临时令牌 exec clone, 用完删; worker 开关照源)", async () => {
  const real = globalThis.fetch;
  try {
    const calls: Call[] = [];
    const { s, vps } = await setup(calls);
    const v = await renderHxoa(s);
    expectView(v, { slot: "app.page" });
    const h = holesOf(v, "VPS")!;
    assert.equal(h.fold, true);
    assert.equal(h.summary, "2 个, 点开才同步");
    assert.deepEqual(h.rows.map((r) => r.title), ["HX-AIOA", "secret"]);
    assert.ok(h.rows[0]!.badges!.some((b) => b.text === "占位"));
    assert.equal(calls.filter((c) => c.k === "POST /v1/exec").length, 0, "只看不同步");

    const secretKey = h.rows[1]!.id.split(":").slice(2).join(":");
    await actHxoa(s, "nomap", { key: secretKey, on: true });
    const v2 = await renderHxoa(s);
    assert.deepEqual(holesOf(v2, "VPS")!.rows.map((r) => r.title), ["HX-AIOA"], "禁止映射后不出现");
    assert.ok(JSON.stringify(v2).includes("允许映射"), "源工作区行能改回");

    const key = h.rows[0]!.id.split(":").slice(2).join(":");
    const r = await actHxoa(s, "materialize", { conn: vps.id, key });
    assert.match(JSON.stringify(r), /已同步 HX-AIOA 到 \/home\/loli\/ai-dev\/hxoa-ws\/HX-AIOA/);
    const ks = calls.filter((c) => c.host === "vps.example").map((c) => c.k);
    const at = (k: string) => ks.indexOf(k);
    assert.ok(at("POST /v1/admin/mkdir") < at("POST /v1/admin/workspaces") && at("POST /v1/admin/workspaces") < at("POST /v1/exec") && at("POST /v1/exec") < at("DELETE /v1/admin/tokens/t1"), ks.join(" | "));
    assert.equal(calls.find((c) => c.k === "POST /v1/admin/workspaces")!.body!.workers, false, "先非 worker 登记, exec 才在根目录");
    assert.match(String(calls.find((c) => c.k === "POST /v1/exec")!.body!.cmd), /--filter=blob:none --sparse/);
    assert.deepEqual(calls.find((c) => c.k === "PATCH /v1/admin/workspaces/c9")!.body, { workers: true }, "worker 开关照源工作区");
  } finally {
    globalThis.fetch = real;
  }
});

test("同步失败: 撤掉登记, 临时令牌照删; 占位不在了报 404", async () => {
  const real = globalThis.fetch;
  try {
    const calls: Call[] = [];
    const { s, vps } = await setup(calls, VPS, { code: 128 });
    const key = holesOf(await renderHxoa(s), "VPS")!.rows[0]!.id.split(":").slice(2).join(":");
    await assert.rejects(actHxoa(s, "materialize", { conn: vps.id, key }), /repository not found/);
    const ks = calls.map((c) => c.k);
    assert.ok(ks.includes("DELETE /v1/admin/tokens/t1") && ks.includes("DELETE /v1/admin/workspaces/c9"));
    await assert.rejects(actHxoa(s, "materialize", { conn: vps.id, key: "github.com/nobody/x" }), /占位已经不在了/);
  } finally {
    globalThis.fetch = real;
  }
});

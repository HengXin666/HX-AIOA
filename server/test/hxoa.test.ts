import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { HXOA_HOME_SINCE, HXOA_PLUGIN, HXOA_KIND_AGENT, hxoaAtLeast, hxoaHomeChoices, hxoaSplit, isRisky, isHxoaId, hxoaHomeDefault, hxoaParentDir, parseHxoaConn, parseHxoaHomeName, parseHxoaLabel, parseHxoaMkdir, parseHxoaWs, parseHxoaWsPatch, parseManifest } = await import("@hx-aioa/protocol");
const { HxoaHub } = await import("../src/hxoa/plugin");
const { renderHxoa } = await import("../src/hxoa/view");
const { actHxoa } = await import("../src/hxoa/view-act");
const { dropSecrets, reachTook, PROBE_MS } = await import("../src/hxoa/service");
const { toState } = await import("../src/hxoa/wire");
const { expectView } = await import("./expect-view");
const OWNER = "u-owner";
const hxoa = (sql: SqlStorage, uid = OWNER) => new HxoaHub(env, sql, OWNER).of(uid);
const { ApiFail } = await import("../src/http");

const env = { TOKEN_SECRET: "s3cret" } as never;
// 清单已搬到主人私有源 (#124), 这里留一份要点: 无 Agent, 服务端插件, net:* 高危
const raw = { id: "hengxin666.hxoa", name: "hxoa 管理", summary: "s", version: "2.0.0", readme: "README.md", prompt: "prompt.md", group: { title: "hxoa" }, api: "2", server: true, engines: { aioa: "^2" }, permissions: ["net:*"] };
const TOKEN = "hxadm_abcdefgh12345678";
const SECRET = "hx_workspace_secret_1";

type Call = { method: string; path: string; auth: string | null; body?: unknown };

const STATE = {
  ok: true,
  server: "hxoad/2.4.0",
  public_url: "https://h.example",
  tunnel: { mode: "token", state: "running", url: "https://h.example" },
  workspaces: [
    {
      id: "a1b2",
      name: "ai-dev",
      path: "/home/loli/ai-dev",
      workers: true,
      exec: true,
      git: true,
      branch: "main",
      online: 1,
      home: "f0f1",
      tokens: [
        { id: "c3d4", secret: SECRET, label: "hark", workspace: "a1b2", online: true, last_seen: "2026-11-26T12:00:00Z", last_ip: "1.2.3.4", ops: 7, home: "b9b0", worker: { exists: true, branch: "hxoa/hark-c3d4", ahead: "1" } },
        { id: "d5d6", secret: "hx_ro_secret_5", label: "reviewer", workspace: "a1b2", online: false, ops: 0, ro: true, paths: ["docs", "client/web"], worker: { exists: true, branch: "hxoa/reviewer-d5d6", ahead: "2" } },
      ],
    },
    {
      id: "f0f1",
      name: "home",
      path: "/home/loli/home",
      workers: false,
      exec: false,
      git: true,
      online: 0,
      tokens: [{ id: "b9b0", secret: "hx_home_secret_2", label: "hark", workspace: "f0f1", online: false, last_seen: "0001-01-01T00:00:00Z", ops: 0, auto: true }],
    },
  ],
};

// 公网探测 (/v1/hello 不带令牌): down 时像隧道断了一样回 530, hang 时像等满 PROBE_MS 那样超时
const probe = { down: false, hang: false };
// hxoad 自己最近一次公网自测
const reach = { ok: true };

/** 假 hxoa: 只认 TOKEN, 走 /v1/admin/*, 记下每次调用; /v1/hello 是公网探测。 */
function fakeHxoa(calls: Call[]) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    const auth = new Headers(init?.headers).get("Authorization");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const method = init?.method ?? "GET";
    const path = u.pathname.replace("/v1/admin", "");
    calls.push({ method, path: path + u.search, auth, body });
    if (path === "/v1/hello" && probe.hang) throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    if (path === "/v1/hello") return probe.down ? new Response("error code: 1033", { status: 530 }) : Response.json({ ok: false, error: "缺少令牌", code: "auth" }, { status: 401 });
    if (auth !== `Bearer ${TOKEN}`) return Response.json({ ok: false, error: "管理令牌无效或已被删除", code: "unauthorized" }, { status: 401 });
    const k = `${method} ${path}`;
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.4.0", admin: "aioa", public_url: "https://h.example" });
    if (k === "GET /state") return Response.json({ ...STATE, reach: { last: { at: new Date(0).toISOString(), via: "cloudflare", ok: reach.ok, ms: 120, ...(reach.ok ? {} : { detail: "Cloudflare 找不到在线的隧道 (530/1033)" }) }, url: "https://h.example" } });
    if (k === "GET /activity") {
      const now = new Date().toISOString();
      return Response.json({ now, agents: [{ id: "c3d4:x", ws: "ai-dev", home: false, tok: "c3d4", label: "hark", agent: "x", state: "working", ops: 1, writes: 0, files: [], repos: [], started: now, last: now, recent: [], spark: [] }] });
    }
    if (k === "GET /browse") return Response.json({ ok: true, path: "/home/loli", parent: "/home", dirs: ["ai-dev", "src"], git: false });
    if (k === "POST /mkdir" && body.name === "taken") return Response.json({ ok: false, error: "已经有叫 taken 的文件或文件夹" }, { status: 400 });
    if (k === "POST /mkdir") return Response.json({ ok: true, path: `${body.parent}/${body.name}` });
    if (k === "POST /workspaces") return body.path === "/nope" ? Response.json({ ok: false, error: "目录不存在: /nope" }, { status: 400 }) : Response.json({ ok: true, workspace: { id: "e5f6" } });
    if (k === "POST /workspaces/a1b2/tokens") return Response.json({ ok: true, token: { id: "a7a8", secret: SECRET, label: body.label, ops: 0 }, prompt: `hxoa --login ${SECRET}` });
    if (k === "GET /tokens/c3d4/prompt") return Response.json({ ok: true, prompt: `hxoa --login ${SECRET}`, reach: { url: "https://h.example" } });
    if (["PATCH /workspaces/a1b2", "DELETE /workspaces/a1b2", "DELETE /tokens/c3d4"].includes(k)) return Response.json({ ok: true });
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  };
}

async function withFetch(calls: Call[], fn: () => Promise<void>) {
  const real = globalThis.fetch;
  globalThis.fetch = fakeHxoa(calls) as typeof fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = real;
  }
}

test("hxoa 清单: api 2, 无 Agent, net 权限是高危", () => {
  const m = parseManifest(raw);
  if (typeof m === "string") assert.fail(m);
  assert.equal(m.id, HXOA_PLUGIN);
  assert.equal(m.agent, undefined);
  assert.ok((m.permissions ?? []).some(isRisky));
});

test("参数: 只收 https 和管理令牌, 工作区 / 改动 / 身份名 / 新建文件夹 / id 校验", () => {
  assert.deepEqual(parseHxoaConn({ name: " A ", base: "https://fs.example.com/", token: TOKEN }), { name: "A", base: "https://fs.example.com", token: TOKEN });
  assert.equal(typeof parseHxoaConn({ name: "A", base: "http://fs.example.com", token: TOKEN }), "string");
  assert.equal(typeof parseHxoaConn({ name: "A", base: "http://127.0.0.1:7070", token: TOKEN }), "object");
  assert.equal(typeof parseHxoaConn({ name: "A", base: "https://u:p@x.com", token: TOKEN }), "string");
  assert.equal(typeof parseHxoaConn({ name: "A", base: "https://x.com", token: SECRET }), "string", "工作区令牌不能当管理令牌");
  assert.deepEqual(parseHxoaWs({ path: " /home/loli/x ", name: "x" }), { name: "x", path: "/home/loli/x", workers: false, exec: true });
  assert.equal(typeof parseHxoaWs({ path: "" }), "string");
  assert.deepEqual(parseHxoaWsPatch({ exec: false }), { exec: false });
  assert.equal(typeof parseHxoaWsPatch({}), "string");
  assert.equal(typeof parseHxoaWsPatch({ workers: "yes" }), "string");
  assert.deepEqual(parseHxoaWsPatch({ home: "f0f1" }), { home: "f0f1" });
  assert.deepEqual(parseHxoaWsPatch({ home: "" }), { home: "" }, "空字符串取消关联");
  assert.equal(typeof parseHxoaWsPatch({ home: "../x" }), "string");
  assert.equal(parseHxoaLabel({ label: "hark" }), "hark");
  assert.equal(parseHxoaLabel({ label: "坏 名" }), "");
  assert.deepEqual(parseHxoaMkdir({ parent: "/home/loli", name: "新" }), { parent: "/home/loli", name: "新" });
  assert.equal(typeof parseHxoaMkdir({ parent: "/home", name: "a/b" }), "string");
  assert.equal(typeof parseHxoaMkdir({ parent: "/home", name: ".." }), "string");
  assert.ok(isHxoaId("a1b2"));
  assert.ok(!isHxoaId("../admin-tokens"));
});

test("服务: 接入先验证, 管理令牌加密落库; 状态去掉连接令牌密钥; 增删改都带管理令牌转发", async () => {
  const calls: Call[] = [];
  await withFetch(calls, async () => {
    const sql = memSql();
    const s = hxoa(sql);
    await assert.rejects(s.add({ name: "坏", base: "https://h.example", token: "hxadm_wrong" }), (e: unknown) => e instanceof ApiFail && e.status === 401);
    const c = await s.add({ name: "VPS", base: "https://h.example", token: TOKEN }, 1);
    assert.equal(c.hello?.admin, "aioa");
    const stored = sql.exec<{ token: string }>("SELECT token FROM p_hengxin666_hxoa_conn").toArray()[0]?.token ?? "";
    assert.ok(stored && !stored.includes(TOKEN));
    const list = await s.list();
    assert.ok(!JSON.stringify(list).includes(TOKEN));
    const st = await s.state(c.id);
    assert.equal(st.workspaces[0]?.tokens[0]?.worker?.branch, "hxoa/hark-c3d4");
    assert.equal(st.workspaces[0]?.tokens[0]?.lastSeen, "2026-11-26T12:00:00Z");
    assert.ok(!JSON.stringify(st).includes(SECRET), "连接令牌密钥不能下发");
    assert.ok(!JSON.stringify(st).includes("hx_home_secret_2"), "home 库令牌密钥也不能下发");
    assert.equal(st.workspaces[0]?.home, "f0f1");
    assert.equal(st.workspaces[0]?.tokens[0]?.home, "b9b0");
    assert.deepEqual(st.workspaces[1]?.tokens[0], { id: "b9b0", label: "hark", online: false, ops: 0, auto: true });
    assert.equal(st.workspaces[1]?.home, undefined);
    assert.deepEqual((await s.browse(c.id, "~")).dirs, ["ai-dev", "src"]);
    assert.equal(calls.at(-1)?.path, "/browse?path=%7E");
    assert.deepEqual(await s.mkdir(c.id, "/home/loli", "新"), { path: "/home/loli/新" });
    assert.deepEqual(await s.addWorkspace(c.id, { name: "x", path: "/home/loli/新", workers: false, exec: true }), { id: "e5f6" });
    await assert.rejects(s.addWorkspace(c.id, { name: "", path: "/nope", workers: false, exec: true }), (e: unknown) => e instanceof ApiFail && e.status === 400 && /目录不存在/.test(e.message));
    await s.patchWorkspace(c.id, "a1b2", { exec: false });
    assert.deepEqual(calls.at(-1), { method: "PATCH", path: "/workspaces/a1b2", auth: `Bearer ${TOKEN}`, body: { exec: false } });
    await s.patchWorkspace(c.id, "a1b2", { home: "" });
    assert.deepEqual(calls.at(-1)?.body, { home: "" }, "取消关联原样转给 hxoa");
    const nt = await s.addToken(c.id, "a1b2", "claude");
    assert.equal(nt.token.label, "claude");
    assert.ok(nt.prompt.includes(SECRET), "连接提示本来就要带令牌");
    assert.deepEqual(nt, { token: { id: "a7a8", label: "claude", online: false, ops: 0 }, prompt: `hxoa --login ${SECRET}` }, "只回令牌的展示字段与连接提示");
    assert.match((await s.prompt(c.id, "c3d4")).prompt, /hxoa --login/);
    await s.deleteToken(c.id, "c3d4");
    await s.deleteWorkspace(c.id, "a1b2");
    assert.ok(calls.slice(1).every((x) => x.auth === `Bearer ${TOKEN}`));
    s.rename(c.id, "新名");
    assert.equal((await s.list())[0]?.name, "新名");
    assert.throws(() => s.rename("nope", "x"), (e: unknown) => e instanceof ApiFail && e.status === 404);
    assert.equal(s.remove(c.id), true);
    assert.equal(await s.purge(), 0);
  });
});

test("服务: #97 旧版工作区令牌行升级后标 agent, 列表提示重接, 操作 409, 能删", async () => {
  const calls: Call[] = [];
  await withFetch(calls, async () => {
    const sql = memSql();
    sql.exec("CREATE TABLE hxoa_conn (id TEXT PRIMARY KEY, name TEXT NOT NULL, base TEXT NOT NULL, token TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec("INSERT INTO hxoa_conn (id, name, base, token, at) VALUES ('old', 'VPS', 'https://h.example', 'x', 1)");
    const s = hxoa(sql);
    const list = await s.list();
    assert.equal(list[0]?.kind, HXOA_KIND_AGENT);
    assert.match(list[0]?.error ?? "", /管理令牌/);
    assert.equal(calls.length, 0, "旧行不去连");
    await assert.rejects(s.state("old"), (e: unknown) => e instanceof ApiFail && e.status === 409);
    assert.equal(s.remove("old"), true);
  });
});

test("服务: 连不上的接入在列表里带 error, 不影响别的", async () => {
  await withFetch([], async () => {
    const sql = memSql();
    const s = hxoa(sql);
    await s.add({ name: "ok", base: "https://h.example", token: TOKEN }, 1);
    const ok = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).startsWith("https://down.example") ? Promise.reject(new Error("boom")) : ok(input, init))) as typeof fetch;
    sql.exec("INSERT INTO p_hengxin666_hxoa_conn (id, name, base, token, at, kind, u) SELECT 'd', 'down', 'https://down.example', token, 2, kind, u FROM p_hengxin666_hxoa_conn");
    const list = await s.list();
    assert.equal(list.length, 2);
    assert.ok(list[0]?.hello);
    assert.match(list[1]?.error ?? "", /连不上 hxoa/);
  });
});

test("按账号独享 (#200): 旧接入归主人; 子号各配各的, 看不到也改不了别人的", async () => {
  await withFetch([], async () => {
    const sql = memSql();
    sql.exec("CREATE TABLE hxoa_conn (id TEXT PRIMARY KEY, name TEXT NOT NULL, base TEXT NOT NULL, token TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec("INSERT INTO hxoa_conn (id, name, base, token, at) VALUES ('old', 'VPS', 'https://h.example', 'x', 1)");
    assert.deepEqual((await hxoa(sql).list()).map((c) => c.id), ["old"], "旧接入归主人");
    const a = hxoa(sql, "u-a");
    const b = hxoa(sql, "u-b");
    assert.deepEqual(await a.list(), []);
    const c = await a.add({ name: "A 的机器", base: "https://h.example", token: TOKEN }, 2);
    assert.deepEqual((await a.list()).map((x) => x.id), [c.id]);
    assert.deepEqual(await b.list(), [], "B 看不到 A 的");
    assert.deepEqual((await hxoa(sql).list()).map((x) => x.id), ["old"], "主人也看不到 A 的");
    await assert.rejects(b.state(c.id), (e: unknown) => e instanceof ApiFail && e.status === 404);
    assert.throws(() => b.rename(c.id, "x"), (e: unknown) => e instanceof ApiFail && e.status === 404);
    assert.equal(b.remove(c.id), false);
    assert.equal(await b.purge(), 0);
    assert.equal(await a.purge(), 1, "清除只清自己的");
    assert.equal((await hxoa(sql).list()).length, 1);
  });
});

test("关联 home 库: 版本门槛与可选项 (同 hxoa 的规则)", () => {
  assert.ok(hxoaAtLeast("hxoad/2.9.0", HXOA_HOME_SINCE));
  assert.ok(hxoaAtLeast("hxoad/2.10.1", HXOA_HOME_SINCE));
  assert.ok(!hxoaAtLeast("hxoad/2.8.1", HXOA_HOME_SINCE));
  assert.ok(!hxoaAtLeast("", HXOA_HOME_SINCE), "读不出版本当作不支持");
  const ws = (id: string, home?: string) => ({ id, name: id, path: `/x/${id}`, workers: false, exec: true, git: true, online: 0, tokens: [], ...(home ? { home } : {}) });
  const all = [ws("a1", "h1"), ws("b2"), ws("h1"), ws("c3")];
  assert.deepEqual(hxoaHomeChoices(all, "b2").choices.map((w) => w.id), ["h1", "c3"], "不含自己和已关联 home 库的");
  assert.deepEqual(hxoaHomeChoices(all, "h1"), { usedBy: [all[0]], choices: [] }, "被当 home 库的不能再关联");
  assert.deepEqual(hxoaHomeChoices(all, "a1").choices.map((w) => w.id), ["b2", "h1", "c3"], "已关联的可以换");
});

test("新建 home 库: 同级目录建文件夹 (已有就用), 加工作区再关联; 关联失败删掉刚加的工作区", async () => {
  assert.equal(parseHxoaHomeName({ name: " ai-dev-home " }), "ai-dev-home");
  assert.equal(typeof parseHxoaHomeName({ name: "a/b" }), "object");
  assert.equal(typeof parseHxoaHomeName({ name: "" }), "object");
  assert.equal(hxoaParentDir("/home/loli/ai-dev/"), "/home/loli");
  assert.equal(hxoaParentDir("/x"), "/");
  assert.equal(hxoaParentDir("C:\\code\\app"), "C:\\code");
  assert.equal(hxoaHomeDefault({ name: "ai-dev", path: "/x" }), "ai-dev-home");
  assert.equal(hxoaHomeDefault({ name: "", path: "/home/loli/web/" }), "web-home");
  const calls: Call[] = [];
  await withFetch(calls, async () => {
    const s = hxoa(memSql());
    const c = await s.add({ name: "VPS", base: "https://h.example", token: TOKEN }, 1);
    calls.length = 0;
    assert.deepEqual(await s.newHome(c.id, "a1b2", "ai-dev-home"), { id: "e5f6", path: "/home/loli/ai-dev-home" });
    assert.deepEqual(
      calls.filter((x) => x.method !== "GET").map((x) => [x.method, x.path, x.body]),
      [
        ["POST", "/mkdir", { parent: "/home/loli", name: "ai-dev-home" }],
        ["POST", "/workspaces", { name: "ai-dev-home", path: "/home/loli/ai-dev-home", workers: false, exec: true, home_lib: true }],
        ["PATCH", "/workspaces/a1b2", { home: "e5f6" }],
      ],
    );
    assert.deepEqual(await s.newHome(c.id, "a1b2", "taken"), { id: "e5f6", path: "/home/loli/taken" }, "同名文件夹已在就直接用");
    calls.length = 0;
    await assert.rejects(s.newHome(c.id, "f0f1", "x"), (e: unknown) => e instanceof ApiFail && e.status === 404);
    assert.ok(calls.some((x) => x.method === "DELETE" && x.path === "/workspaces/e5f6"), "关联失败时删掉刚加的工作区");
    await assert.rejects(s.newHome(c.id, "zz99", "x"), /没有这个工作区/);
  });
});

test("hxoa 2.10.0: home 库单独登记, 只有登记过的能关联, 与项目工作区分开列", () => {
  const ws = (id: string, over: Record<string, unknown> = {}) => ({ id, name: id, path: `/x/${id}`, workers: false, exec: true, git: true, online: 0, tokens: [], ...over }) as never;
  const all = [ws("p1", { home: "l1" }), ws("p2"), ws("l1", { homeLib: true }), ws("l2", { homeLib: true })];
  assert.deepEqual(hxoaHomeChoices(all, "p2", "hxoad/2.10.0").choices.map((w: { id: string }) => w.id), ["l1", "l2"]);
  assert.deepEqual(hxoaHomeChoices(all, "l2", "hxoad/2.10.0").choices, [], "home 库自己不能再关联");
  assert.deepEqual(hxoaHomeChoices([ws("a"), ws("b")], "a", "hxoad/2.10.0").choices, [], "2.10.0 没登记过的不能选");
  assert.deepEqual(hxoaHomeChoices([ws("a"), ws("b")], "a", "hxoad/2.9.0").choices.map((w: { id: string }) => w.id), ["b"], "2.9.0 照旧规则");
  const { projects, libs } = hxoaSplit(all);
  assert.deepEqual([projects.map((w: { id: string }) => w.id), libs.map((w: { id: string }) => w.id)], [["p1", "p2"], ["l1", "l2"]]);
  assert.deepEqual(parseHxoaWsPatch({ homeLib: true }), { homeLib: true });
  assert.equal((parseHxoaWs({ path: "/x", homeLib: true }) as { homeLib?: boolean }).homeLib, true);
  assert.equal(toState({ workspaces: [{ id: "aa", home_lib: true }] }).workspaces[0]?.homeLib, true);
});

test("管理界面 (#216): 挂 app.page, 过 expectView; 收起的工作区行就标出 home 库; 动作带管理令牌转发, 连接提示走 copy", async () => {
  const calls: Call[] = [];
  await withFetch(calls, async () => {
    const s = hxoa(memSql());
    const empty = await renderHxoa(s);
    expectView(empty, { slot: "app.page" });
    assert.match(JSON.stringify(empty), /还没有接入/);
    const c = await s.add({ name: "VPS", base: "https://h.example", token: TOKEN }, 1);
    const v = await renderHxoa(s);
    expectView(v, { slot: "app.page" });
    const text = JSON.stringify(v);
    assert.ok(!text.includes(SECRET) && !text.includes(TOKEN), "界面里没有密钥");
    assert.match(text, /home: home/, "关联了 home 库的工作区收起时就有标签");
    assert.match(text, /"title":"home 库"/, "home 库单独一段");
    calls.length = 0;
    const p = await actHxoa(s, "prompt", { conn: c.id, tok: "c3d4" });
    assert.equal(p?.copy, `hxoa --login ${SECRET}`);
    assert.match(p?.toast ?? "", /^公网已验证可达 \(\d+ ms\), 连接提示已复制$/);
    assert.deepEqual(calls.find((x) => x.path === "/v1/hello"), { method: "GET", path: "/v1/hello", auth: null, body: undefined }, "公网探测不带任何令牌");
    const b = await actHxoa(s, "browse", { conn: c.id, path: "/home/loli" });
    expectView(b!.view!, { slot: "app.page" });
    await actHxoa(s, "addWs", { conn: c.id, path: "/home/loli/src", name: "src", workers: false, exec: true, homeLib: true });
    assert.deepEqual(calls.find((x) => x.method === "POST" && x.path === "/workspaces")?.body, { name: "src", path: "/home/loli/src", workers: false, exec: true, home_lib: true });
    await actHxoa(s, "setLib", { conn: c.id, ws: "a1b2", on: false });
    assert.deepEqual(calls.find((x) => x.method === "PATCH")?.body, { home_lib: false });
    await assert.rejects(actHxoa(s, "dropToken", { conn: c.id, tok: "../x" }), /tok 不对/);
    await assert.rejects(actHxoa(s, "nope", {}), /不认识/);
  });
});

test("密钥收到即删 (#612): state, 建令牌, 报错三条路都带不出 secret, 未知位置的也删", async () => {
  const leaky = (path: string): unknown => {
    if (path === "/hello") return { ok: true, server: "hxoad/2.14.5", admin: "aioa", public_url: "https://h.example" };
    if (path === "/state") return { ...STATE, reach: { secret: "hx_reach_secret_3" }, workspaces: STATE.workspaces.map((w) => ({ ...w, tokens: w.tokens.map((t) => ({ ...t, check: { secret: "hx_nested_4" } })) })) };
    if (path === "/workspaces/a1b2/tokens") return { ok: true, token: { id: "a7a8", secret: SECRET, label: "claude", ops: 0 }, prompt: `hxoa --login ${SECRET}`, reach: { ok: true } };
    return { ok: false, token: { id: "c3d4", secret: SECRET } };
  };
  const net = (async (input: RequestInfo | URL) => {
    const body = leaky(new URL(String(input)).pathname.replace("/v1/admin", "")) as { ok: boolean };
    return Response.json(body, { status: body.ok ? 200 : 409 });
  }) as typeof fetch;
  const s = new HxoaHub(env, memSql(), OWNER, net).of(OWNER);
  const c = await s.add({ name: "VPS", base: "https://h.example", token: TOKEN });
  const leaks = (v: unknown) => /hx_workspace_secret_1|hx_home_secret_2|hx_reach_secret_3|hx_nested_4|"secret"/.test(JSON.stringify(v));
  assert.ok(!leaks(await s.state(c.id)));
  const nt = await s.addToken(c.id, "a1b2", "claude");
  assert.deepEqual(Object.keys(nt).sort(), ["prompt", "token"]);
  assert.ok(!leaks(nt.token));
  await assert.rejects(s.deleteToken(c.id, "c3d4"), (e: unknown) => e instanceof ApiFail && e.status === 409 && !e.message.includes(SECRET));
  const raw = { a: [{ secret: "x", id: "1", deep: { secret: "y", keep: 1 } }], secret: "z" };
  assert.deepEqual(dropSecrets(raw), { a: [{ id: "1", deep: { keep: 1 } }] });
});

type PView = Awaited<ReturnType<typeof renderHxoa>>;
type PNode = PView["nodes"][number];
type PRow = Extract<PNode, { t: "list" }>["rows"][number];
function rowsOf(v: PView): PRow[] {
  const out: PRow[] = [];
  const walk = (ns: PNode[]) =>
    ns.forEach((n) => {
      if (n.t === "list") n.rows.forEach((r) => (out.push(r), r.detail && walk(r.detail)));
      if ("nodes" in n && Array.isArray(n.nodes)) walk(n.nodes as PNode[]);
    });
  walk(v.nodes);
  return out;
}

test("令牌行 (#628): 连接提示 / 合并 / 删除常显并先确认, 状态词取活动, 只读与开放目录有才标", async () => {
  await withFetch([], async () => {
    reach.ok = true;
    const s = hxoa(memSql());
    await s.add({ name: "VPS", base: "https://h.example", token: TOKEN }, 1);
    const v = await renderHxoa(s);
    expectView(v, { slot: "app.page" });
    const rows = rowsOf(v);
    const ws = rows.find((r) => r.id.startsWith("w:") && r.title === "ai-dev")!;
    assert.equal(ws.value, "1 在线 / 共 2");
    const hark = rows.find((r) => r.id === "t:c3d4")!;
    assert.equal(hark.pin, true);
    assert.deepEqual(hark.actions?.map((a) => a.label), ["连接提示", "合并", "删除"]);
    assert.equal(hark.actions?.[1]?.confirm, "合并 hark 的改动? 把 hxoa/hark-c3d4 合并到用户当前的分支。");
    assert.equal(hark.actions?.[2]?.confirm, "删除令牌 hark? 它会立刻失去访问权。没合并的 worker 分支会保留。");
    assert.equal(hark.subtitle, "hxoa/hark-c3d4 · 领先 1 · 落后 0");
    assert.deepEqual(hark.facts?.map((f) => f.label), ["操作", "IP", "上次"]);
    assert.deepEqual(hark.badges?.map((b) => b.text), ["在做"], "有活动的令牌标状态词, 没有 ro / paths 就不标");
    assert.equal(hark.detail, undefined, "pin 行不展开");
    const ro = rows.find((r) => r.id === "t:d5d6")!;
    assert.deepEqual(ro.actions?.map((a) => a.label), ["连接提示", "删除"], "只读连接不能合并");
    assert.deepEqual(ro.badges?.map((b) => b.text), ["只读", "限 2 个路径"]);
    assert.deepEqual(ro.facts?.at(-1), { label: "只开放", value: "docs, client/web", hint: "只读, 只能碰这些目录" });
    assert.equal(ro.detail, undefined);
    const home = rows.find((r) => r.id === "t:b9b0")!;
    assert.deepEqual(home.actions?.map((a) => a.label), ["连接提示", "删除"], "没有 worker 工作树不给合并");
    assert.ok(!JSON.stringify(v).includes("hx_ro_secret_5"));
    assert.ok(!/公网自测不通|公网自检失败/.test(JSON.stringify(v)));
    reach.ok = false;
    assert.match(JSON.stringify(await renderHxoa(s)), /"title":"隧道在跑, 但公网自检失败"/, "hxoad 自测不通时接入段顶上黄色提示, 隧道在跑时点明不是进程挂了");
    reach.ok = true;
  });
});

test("连接提示先测公网 (#628): 不通给一屏红色提示, 只能 仍然复制 或 返回; 新建令牌同样先测; 界面里没有密钥", async () => {
  await withFetch([], async () => {
    const s = hxoa(memSql());
    const c = await s.add({ name: "VPS", base: "https://h.example", token: TOKEN }, 1);
    probe.down = true;
    try {
      const r = await actHxoa(s, "prompt", { conn: c.id, tok: "c3d4" });
      assert.equal(r?.copy, undefined, "不通就不复制");
      const v = r!.view!;
      expectView(v, { slot: "app.page" });
      const text = JSON.stringify(v);
      assert.match(text, /公网现在连不上, 粘贴给 AI 也连不进来/);
      assert.match(text, /Cloudflare 找不到在线的隧道/);
      assert.ok(!text.includes(SECRET) && !text.includes(TOKEN));
      const sec = v.nodes[0] as Extract<PNode, { t: "section" }>;
      const acts = (sec.nodes.find((n) => n.t === "actions") as Extract<PNode, { t: "actions" }>).items;
      assert.deepEqual(acts.map((a) => [a.call, a.label]), [["refresh", "返回"], ["promptAnyway", "仍然复制"]], "退路在左, 动作在右 (confirm.md 第 4 条)");
      assert.deepEqual(await actHxoa(s, "promptAnyway", acts[1]!.args!), { copy: `hxoa --login ${SECRET}`, toast: "已复制, 但公网现在不通, AI 暂时连不进来" });
      const made = await actHxoa(s, "addToken", { conn: c.id, ws: "a1b2", label: "claude" });
      assert.equal(made?.copy, undefined);
      assert.match(JSON.stringify(made?.view), /已建令牌.*claude/);
      assert.ok(!JSON.stringify(made?.view).includes(SECRET));
    } finally {
      probe.down = false;
    }
    const ok = await actHxoa(s, "addToken", { conn: c.id, ws: "a1b2", label: "claude" });
    assert.equal(ok?.copy, `hxoa --login ${SECRET}`);
    assert.match(ok?.toast ?? "", /公网已验证可达 .*已建令牌 claude/);
  });
});

test("公网探测超时 (#634): 写 \"超时 (n 秒)\" 不写 \"0 ms\"; 没测出用时就不写用时", async () => {
  assert.equal(reachTook({ ms: 0 }), undefined);
  assert.equal(reachTook({ ms: 123 }), "123 ms");
  assert.equal(reachTook({ ms: 0, timeout: true }), `超时 (${PROBE_MS / 1000} 秒)`);
  await withFetch([], async () => {
    const s = hxoa(memSql());
    const c = await s.add({ name: "VPS", base: "https://h.example", token: TOKEN }, 1);
    probe.hang = true;
    try {
      const chk = await s.probe(c.id);
      assert.equal(chk.ok, false);
      assert.equal(chk.timeout, true);
      const text = JSON.stringify((await actHxoa(s, "prompt", { conn: c.id, tok: "c3d4" }))?.view);
      assert.match(text, /"label":"用时","value":"超时 \(8 秒\)"/);
      assert.ok(!/\b0 ms/.test(text));
    } finally {
      probe.hang = false;
    }
  });
});

test("建连接令牌要密钥 (#612 P7): call 带 secret 时成功回应留下密钥, 报错照删", async () => {
  let ok = true;
  const net = (async () => Response.json(ok ? { ok: true, token: { id: "a7a8", secret: SECRET } } : { ok: false, token: { id: "a7a8", secret: SECRET } }, { status: ok ? 200 : 409 })) as typeof fetch;
  const s = new HxoaHub(env, memSql(), OWNER, net).of(OWNER);
  const call = (secret?: boolean) => s["call"]("https://h.example", TOKEN, "POST", "/workspaces/a1b2/tokens", { body: { label: "x" }, ...(secret ? { secret } : {}) });
  assert.deepEqual(await call(true), { ok: true, token: { id: "a7a8", secret: SECRET } });
  assert.deepEqual(await call(), { ok: true, token: { id: "a7a8" } }, "不带 secret 照删");
  ok = false;
  await assert.rejects(call(true), (e: unknown) => e instanceof ApiFail && e.status === 409 && !e.message.includes(SECRET));
});

test("Agent 临时工作区收起 (#1063): AIOA 颁发的令牌进默认收起的一段, 行值只数我的; 配对 home 令牌跟着配它的那把走", async () => {
  await withFetch([], async () => {
    const hub = new HxoaHub(env, memSql(), OWNER);
    const s = hub.of(OWNER);
    const c = await s.add({ name: "VPS", base: "https://h.example", token: TOKEN }, 1);
    const issued = () => new Set([...hub.mappings.links(c.id).map((l) => l.tok), ...hub.mappings.unrevoked(c.id)]);
    const plain = rowsOf(await renderHxoa(s, [], issued));
    assert.equal(plain.find((r) => r.title === "ai-dev")!.value, "1 在线 / 共 2", "没有 Agent 令牌时照旧");
    assert.ok(!JSON.stringify(plain).includes("Agent 临时"), "没有就不出这一段");
    hub.mappings.link({ grant: "g1", conn: c.id, tok: "d5d6", ws: "a1b2", owner: OWNER, base: "https://h.example", sealed: "x" }, OWNER);
    const v = await renderHxoa(s, [], issued);
    expectView(v, { slot: "app.page" });
    const ws = rowsOf(v).find((r) => r.title === "ai-dev")!;
    assert.equal(ws.value, "1 在线 / 共 1", "行值只数我的令牌");
    assert.ok(ws.badges?.some((b) => b.text === "Agent 临时 1"));
    const tree = ws.detail!.find((n) => n.t === "tree");
    const fold = tree?.t === "tree" ? tree.nodes[0] : undefined;
    assert.ok(fold && fold.title === "Agent 临时工作区" && fold.open === false && fold.summary?.[0]?.value === "1 个, 0 在线" && fold.rows?.length === 1, "临时的默认收起, 展开能选");
    const mine = ws.detail!.find((n) => n.t === "list");
    assert.deepEqual(mine?.t === "list" && mine.rows.map((r) => r.id), ["t:c3d4"], "我的令牌在外面一眼能选");
    const home = rowsOf(v).find((r) => r.title === "home")!;
    assert.equal(home.value, "0 在线 / 共 1", "我的令牌配对的 home 令牌算我的");
    hub.mappings.link({ grant: "g2", conn: c.id, tok: "c3d4", ws: "a1b2", owner: OWNER, base: "https://h.example", sealed: "x" }, OWNER);
    const allView = await renderHxoa(s, [], issued);
    expectView(allView, { slot: "app.page" });
    const all = rowsOf(allView);
    assert.ok(all.find((r) => r.title === "home")!.badges?.some((b) => b.text === "Agent 临时 1"), "配对它的那把是 Agent 的, home 令牌也收起; home 库段里展开也不超嵌套 (hxoa#87, 原来整页 500)");
  });
});

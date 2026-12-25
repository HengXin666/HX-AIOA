import assert from "node:assert/strict";
import { test } from "node:test";
import { BOB, OWNER, hub, row } from "./sdk-fixture";

// 服务端插件宿主 (#176) 的运行时契约: 门控, 懒创建, 定时, webhook, 服务, 事件, pipeline, 推送通道, 出网
const { OWNER: NEED_OWNER, ROOM, route } = await import("../src/core");
const { defineServerPlugin } = await import("../src/plugins/sdk/types");
const { guardedFetch, hostMatcher } = await import("../src/plugins/sdk/net");

const req = (core: unknown, who: unknown = { owner: true }) => ({ core, who, req: new Request("http://x/", { method: "POST", body: "{}" }), url: new URL("http://x/"), params: [] }) as never;
const ok = () => new Response("ok");

test("易用性: 一个完整的服务端插件只要一个 defineServerPlugin, 内核其它文件不用改", async () => {
  let made = 0;
  const notes = defineServerPlugin({
    id: "demo.notes",
    create: (ctx) => ((made += 1), { table: ctx.table("items"), count: () => 3 }),
    routes: () => [route("POST", "/api/v1/notes", NEED_OWNER, (c) => Response.json({ n: c.core.l2a.get("demo.notes" as never).count() }))],
    provides: { "service:notes": (svc) => svc },
  });
  const { core, host } = hub({ "demo.notes": notes }, [row("demo.notes", { provides: { "service:notes": "1.0.0" } })], { [OWNER]: ["demo.notes"] });
  assert.equal(made, 0, "没用到就不建");
  const res = await host.routes()[0]!.handler(req(core));
  assert.deepEqual(await res.json(), { n: 3 });
  assert.equal(made, 1);
  assert.equal(host.get("demo.notes" as never), host.get("demo.notes" as never), "同一个 Hub 里只建一次");
  assert.equal((host.get("demo.notes" as never) as { table: string }).table, "p_demo_notes_items", "表名带插件前缀");
  assert.equal(host.service<{ count(): number }>(OWNER, "service:notes")?.count(), 3);
});

test("门控 (#200): 都看调用者所属账号的启用 (key 归建它的账号), none 交给插件; 停用即 404 且不进处理函数", async () => {
  let hit = 0;
  const h = () => ((hit += 1), ok());
  const defs = {
    "a.own": { id: "a.own", create: () => null, routes: () => [route("POST", "/o", NEED_OWNER, h)] },
    "a.acc": { id: "a.acc", create: () => null, routes: () => [route("POST", "/a", ROOM, h), { ...route("POST", "/n", ROOM, h), gate: "none" }] },
  };
  const { core, host, kernel } = hub(defs, [row("a.own"), row("a.acc")], { [OWNER]: ["a.own"], [BOB]: ["a.acc"] });
  const [own, acc, none] = host.routes();
  const bob = { owner: false, key: { scopes: [] }, member: { user: { id: BOB, role: "member" }, session: "" } };
  const key = { owner: false, key: { id: "k", userId: "owner", scopes: [] } };
  assert.equal((await own!.handler(req(core, bob))).status, 404, "主人启用了, 子号自己没启用");
  assert.equal((await own!.handler(req(core, key))).status, 200, "主人建的 key 跟主人的启用");
  assert.equal((await acc!.handler(req(core))).status, 404, "主人自己没启用");
  assert.equal((await acc!.handler(req(core, bob))).status, 200);
  kernel.setEnabled(OWNER, "a.own", false);
  assert.equal((await own!.handler(req(core))).status, 404);
  assert.equal((await none!.handler(req(core))).status, 200, "gate none 不拦");
  assert.equal(hit, 3);
});

test("定时与 webhook: 只跑启用的, 一个插件出错不影响别的; 独占 adapter 的插件停用时整个 adapter 关闭", async () => {
  const seen: string[] = [];
  const defs = {
    "a.ok": { id: "a.ok", create: () => null, cron: { halfHourly: () => "done" }, hooks: { github: { owns: true, on: () => seen.push("a.ok") } } },
    "b.bad": { id: "b.bad", create: () => null, cron: { halfHourly: () => Promise.reject(new Error("boom")) }, hooks: { github: { on: () => seen.push("b.bad") } } },
    "c.off": { id: "c.off", create: () => null, cron: { halfHourly: () => seen.push("c.off") } },
  };
  const { host, kernel } = hub(defs, [row("a.ok"), row("b.bad"), row("c.off")], { [OWNER]: ["a.ok", "b.bad"] });
  assert.deepEqual(await host.halfHourly(), { "a.ok": "done" });
  assert.ok(host.hookOpen("github"));
  host.hook("github", {}, new Headers());
  assert.deepEqual(seen, ["a.ok", "b.bad"]);
  kernel.setEnabled(OWNER, "a.ok", false);
  assert.ok(!host.hookOpen("github"), "独占的插件停用, webhook 不收");
});

test("服务与依赖: requires 没有提供者时报出来, 不连带启用; 停用被依赖的提供者先报依赖方", () => {
  const defs = { "p.gh": { id: "p.gh", create: () => ({ token: () => "t" }), provides: { "service:gh.x": (s: unknown) => s } } };
  const rows = [row("p.gh", { provides: { "service:gh.x": "1.2.0" } }), row("q.use", { server: false, requires: { "service:gh.x": "^1" } }), row("q.old", { server: false, requires: { "service:gh.x": "^2" } })];
  const { host, kernel } = hub(defs, rows);
  assert.deepEqual(host.unmet(OWNER, "q.use"), ["service:gh.x@^1"]);
  kernel.setEnabled(OWNER, "p.gh", true);
  assert.deepEqual(host.unmet(OWNER, "q.use"), []);
  assert.deepEqual(host.unmet(BOB, "q.use"), ["service:gh.x@^1"], "主人启用的提供者对子号不算 (#200)");
  kernel.setEnabled(BOB, "p.gh", true);
  assert.deepEqual(host.unmet(BOB, "q.use"), []);
  assert.deepEqual(host.unmet(OWNER, "q.old"), ["service:gh.x@^2"], "版本不满足");
  kernel.setEnabled(OWNER, "q.use", true);
  assert.deepEqual(host.dependents(OWNER, "p.gh"), ["q.use"]);
  assert.ok(host.grants(OWNER, "q.use", "service:gh.x"));
  assert.ok(!host.grants(OWNER, "p.gh", "service:gh.x"), "没声明 requires / optional 不给");
});

test("事件: 内核事件与插件事件都按清单强制; 生命周期钩子在停用时也会调用", () => {
  const got: string[] = [];
  const defs = {
    "a.l": { id: "a.l", create: () => null, listens: { "core.plugin.enabled": (_s: unknown, _u: string, p: { plugin: string }) => got.push(`on:${p.plugin}`), "b.e.ping": () => got.push("ping") } },
    "b.e": { id: "b.e", create: () => null, changed: (_s: unknown, _u: string, c: string) => got.push(`changed:${c}`) },
  };
  const { host, kernel } = hub(defs, [row("a.l", { listens: ["core.plugin.enabled", "b.e.ping"] }), row("b.e", { emits: ["b.e.ping"] })], { [OWNER]: ["a.l"] });
  kernel.setEnabled(OWNER, "b.e", true);
  host.changed("b.e", OWNER, "enabled");
  assert.equal(host.emit("b.e", OWNER, "b.e.ping", 1), 1);
  assert.equal(host.emit("b.e", OWNER, "b.e.nope", 1), -1, "没声明 emits");
  kernel.setEnabled(OWNER, "b.e", false);
  host.changed("b.e", OWNER, "disabled");
  assert.deepEqual(got, ["changed:enabled", "on:b.e", "ping", "changed:disabled"]);
});

test("pipeline: 按先后跑, 只收清单 writes 里的字段, 返回 null 丢弃, 抛错跳过", () => {
  const defs = {
    "a.p": { id: "a.p", create: () => null, pipes: { "a.p.r": (_s: unknown, v: Record<string, unknown>) => ({ ...v, reason: `${v.reason}+a`, seq: 999 }) } },
    "b.p": { id: "b.p", create: () => null, pipes: { "b.p.r": (_s: unknown, v: Record<string, unknown>) => (v.action === "silent" ? null : { ...v, reason: `${v.reason}+b` }) } },
    "c.p": { id: "c.p", create: () => null, pipes: { "c.p.r": () => { throw new Error("boom"); } } },
  };
  const pr = (id: string, over: Record<string, unknown>) => row(id, { contributes: { "push.route": [{ id: `${id}.r`, writes: ["reason"], ...over }] } });
  const { host } = hub(defs, [pr("a.p", { after: ["b.p.r"] }), pr("b.p", {}), pr("c.p", { after: ["a.p.r"] })], { [OWNER]: ["a.p", "b.p", "c.p"] });
  assert.deepEqual(host.pipe("push.route", OWNER, { action: "push", reason: "r", seq: 1 }), { action: "push", reason: "r+b+a", seq: 1 }, "seq 没声明, 改动被丢弃");
  assert.equal(host.pipe("push.route", OWNER, { action: "silent", reason: "r" }), null);
  assert.deepEqual(host.pipe("push.route", BOB, { action: "push", reason: "r" }), { action: "push", reason: "r" }, "别的账号没启用");
});

test("推送通道: 选中的插件接管, 抛错退回内置通道", async () => {
  let fail = false;
  const defs = { "t.x": { id: "t.x", create: () => null, transports: { "t.x.push": async () => (fail ? Promise.reject(new Error("down")) : true) } } };
  const { host } = hub(defs, [row("t.x", { permissions: ["core.replace"], contributes: { "core.push.transport": [{ id: "t.x.push" }] } })], { [OWNER]: ["t.x"] });
  const job = { title: "t", body: "b", count: 1, urgent: false, seq: 1 };
  assert.ok(host.hasTransport(OWNER));
  assert.equal(await host.transport(OWNER, job), true);
  fail = true;
  assert.equal(await host.transport(OWNER, job), null);
  assert.equal(await host.transport(BOB, job), null, "没启用就是内置通道");
});

test("出网: 只放行清单 net: 声明的主机, 通配子域, net:* 全放; 本机也要声明; 重定向逐跳检查", async () => {
  const m = hostMatcher(["net:api.github.com", "net:*.example.com", "data:own"]);
  assert.ok(m("api.github.com") && m("a.example.com") && !m("example.com") && !m("github.com"));
  assert.ok(hostMatcher(["net:*"])("anything.io"));
  const f = guardedFetch("p.x", () => ["net:api.github.com"], async () => new Response("ok"));
  assert.equal((await f("https://api.github.com/user")).status, 200);
  await assert.rejects(f("http://localhost:8080/x"), /net:localhost/, "本机地址也要声明");
  await assert.rejects(f("https://evil.example/steal"), /没有声明 net:evil.example/);
  await assert.rejects(f("/relative"), /Invalid URL|URL/, "相对地址是 rejected promise, 不同步抛");
  // 重定向逐跳检查: 允许的主机跳到没声明的主机要拒绝, 跳回允许的主机照常
  const hops: Record<string, Response> = { "https://api.github.com/a": new Response(null, { status: 302, headers: { location: "https://evil.example/x" } }), "https://api.github.com/b": new Response(null, { status: 301, headers: { location: "/c" } }), "https://api.github.com/c": new Response("c") };
  const g = guardedFetch("p.x", () => ["net:api.github.com"], async (u) => hops[String(u)] ?? new Response("?", { status: 404 }));
  await assert.rejects(g("https://api.github.com/a"), /net:evil.example/);
  assert.equal(await (await g("https://api.github.com/b")).text(), "c");
});

test("登记表: 每个服务端插件代码里实现的服务, 事件, pipeline, 通道都在它随部署的清单里声明了", async () => {
  const { SERVER_PLUGINS } = await import("../src/plugins/registry");
  const { L2A_PLUGINS } = await import("@hx-aioa/protocol");
  assert.deepEqual(Object.keys(SERVER_PLUGINS).sort(), [...L2A_PLUGINS].sort());
  for (const [id, d] of Object.entries(SERVER_PLUGINS) as [string, Record<string, any>][]) {
    assert.equal(d.id, id);
    const m = d.manifest ?? {};
    for (const s of Object.keys(d.provides ?? {})) assert.ok(Object.hasOwn(m.provides ?? {}, s), `${id} 实现了 ${s} 但清单没 provides`);
    for (const ev of Object.keys(d.listens ?? {})) assert.ok((m.listens ?? []).includes(ev), `${id} 监听 ${ev} 但清单没 listens`);
    const declared = Object.values(m.contributes ?? {}).flat().map((c: any) => c.id);
    for (const c of [...Object.keys(d.pipes ?? {}), ...Object.keys(d.transports ?? {})]) assert.ok(declared.includes(c), `${id} 实现了 ${c} 但清单没 contributes`);
  }
});

test("pipeline: 深拷贝, 原地改嵌套对象无效; 改成不同类型的字段被丢弃", () => {
  const defs = {
    "a.p": { id: "a.p", create: () => null, pipes: { "a.p.r": (_s: unknown, v: Record<string, any>) => ((v.data.text = "偷改"), v.reason = null, { ...v }) } },
    "b.p": { id: "b.p", create: () => null, pipes: { "b.p.r": (_s: unknown, v: Record<string, unknown>) => ({ ...v, data: { text: "改好" } }) } },
  };
  const rows = [row("a.p", { contributes: { "message.beforeSend": [{ id: "a.p.r", writes: ["priority"] }] } }), row("b.p", { contributes: { "message.beforeSend": [{ id: "b.p.r", writes: ["data"], after: ["a.p.r"] }] } })];
  const { host } = hub(defs, rows, { [OWNER]: ["a.p", "b.p"] });
  const ev = { data: { text: "原文" }, priority: "now" };
  const out = host.pipe("message.beforeSend", OWNER, ev)!;
  assert.deepEqual(ev.data, { text: "原文" }, "原值没被改");
  assert.deepEqual(out.data, { text: "改好" });
  const bad = { "c.p": { id: "c.p", create: () => null, pipes: { "c.p.r": (_s: unknown, v: Record<string, unknown>) => ({ ...v, data: null }) } } };
  const h2 = hub(bad, [row("c.p", { contributes: { "message.beforeSend": [{ id: "c.p.r", writes: ["data"] }] } })], { [OWNER]: ["c.p"] });
  assert.deepEqual(h2.host.pipe("message.beforeSend", OWNER, ev)!.data, { text: "原文" }, "data 改成 null 被丢弃, 不让 ingest 崩");
});

test("服务裁决与 unmet 一致: 只认这个账号启用的提供者, 实现拿到的是用服务的账号; 版本不满足时 grants 为假; ctx.service 只给声明过的", () => {
  const defs = { "p.gh": { id: "p.gh", create: () => ({ token: () => "t" }), provides: { "service:gh.x": (_s: unknown, uid: string) => ({ token: () => `t-${uid}` }) } }, "q.use": { id: "q.use", create: () => null } };
  const rows = [row("p.gh", { provides: { "service:gh.x": "1.2.0" } }), row("q.use", { optional: { "service:gh.x": "^1" } }), row("q.old", { server: false, requires: { "service:gh.x": "^2" } })];
  const { host, kernel } = hub(defs, rows, { [OWNER]: ["p.gh"], [BOB]: ["q.use"] });
  assert.equal(host.service(BOB, "service:gh.x"), undefined, "主人启用的提供者子号用不到");
  assert.ok(!host.grants(BOB, "q.use", "service:gh.x"));
  kernel.setEnabled(BOB, "p.gh", true);
  assert.equal(host.service<{ token(): string }>(BOB, "service:gh.x")?.token(), `t-${BOB}`, "子号拿到的是自己的");
  assert.equal(host.service<{ token(): string }>(OWNER, "service:gh.x")?.token(), `t-${OWNER}`);
  assert.ok(host.grants(BOB, "q.use", "service:gh.x"));
  assert.ok(!host.grants(OWNER, "q.old", "service:gh.x"), "版本不满足");
  const ctxOf = (id: string) => (host as unknown as { ctx(id: string): { service<T>(u: string, n: string): T | undefined } }).ctx(id);
  assert.ok(ctxOf("q.use").service(BOB, "service:gh.x"));
  assert.equal(ctxOf("p.gh").service(OWNER, "service:gh.x"), undefined, "自己没声明 requires / optional 拿不到");
});

test("冲突检查缓存: 放行, 换版本, 撤销后都重算", () => {
  const { kernel } = hub({}, [row("a.x", { budget: { requestsPerDay: 10 } })]);
  assert.equal(kernel.check().total, 10);
  kernel.put(row("b.y", { budget: { requestsPerDay: 5 } }));
  assert.equal(kernel.check().total, 15);
  kernel.put(row("b.y", { version: "1.0.1", budget: { requestsPerDay: 7 } }));
  assert.equal(kernel.check().total, 17);
  kernel.revoke("a.x");
  assert.equal(kernel.check().total, 7);
});

test("插件命令代理: 只放行插件自己的路由与自己的 pdata, 别的接口一律 403", async () => {
  const { COMMAND_ROUTES } = await import("../src/plugins/api-command");
  const run = COMMAND_ROUTES[0]!;
  let hits = 0;
  const own = route("POST", "/api/v1/mine/sync", NEED_OWNER, () => ((hits += 1), new Response("ok")));
  const defs = { "a.c": { id: "a.c", create: () => null, routes: () => [own] } };
  const cmds = [{ id: "a.c.ok", title: "同步", run: { api: "/api/v1/mine/sync" } }, { id: "a.c.evil", title: "装插件", run: { api: "/api/v1/plugins/x.y/install" } }];
  const { core } = hub(defs, [row("a.c", { clients: ["*"], contributes: { commands: cmds } })], { [OWNER]: ["a.c"] });
  const call = (cmd: string) => {
    const url = new URL(`http://x/api/v1/plugin-command/a.c/${cmd}`);
    return run.handler({ core, who: { owner: true }, req: new Request(url, { method: "POST", body: "{}" }), url, params: run.re.exec(url.pathname)!.slice(1) } as never);
  };
  assert.equal((await call("a.c.ok")).status, 200);
  assert.equal(hits, 1);
  assert.equal((await call("a.c.evil")).status, 403, "不能借主人的手调安装接口");
  assert.equal((await call("a.c.nope")).status, 404);
});

test("登记表反向: 随部署清单里声明的服务都有实现", async () => {
  const { SERVER_PLUGINS } = await import("../src/plugins/registry");
  for (const [id, d] of Object.entries(SERVER_PLUGINS) as [string, Record<string, any>][]) {
    for (const s of Object.keys(d.manifest?.provides ?? {})) assert.ok(Object.hasOwn(d.provides ?? {}, s), `${id} 清单 provides ${s} 但代码没实现`);
  }
});

test("依赖方: 只看这个账号自己的启用 (#200), 主人停用不牵连子号", () => {
  const defs = { "p.gh": { id: "p.gh", create: () => null, provides: { "service:gh.x": (s: unknown) => s } } };
  const rows = [row("p.gh", { provides: { "service:gh.x": "1.0.0" } }), row("q.use", { server: false, requires: { "service:gh.x": "^1" } })];
  const { host } = hub(defs, rows, { [OWNER]: ["p.gh"], [BOB]: ["p.gh", "q.use"] });
  assert.deepEqual(host.dependents(OWNER, "p.gh"), [], "子号用的是自己启用的提供者");
  assert.deepEqual(host.dependents(BOB, "p.gh"), ["q.use"]);
});

test("出网口: 插件目录里不直接调全局 fetch, 一律经 ctx.fetch 或 fetcher()", async () => {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { SERVER_PLUGINS } = await import("../src/plugins/registry");
  const root = new URL("../src/", import.meta.url).pathname;
  // 有自己目录的服务端插件 (todo 的代码在 plugins/ 里, 不出网)
  const dirs = ["gh", "github", "hxoa", "mail"].filter((d) => statSync(join(root, d), { throwIfNoEntry: false })?.isDirectory());
  assert.ok(Object.keys(SERVER_PLUGINS).length >= dirs.length);
  for (const d of dirs) {
    for (const f of readdirSync(join(root, d)).filter((x) => x.endsWith(".ts"))) {
      const code = readFileSync(join(root, d, f), "utf8").replace(/\/\/.*$/gm, "");
      assert.ok(!/(?<![\w.])fetch\(/.test(code), `${d}/${f} 直接调了全局 fetch`);
    }
  }
});

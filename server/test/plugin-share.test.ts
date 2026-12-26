import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { SHARE_INVITE_TTL_MS, SYSTEM_CHANNEL, TODO_COLL, TODO_PLUGIN, selfChannel, type ShareChange } from "@hx-aioa/protocol";
import { SHARE_ROUTES } from "../src/plugins/api-shares";
import { PDATA_ROUTES } from "../src/plugins/api-pdata";
import { AllowStore } from "../src/plugins/allow-store";
import { forgetAccount } from "../src/plugins/forget";
import { purgeL2a } from "../src/plugins/l2a";
import { PluginKernel } from "../src/plugins/kernel";
import { PDataStore } from "../src/plugins/pdata";
import { PluginHost } from "../src/plugins/sdk/host";
import { PluginSettings } from "../src/plugins/settings";
import { ShareStore } from "../src/plugins/share-store";
import { sweepShares } from "../src/plugins/share-svc";
import { todoPlugin } from "../src/plugins/todo-plugin";
import { TodoStore } from "../src/plugins/todos";
import { OWNER_UID, call, chatCore, memberWho, ownerWho } from "./chat-core";
import { row } from "./sdk-fixture";

// #204: 通用共享与邀请, 待办按分区共享作为第一个接入的插件
const BOB = "u_bob";
const CAROL = "u_carol";
const AREA = "生活";
const manifest = JSON.parse(readFileSync(new URL("../../plugins/hengxin666.todo/plugin.json", import.meta.url), "utf8"));
const P = TODO_PLUGIN;
const ROUTES = [...SHARE_ROUTES, ...PDATA_ROUTES];
const fill = (path: string, ...args: string[]) => args.reduce((p, a) => p.replace(/\{[^}]+\}/, encodeURIComponent(a)), path);

function world() {
  const t = chatCore([BOB, CAROL]);
  const kernel = new PluginKernel(new AllowStore(t.sql));
  kernel.put(row(P, { ...manifest }));
  const pdata = new PDataStore(t.sql);
  const events: { uid: string; p: ShareChange }[] = [];
  const def = {
    ...todoPlugin,
    create: () => ({ todos: new TodoStore(t.sql, pdata, () => OWNER_UID, (fn) => fn()), remind: { kick: () => undefined } }),
    listens: { ...todoPlugin.listens, "core.share.changed": (_s: unknown, uid: string, p: unknown) => void events.push({ uid, p: p as ShareChange }) },
    manifest: { ...todoPlugin.manifest, listens: [...(todoPlugin.manifest?.listens ?? []), "core.share.changed"] },
  };
  const timers = { set: async () => {}, clear: async () => {} } as never;
  const host = new PluginHost({ [P]: def } as never, {} as never, t.sql, {} as never, () => t.core, timers);
  Object.assign(t.core, {
    kernel,
    l2a: host,
    pdata,
    psettings: new PluginSettings(t.sql),
    shares: new ShareStore(t.sql),
    registry: { sources: () => [], allow: () => true },
    plugins: { list: () => [] },
    files: { dropGroup: async () => {} },
    spaces: { remove: async () => false },
  });
  (t.core.users as { list?: () => unknown[] }).list = () => [...t.people.values()];
  for (const uid of [OWNER_UID, BOB, CAROL]) kernel.setEnabled(uid, P, true);
  return { ...t, kernel, host, pdata, events };
}

type W = ReturnType<typeof world>;
const todo = (title: string, area = AREA, channel = "plugin-todo") => ({ channel, title, state: "open", prio: 2, created: 1, area });
const seed = (w: W, id: string, body: unknown, acct = OWNER_UID) => w.pdata.put(acct, P, TODO_COLL, id, 0, body);
const who = (uid: string) => (uid === OWNER_UID ? ownerWho : memberWho(uid));
const share = (w: W, from: string, to: string, role = "write", rid = AREA) => api(w.core, who(from), "POST", "/api/v1/shares", { plugin: P, type: "area", rid, member: to, role });
const itemPath = (owner: string, member: string, rid = AREA) => fill("/api/v1/shares/item/{plugin}/{type}/{owner}/{rid}/{member}", P, "area", owner, rid, member);
const coll = (owner?: string, since = 0) => `/api/v1/pdata/${P}/${TODO_COLL}?since=${since}${owner ? `&owner=${owner}` : ""}`;
const put = (w: W, uid: string, id: string, body: unknown, ver = 0, owner = OWNER_UID) => api(w.core, who(uid), "PUT", `/api/v1/pdata/${P}/${TODO_COLL}/${encodeURIComponent(id)}?owner=${owner}`, { ver, body });
// 处理函数抛出的 ApiFail 按状态码返回, 与路由层一致
const api = (core: W["core"], w: Parameters<typeof call>[2], method: string, path: string, body?: unknown) =>
  call(core, ROUTES, w, method, path, body).catch((e: { status?: number; message: string }) => ({ status: e.status ?? 500, etag: null, body: { error: e.message } as Record<string, unknown> }));
const ids = (r: { body: Record<string, unknown> }) => (r.body.items as { id: string; deleted?: true }[]).filter((i) => !i.deleted).map((i) => i.id);

test("邀请 -> 接受 -> 访问: 邀请卡进被邀请人自己的通知群, 接受后 ctx.access 给角色, 插件收到 core.share.changed", async () => {
  const w = world();
  const bobWs = w.connect({ uid: BOB, member: true });
  seed(w, "plugin-todo:a", todo("买菜"));
  const sheet = await api(w.core, ownerWho, "GET", fill("/api/v1/shares/sheet/{plugin}/{type}", P, "area"));
  assert.equal(sheet.status, 200, JSON.stringify(sheet.body));
  assert.deepEqual((sheet.body.resources as { rid: string }[]).map((r) => r.rid), [AREA], "列出所有者有待办的分区");
  assert.deepEqual((sheet.body.people as { id: string }[]).map((p) => p.id).sort(), [BOB, CAROL], "可邀请的账号不含自己");
  const r = await share(w, OWNER_UID, BOB);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const card = w.store.since(0, 10).find((e) => e.channel === selfChannel(BOB, SYSTEM_CHANNEL)); // 进被邀请人自己的收件箱 (#1743)
  assert.ok(card && /邀请你一起编辑 分区 "生活"/.test(String((card.data as { title?: string; text?: string }).text ?? (card.data as { title?: string }).title)), "邀请卡文案由内核生成");
  assert.ok(bobWs.frames.some((f) => f.t === "share_sync"), "被邀请人的界面收到 share_sync");
  const ctx = (w.host as unknown as { ctx(id: string): { access: (...a: string[]) => unknown; shared: (...a: string[]) => unknown[]; members: (...a: string[]) => { state: string }[] } }).ctx(P);
  assert.equal(ctx.access(BOB, "area", AREA, OWNER_UID), null, "没接受前没有访问权");
  assert.equal(ctx.members(OWNER_UID, "area", AREA)[0]!.state, "pending");
  assert.equal((await api(w.core, memberWho(CAROL), "POST", `${itemPath(OWNER_UID, BOB)}/accept`)).status, 403, "别人不能替他接受");
  const ok = await api(w.core, memberWho(BOB), "POST", `${itemPath(OWNER_UID, BOB)}/accept`);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.enabled, true);
  assert.equal(ctx.access(BOB, "area", AREA, OWNER_UID), "write");
  assert.equal(ctx.access(OWNER_UID, "area", AREA), "owner");
  assert.deepEqual(ctx.shared(BOB, "area"), [{ owner: OWNER_UID, rid: AREA, role: "write" }]);
  assert.ok(w.events.some((e) => e.uid === BOB && e.p.role === "write"), "插件收到 core.share.changed");
  const lists = await api(w.core, memberWho(BOB), "GET", "/api/v1/shares");
  assert.equal((lists.body.in as { state: string; ownerName: string }[])[0]!.state, "active");
  assert.equal((await share(w, OWNER_UID, BOB)).status, 409, "不能重复邀请");
});

test("待办试点: 两个子号, 可编辑的能改, 只读的读得到改不了, 没共享的分区看不到; 所有者的改动推给成员", async () => {
  const w = world();
  seed(w, "plugin-todo:a", todo("买菜"));
  seed(w, "plugin-todo:b", todo("修 bug", "开发"));
  for (const [m, role] of [[BOB, "write"], [CAROL, "read"]] as const) {
    assert.equal((await share(w, OWNER_UID, m, role)).status, 200);
    assert.equal((await api(w.core, memberWho(m), "POST", `${itemPath(OWNER_UID, m)}/accept`)).status, 200);
  }
  for (const m of [BOB, CAROL]) assert.deepEqual(ids(await api(w.core, memberWho(m), "GET", coll(OWNER_UID))), ["plugin-todo:a"], "只看到共享的分区");
  assert.deepEqual(ids(await api(w.core, memberWho(BOB), "GET", coll())), [], "自己的那份照旧是自己的");
  const cur = w.pdata.get(OWNER_UID, P, TODO_COLL, "plugin-todo:a")!;
  assert.equal((await put(w, BOB, "plugin-todo:a", { ...todo("买菜和水果") }, cur.ver)).status, 200, "可编辑的能改");
  assert.equal((w.pdata.get(OWNER_UID, P, TODO_COLL, "plugin-todo:a")!.body as { title: string }).title, "买菜和水果", "写进所有者那份");
  const ro = await api(w.core, memberWho(CAROL), "PUT", `/api/v1/pdata/${P}/${TODO_COLL}/plugin-todo:a?owner=${OWNER_UID}`, { ver: cur.ver + 1, body: todo("偷改") }).catch((e: { status: number; message: string }) => ({ status: e.status, body: { error: e.message } }));
  assert.equal(ro.status, 403, "只读的改不了");
  const moved = await put(w, BOB, "plugin-todo:a", todo("挪走", "开发"), cur.ver + 1).catch((e: { status: number }) => ({ status: e.status }));
  assert.equal(moved.status, 403, "不能把待办挪出共享的分区");
  const sneaky = await put(w, BOB, "plugin-todo:b", todo("改别的", AREA), 1).catch((e: { status: number }) => ({ status: e.status }));
  assert.equal(sneaky.status, 403, "不能改没共享的分区里的行");
  const otherGroup = await put(w, BOB, "g1:c", todo("塞进别的群", AREA, "g1")).catch((e: { status: number; message: string }) => ({ status: e.status, body: { error: e.message } }));
  assert.equal(otherGroup.status, 403, "新建只能放进分区已有的群或待办插件群");
  assert.equal((await put(w, BOB, "plugin-todo:new", todo("新的"))).status, 200, "可编辑的能新建");
  const bobWs = w.connect({ uid: BOB, member: true });
  const { pushPData } = await import("../src/plugins/notify");
  pushPData(w.core, OWNER_UID, P, TODO_COLL, 9);
  assert.ok(bobWs.frames.some((f) => f.t === "pdata_sync" && f.owner === OWNER_UID), "所有者的改动带 owner 推给成员");
  const off = await api(w.core, memberWho(BOB), "GET", `/api/v1/pdata/${P}/${TODO_COLL}?owner=${CAROL}`).catch((e: { status: number }) => ({ status: e.status }));
  assert.equal(off.status, 200, "没共享给他的账号: 读到的是空的");
  assert.deepEqual(ids(off as never), []);
});

test("撤销与退出: 删掉授权后读不到, 增量拉时移出共享的行给墓碑", async () => {
  const w = world();
  seed(w, "plugin-todo:a", todo("买菜"));
  for (const m of [BOB, CAROL]) {
    await share(w, OWNER_UID, m);
    await api(w.core, memberWho(m), "POST", `${itemPath(OWNER_UID, m)}/accept`);
  }
  const first = await api(w.core, memberWho(BOB), "GET", coll(OWNER_UID));
  const cur = w.pdata.get(OWNER_UID, P, TODO_COLL, "plugin-todo:a")!;
  w.pdata.put(OWNER_UID, P, TODO_COLL, "plugin-todo:a", cur.ver, todo("买菜", "工作"));
  const inc = await api(w.core, memberWho(BOB), "GET", coll(OWNER_UID, Number(first.body.rev)));
  assert.deepEqual(inc.body.items, [{ id: "plugin-todo:a", ver: cur.ver + 1, rev: Number(first.body.rev) + 1, updated: (inc.body.items as { updated: number }[])[0]!.updated, deleted: true }], "移出共享的行当墓碑");
  w.pdata.put(OWNER_UID, P, TODO_COLL, "plugin-todo:a", cur.ver + 1, todo("买菜"));
  assert.equal((await api(w.core, memberWho(CAROL), "DELETE", itemPath(OWNER_UID, BOB))).status, 403, "别人不能撤");
  const rv = await api(w.core, ownerWho, "DELETE", itemPath(OWNER_UID, BOB));
  assert.equal(rv.body.action, "revoke");
  assert.deepEqual(ids(await api(w.core, memberWho(BOB), "GET", coll(OWNER_UID))), [], "撤销后读不到");
  const lv = await api(w.core, memberWho(CAROL), "DELETE", itemPath(OWNER_UID, CAROL));
  assert.equal(lv.body.action, "leave");
  assert.equal(w.core.shares.list().length, 0);
  assert.ok(w.events.filter((e) => e.p.role === null).length >= 4, "撤销与退出各发给所有者和成员");
  assert.deepEqual(w.core.shares.recent(10).map((l) => l.action).slice(0, 2), ["leave", "revoke"], "审计");
});

test("改角色: 只有所有者, 只能改成声明了的角色", async () => {
  const w = world();
  seed(w, "plugin-todo:a", todo("买菜"));
  await share(w, OWNER_UID, BOB, "read");
  await api(w.core, memberWho(BOB), "POST", `${itemPath(OWNER_UID, BOB)}/accept`);
  assert.equal((await api(w.core, memberWho(BOB), "PATCH", itemPath(OWNER_UID, BOB), { role: "write" }).catch((e: { status: number }) => ({ status: e.status }))).status, 403);
  assert.equal((await api(w.core, ownerWho, "PATCH", itemPath(OWNER_UID, BOB), { role: "admin" }).catch((e: { status: number }) => ({ status: e.status }))).status, 400);
  assert.equal((await api(w.core, ownerWho, "PATCH", itemPath(OWNER_UID, BOB), { role: "write" })).status, 200);
  assert.equal(w.core.shares.access(P, BOB, "area", AREA, OWNER_UID), "write");
});

test("过期: pending 7 天后失效, 接受不了, cron 删掉并记审计", async () => {
  const w = world();
  seed(w, "plugin-todo:a", todo("买菜"));
  await share(w, OWNER_UID, BOB);
  const later = Date.now() + SHARE_INVITE_TTL_MS + 1;
  assert.equal(w.core.shares.list(later).length, 0, "过期的当作不存在");
  const { accept } = await import("../src/plugins/share-svc");
  assert.throws(() => accept(w.core, BOB, { plugin: P, type: "area", rid: AREA, owner: OWNER_UID, member: BOB }, later), (e: { status?: number }) => e.status === 404);
  assert.equal(sweepShares(w.core, later), 1);
  assert.equal(w.core.shares.recent(1)[0]!.action, "expire");
  assert.equal(sweepShares(w.core, later), 0);
});

test("限流: 每天 20 条邀请, 被拒 2 次后 30 天内不能再邀请", async () => {
  const w = world();
  for (let i = 0; i < 21; i++) w.people.set(`u_${i}`, { id: `u_${i}`, name: `u_${i}`, display: `u_${i}`, role: "member", status: "active", created: 1 });
  seed(w, "plugin-todo:a", todo("买菜"));
  for (let i = 0; i < 20; i++) assert.equal((await share(w, OWNER_UID, `u_${i}`)).status, 200);
  const over = await share(w, OWNER_UID, "u_20").catch((e: { status: number; message: string }) => ({ status: e.status, body: { error: e.message } }));
  assert.equal(over.status, 429, "每天最多 20 条");
  const w2 = world();
  seed(w2, "plugin-todo:a", todo("买菜"));
  for (let i = 0; i < 2; i++) {
    await share(w2, OWNER_UID, BOB);
    assert.equal((await api(w2.core, memberWho(BOB), "POST", `${itemPath(OWNER_UID, BOB)}/decline`)).status, 200);
  }
  const cool = await share(w2, OWNER_UID, BOB).catch((e: { status: number; message: string }) => ({ status: e.status, body: { error: e.message } }));
  assert.equal(cool.status, 429);
  assert.match(String(cool.body.error), /暂时不接受/);
  const bad = await share(w2, OWNER_UID, "u_nobody").catch((e: { status: number }) => ({ status: e.status }));
  assert.equal(bad.status, 400, "只能邀请本部署的账号");
  const self = await share(w2, OWNER_UID, OWNER_UID).catch((e: { status: number }) => ({ status: e.status }));
  assert.equal(self.status, 400);
  const keyed = await api(w2.core, { owner: false, key: { id: "k", scopes: [], channels: [] } } as never, "GET", "/api/v1/shares").catch((e: { status: number }) => ({ status: e.status }));
  assert.equal(keyed.status, 403, "key 不能碰共享");
});

test("清理: 删号删他拥有的与收到的, 停用并清除删该插件下的; 别人的不动", async () => {
  const w = world();
  seed(w, "plugin-todo:a", todo("买菜"));
  seed(w, "plugin-todo:x", todo("bob 的"), BOB);
  await share(w, OWNER_UID, BOB);
  await share(w, OWNER_UID, CAROL);
  await share(w, BOB, CAROL);
  assert.equal(w.core.shares.list().length, 3);
  await forgetAccount(w.core, BOB);
  assert.deepEqual(w.core.shares.list().map((s) => [s.owner, s.member]), [[OWNER_UID, CAROL]], "删号: 他的与给他的都删");
  assert.equal(await purgeL2a(w.core, CAROL, P), 1, "停用并清除: 收到的授权也删");
  assert.equal(w.core.shares.list().length, 0);
});

test("没用过共享的部署: 只读路径不建表", () => {
  const w = world();
  const tables = () => w.sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE name LIKE 'share%'").toArray();
  assert.equal(w.core.shares.access(P, BOB, "area", AREA, OWNER_UID), null);
  assert.equal(sweepShares(w.core), 0);
  assert.deepEqual(tables(), []);
});

test("限流: 每个资源最多 20 个成员 (含待接受), 分天发也一样", async () => {
  const w = world();
  for (let i = 0; i < 21; i++) w.people.set(`u_${i}`, { id: `u_${i}`, name: `u_${i}`, display: `u_${i}`, role: "member", status: "active", created: 1 });
  seed(w, "plugin-todo:a", todo("买菜"));
  const { invite } = await import("../src/plugins/share-svc");
  const day = 86_400_000;
  // 分到不同天发, 避开每天 20 条的限制; 都没过期
  const at = (i: number) => Date.now() + i * (day / 4);
  for (let i = 0; i < 20; i++) await invite(w.core, OWNER_UID, { plugin: P, type: "area", rid: AREA, member: `u_${i}`, role: "read" }, at(i));
  await assert.rejects(invite(w.core, OWNER_UID, { plugin: P, type: "area", rid: AREA, member: "u_20", role: "read" }, at(20)), (e: { status?: number; message: string }) => e.status === 429 && /最多 20 个成员/.test(e.message));
});

test("清单与护栏: shares 由检查器校验, 命令的 run.share 要指向声明过的 type, 新增共享算提权", async () => {
  const { checkExtras, trustEscalations } = await import("@hx-aioa/protocol");
  const base = { id: "x.y", api: "2", engines: { aioa: "^2" }, server: true };
  assert.equal(checkExtras({ ...base, shares: [{ type: "board", label: "看板", roles: ["read", "write"] }] }), null);
  assert.match(String(checkExtras({ ...base, server: false, shares: [{ type: "board", label: "看板", roles: ["read"] }] })), /带服务端代码/);
  assert.match(String(checkExtras({ ...base, shares: [{ type: "board", label: "看板", roles: ["admin"] }] })), /roles/);
  assert.match(String(checkExtras({ ...base, shares: [{ type: "b", label: "a", roles: ["read"] }, { type: "b", label: "c", roles: ["read"] }] })), /重复/);
  const cmd = (share: string) => ({ ...base, shares: [{ type: "board", label: "看板", roles: ["read"] }], contributes: { commands: [{ id: "x.y.share", title: "共享", run: { share } }] } });
  assert.equal(checkExtras(cmd("board")), null);
  assert.match(String(checkExtras(cmd("list"))), /run\.share/);
  assert.match(String(checkExtras({ ...base, api: "1", shares: [] })), /api/);
  const m = (shares?: unknown) => ({ id: "x.y", name: "n", summary: "s", version: "1.0.0", readme: "r", prompt: "p", group: { title: "g" }, ...(shares ? { shares } : {}) }) as never;
  assert.deepEqual(trustEscalations(m(), m()), []);
  assert.match(trustEscalations(m(), m([{ type: "board", label: "看板", roles: ["read"] }]))[0]!, /新可共享资源 board/);
  assert.match(trustEscalations(m([{ type: "board", label: "看板", roles: ["read"] }]), m([{ type: "board", label: "看板", roles: ["read", "write"] }]))[0]!, /多了角色 write/);
  assert.deepEqual(trustEscalations(m([{ type: "board", label: "看板", roles: ["read", "write"] }]), m([{ type: "board", label: "板", roles: ["read"] }])), [], "改名词与减角色不算提权");
  assert.ok(trustEscalations({ ...manifest, shares: undefined }, manifest).length > 0, "待办这次加 shares 要手动放行");
});

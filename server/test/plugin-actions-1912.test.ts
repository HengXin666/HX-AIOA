import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER, hub } from "./sdk-fixture";

// #1912: 网盘, 主机, 邮件在清单声明 actions, 经插件动作接口给 Agent; 权限照界面 (写只给主人本人, 主人账号的 events:read key 只读)
const { DRIVE_PLUGIN, HOSTS_PLUGIN, MAIL_PLUGIN } = await import("@hx-aioa/protocol");
const { actionsFor, runAction } = await import("../src/plugins/api-actions");
const { builtinRow } = await import("../src/plugins/builtins");
const { SERVER_PLUGINS } = await import("../src/plugins/registry");
const drive = (await import("../../plugins/hengxin666.drive/plugin.json", { with: { type: "json" } })).default;
const hosts = (await import("../../plugins/hengxin666.hosts/plugin.json", { with: { type: "json" } })).default;
const mail = (await import("../../plugins/hengxin666.mail/plugin.json", { with: { type: "json" } })).default;

const MEMBER = "u-mem";
const HOST = { subject: "box", online: true, seen: 1, info: { hostname: "box" } };
const calls: string[] = [];
// 假 Drive: 令牌根 /, 认 X-Drive-Scope; 列目录给一个文件, 其余回 ok
const fakeDrive = {
  async fetch(req: Request): Promise<Response> {
    const u = new URL(req.url);
    const p = u.pathname.replace("/api/v1", "");
    const scope = req.headers.get("x-drive-scope");
    calls.push(`${req.method} ${p}${req.method === "GET" ? u.search : ` ${await req.text()}`} ${scope ?? ""}`.trim());
    if (p === "/fs/stat") return Response.json({ node: { id: "root" }, path: scope ?? "/" });
    if (p === "/fs/list") return Response.json({ node: { id: "d", kind: "dir" }, children: [{ id: "n1", name: "a.txt", kind: "file", size: 3 }] });
    return Response.json({ ok: true });
  },
};
const env = { CFD_ORIGIN: "https://drive.example", CFD_TOKEN: "hxd_a", CFD_DRIVE_TOKEN: "hxd_w", DRIVE: fakeDrive };

function setup() {
  const defs = { [DRIVE_PLUGIN]: SERVER_PLUGINS[DRIVE_PLUGIN], [HOSTS_PLUGIN]: SERVER_PLUGINS[HOSTS_PLUGIN] };
  const t = hub(defs, [builtinRow(drive, 1), builtinRow(hosts, 1)], { [OWNER]: [DRIVE_PLUGIN, HOSTS_PLUGIN], [MEMBER]: [DRIVE_PLUGIN, HOSTS_PLUGIN] });
  Object.assign(t.core, {
    env,
    metrics: { hostsFrame: () => ({ t: "hosts", hosts: [HOST] }), latestOf: (s: string[]) => Object.fromEntries(s.map((x) => [x, { cpu: 1 }])), latestAll: () => ({ box: { cpu: 1 } }) },
    config: { driveGrants: async () => [{ user: MEMBER, path: "/share", mode: "read", at: 1 }] },
  });
  return t.core;
}
const req = (core: unknown, who: unknown) => ({ core, who, url: new URL("http://x/api/v1/plugin-actions"), params: [], req: new Request("http://x/api/v1/plugin-actions") }) as never;
const owner = { owner: true };
const agentKey = { owner: false, key: { id: "ag", userId: OWNER, scopes: ["events:read"], channels: ["*"] } };
const memberKey = { owner: false, key: { id: "mk", userId: MEMBER, scopes: ["events:read"], channels: ["*"] } };
const member = { owner: false, key: { id: "s", userId: MEMBER, scopes: [], channels: [] }, member: { user: { id: MEMBER, role: "member" } } };
const status = (n: number) => (e: { status: number }) => e.status === n;

test("三个插件清单都声明了 actions, 写动作只有网盘新建文件夹与删邮件, 服务端插件都实现了不写 call 的动作", () => {
  const writes: string[] = [];
  for (const m of [drive, hosts, mail]) {
    const acts = (m.contributes as { actions: { id: string; write?: boolean }[] }).actions;
    assert.ok(acts.length > 0, `${m.id} 要有 actions`);
    for (const a of acts) {
      const short = a.id.slice(m.id.length + 1);
      assert.ok(SERVER_PLUGINS[m.id as keyof typeof SERVER_PLUGINS].actions?.[short], `${a.id} 要有代码实现`);
      if (a.write) writes.push(a.id);
    }
  }
  assert.deepEqual(writes, [`${DRIVE_PLUGIN}.mkdir`, `${MAIL_PLUGIN}.remove`]);
});

test("主人列得到网盘与主机的动作, 写动作标 write; 读动作有返回", async () => {
  const core = setup();
  const list = actionsFor(req(core, owner));
  assert.deepEqual(list.map((a) => `${a.plugin.split(".").pop()}.${a.action}${a.write ? " [写]" : ""}`), ["drive.list", "drive.search", "drive.stats", "drive.mkdir [写]", "hosts.list", "hosts.metrics"]);
  calls.length = 0;
  const files = await runAction(req(core, owner), DRIVE_PLUGIN, "list", { path: "/" });
  assert.deepEqual((files.body as { items: { name: string }[] }).items.map((x) => x.name), ["a.txt"]);
  assert.deepEqual((await runAction(req(core, owner), HOSTS_PLUGIN, "list", {})).body, { hosts: [HOST] });
  assert.deepEqual((await runAction(req(core, owner), HOSTS_PLUGIN, "metrics", { subject: "box" })).body, { metrics: { box: { cpu: 1 } } });
  await runAction(req(core, owner), DRIVE_PLUGIN, "mkdir", { path: "/新" });
  assert.ok(calls.some((c) => c.startsWith('POST /fs/mkdir {"path":"/drive/新"}') || c.startsWith('POST /fs/mkdir {"path":"/新"}')), calls.join("\n"));
});

test("主人账号的 events:read key 只读: 读得到, 写 403; 子号的 key 读不到主人的网盘与主机", async () => {
  const core = setup();
  assert.equal((await runAction(req(core, agentKey), HOSTS_PLUGIN, "list", {})).status, 200);
  assert.equal((await runAction(req(core, agentKey), DRIVE_PLUGIN, "list", {})).status, 200);
  await assert.rejects(runAction(req(core, agentKey), DRIVE_PLUGIN, "mkdir", { path: "/x" }), status(403));
  await assert.rejects(runAction(req(core, memberKey), HOSTS_PLUGIN, "list", {}), status(403));
  await assert.rejects(runAction(req(core, memberKey), DRIVE_PLUGIN, "list", {}), status(403));
});

test("子号照网盘授权: 只读授权读得到授权文件夹, 写 403; 主机不给子号", async () => {
  const core = setup();
  calls.length = 0;
  assert.equal((await runAction(req(core, member), DRIVE_PLUGIN, "list", { path: "/" })).status, 200);
  assert.ok(calls.some((c) => c.includes("/fs/list") && c.endsWith("/drive/share")), calls.join("\n"));
  await assert.rejects(runAction(req(core, member), DRIVE_PLUGIN, "mkdir", { path: "/x" }), status(403));
  await assert.rejects(runAction(req(core, member), HOSTS_PLUGIN, "list", {}), status(403));
});

test("邮件: 主人与主人账号的 events:read key 列得到, 读一封有正文; 删一封只给主人本人", async () => {
  const { FileStore } = await import("../src/files/store");
  const { mailIn } = await import("../src/mail/ingest");
  const { Pipeline } = await import("../src/pipeline");
  const { SenderStore } = await import("../src/senders");
  const { OWNER_UID, chatCore } = await import("./chat-core");
  const { attachMail } = await import("./mail-host");
  const { memSql } = await import("./sql");
  const sql = memSql();
  const t = chatCore([], sql);
  const bucket = { put: async (_k: string, b: string) => ({ size: b.length }), get: async () => null, delete: async () => undefined } as never;
  const config = { settings: async () => ({}), rules: async () => [], tz: async () => "UTC" };
  const files = new FileStore(sql, bucket, undefined);
  Object.assign(t.core, { files, config, pipeline: new Pipeline({} as never, {} as never, t.store, config as never, {} as never, t.core.sockets, {} as never, files, new SenderStore(sql)) });
  attachMail(t.core, sql, OWNER_UID);
  for (const i of [1, 2]) await mailIn(t.core, { from: "noreply@github.com", to: "me@x.io", subject: `周报 ${i}`, text: `hello ${i}`, messageId: `<n${i}@x>`, ts: 1_800_000_000_000 + i }, "cf");
  const key = { owner: false, key: { id: "ag", userId: OWNER_UID, scopes: ["events:read"], channels: ["*"] } };
  const got = await runAction(req(t.core, owner), MAIL_PLUGIN, "list", { limit: 10 });
  const msgs = (got.body as { messages: { id: string }[] }).messages;
  assert.equal(msgs.length, 2);
  assert.equal(((await runAction(req(t.core, key), MAIL_PLUGIN, "list", { q: "周报 1" })).body as { messages: unknown[] }).messages.length, 1);
  const one = (await runAction(req(t.core, key), MAIL_PLUGIN, "read", { id: msgs[0]!.id })).body as { mail: { id: string } };
  assert.equal(one.mail.id, msgs[0]!.id);
  assert.match(JSON.stringify(one.mail), /hello/, "短信的全文在摘要里");
  await assert.rejects(runAction(req(t.core, key), MAIL_PLUGIN, "remove", { id: msgs[0]!.id }), status(403));
  await assert.rejects(runAction(req(t.core, owner), MAIL_PLUGIN, "read", { id: "nope" }), status(404));
});

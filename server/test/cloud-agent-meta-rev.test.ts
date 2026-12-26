import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_ROOT_GROUPS } from "@hx-aioa/protocol";
import { patchAccount } from "../src/cloud-agent/account-ops";
import { CloudAgentService } from "../src/cloud-agent/service";
import { ApiFail } from "../src/http";
import { memSql } from "./sql";

// #975: 写分组树带 baseRev, 远端回 409 stale_rev 时重读, 同一改动在最新树上重放一次, 不覆盖别人的改动
const env = { TOKEN_SECRET: "s3cret" } as never;
const [AIOA] = CLOUD_AGENT_ROOT_GROUPS.map((g) => g.id);
const STALE = () => Response.json({ ok: false, error: { code: "stale_rev", message: "分组已被别处改过 (groupsRev 6)" } }, { status: 409 });

/** 一份三级树快照; extra 是 "别人" 在我们读后新建的组, 各放进一个 Agent (#1098 起没成员的组同步即回收, 空组测不出覆盖) */
const tree = (rev: number | undefined, extra: { id: string; name: string; parentId: string }[] = []) => ({
  groups: [
    ...CLOUD_AGENT_ROOT_GROUPS.map((g) => ({ id: g.id, name: g.name })),
    { id: "g_hark", name: "Hark", parentId: AIOA },
    { id: "g_wait", name: "待命", parentId: "g_hark" },
    { id: "g_run", name: "调度中", parentId: "g_hark" },
    ...extra,
  ],
  bots: [{ id: "bot1", name: "甲", groupId: "g_wait", activeAccountId: "a1" }, ...extra.map((g) => ({ id: `bot_${g.id}`, name: g.name, groupId: g.id, activeAccountId: `acc_${g.id}` }))],
  accounts: { a1: { id: "a1", handle: "me@x.com", platformId: "hark" }, ...Object.fromEntries(extra.map((g) => [`acc_${g.id}`, { id: `acc_${g.id}`, handle: `${g.id}@x.com` }])) },
  ...(rev === undefined ? {} : { groupsRev: rev }),
});

/** 假网关: GET /workspace 按顺序给快照 (用完停在最后一份), POST metadata 按顺序给回应 */
function gateway(snaps: ReturnType<typeof tree>[], posts: Array<() => Response>) {
  const bodies: Array<Record<string, unknown>> = [];
  let g = 0;
  let p = 0;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const k = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.replace("/api/v1", "")}`;
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: snaps[Math.min(g++, snaps.length - 1)] });
    if (k === "GET /accounts") return Response.json({ ok: true, accounts: [{ id: "a1", handle: "me@x.com" }] });
    if (k === "POST /workspace/metadata") {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      const r = posts[p++];
      return r ? r() : Response.json({ ok: true });
    }
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  };
  // 接入时 add 会读一次 /workspace 验令牌, 之后从第一份快照重新给
  const reset = () => {
    g = 0;
    bodies.length = 0;
  };
  return { bodies, reset, fetch: fetch as typeof globalThis.fetch };
}

async function setup(snaps: ReturnType<typeof tree>[], posts: Array<() => Response> = []) {
  const gw = gateway(snaps, posts);
  const s = new CloudAgentService(env, memSql(), "t_gateway", gw.fetch, "t_sent", "t_delivery", "u1");
  const { id } = await s.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  gw.reset();
  return { ...gw, s, id };
}

const groupIds = (body: Record<string, unknown>) => (body.groups as { id: string }[]).map((x) => x.id);
const botGroup = (body: Record<string, unknown>) => (body.bots as { groupId: string }[])[0]?.groupId;
const moveToRun = { agents: [{ id: "bot1", groupId: "g_run" }] };

test("读到 groupsRev 时写入带 baseRev; 老远端没有 rev 就不带", async () => {
  const t = await setup([tree(5)]);
  await t.s.updateWorkspace(t.id, moveToRun);
  assert.equal(t.bodies[0]?.baseRev, 5);
  const old = await setup([tree(undefined)]);
  await old.s.updateWorkspace(old.id, moveToRun);
  assert.equal("baseRev" in (old.bodies[0] ?? {}), false);
});

test("409 stale_rev: 重读最新树, 同一改动重放一次, 别人新建的组保留", async () => {
  const other = { id: "g_other", name: "别人的组", parentId: "g_hark" };
  const t = await setup([tree(5), tree(6, [other])], [STALE]);
  const next = await t.s.updateWorkspace(t.id, moveToRun);
  assert.equal(t.bodies.length, 2, "只重写一次");
  assert.deepEqual(t.bodies.map((b) => b.baseRev), [5, 6], "第二次带新基线");
  assert.ok(groupIds(t.bodies[1]!).includes("g_other"), "别人的组没被覆盖掉");
  assert.equal(botGroup(t.bodies[1]!), "g_run", "我们的改动在新树上重放");
  assert.ok(next.groups.some((g) => g.id === "g_other"));
});

test("连续两次 409: 照原样报 409, 不写第三次", async () => {
  const t = await setup([tree(5), tree(6), tree(7)], [STALE, STALE]);
  await assert.rejects(t.s.updateWorkspace(t.id, moveToRun), (e: unknown) => e instanceof ApiFail && e.status === 409 && e.code === "stale_rev");
  assert.deepEqual(t.bodies.map((b) => b.baseRev), [5, 6]);
});

test("别的错误不重试: 普通 409 与 5xx 都只写一次", async () => {
  const plain = await setup([tree(5)], [() => Response.json({ ok: false, error: { message: "分组不存在" } }, { status: 409 })]);
  await assert.rejects(plain.s.updateWorkspace(plain.id, moveToRun), (e: unknown) => e instanceof ApiFail && e.status === 409 && e.code !== "stale_rev");
  assert.equal(plain.bodies.length, 1);
  const down = await setup([tree(5)], [() => new Response("坏了", { status: 500 })]);
  await assert.rejects(down.s.updateWorkspace(down.id, moveToRun), (e: unknown) => e instanceof ApiFail && e.status === 502);
  assert.equal(down.bodies.length, 1);
});

test("改账号 (patchAccount) 同样带 baseRev 并在落后时重放一次", async () => {
  const other = { id: "g_other", name: "别人的组", parentId: "g_hark" };
  const t = await setup([tree(2), tree(3, [other])], [STALE]);
  const acc = await patchAccount(t.s, t.id, "a1", { groupId: "g_run" });
  assert.deepEqual(t.bodies.map((b) => b.baseRev), [2, 3]);
  assert.ok(groupIds(t.bodies[1]!).includes("g_other"));
  assert.equal(botGroup(t.bodies[1]!), "g_run");
  assert.equal(acc.groupId, "g_run");
});

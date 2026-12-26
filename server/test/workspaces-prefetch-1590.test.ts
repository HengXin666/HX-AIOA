import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CTX_WORKSPACES, type AgentWsList } from "@hx-aioa/protocol";
import { handleCtx } from "../src/ctx/route";
import { PATH_CTX_WORKSPACES_FILL, workspacesViaWorker } from "../src/ctx/workspaces";
import { timing } from "../src/hxoa/logical";
import { BASE as HUB } from "./chat-core";
import { BINDS, LOCAL, SPACES, VPS, setup } from "./hxoa-logical-setup";

// #1590: hxaioa workspaces 读各台 /state 的等待由 Worker 代取, Hub (DO) 只做两拍; 回包与 Hub 自取相同
async function world() {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  t.directAll(g.grant.id);
  const states: string[] = [];
  const workerNet = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (new URL(String(input)).pathname.endsWith("/state")) states.push(new URL(String(input)).origin);
    return t.net(input, init);
  }) as typeof fetch;
  const hubMs = { total: 0, hits: 0 };
  const hub = {
    fetch: async (req: Request) => {
      const t0 = performance.now();
      hubMs.hits++;
      try {
        return await handleCtx(t.core, req, new URL(req.url));
      } finally {
        hubMs.total += performance.now() - t0;
      }
    },
  };
  const viaWorker = async (q = "") => {
    const req = new Request(HUB + PATH_CTX_WORKSPACES + q, { headers: { Authorization: `Bearer ${g.token}` } });
    const res = (await workspacesViaWorker(hub, req, new URL(req.url), new Headers(req.headers), workerNet))!;
    return { status: res.status, body: (await res.json()) as AgentWsList };
  };
  return { t, g, states, hubMs, viaWorker };
}

// 登录串里有新建的连接令牌, 每次不同; 比回包时只比其余字段
const shape = (b: AgentWsList) => JSON.parse(JSON.stringify(b).replace(/hx_conn_t\d+_\w+/g, "TOK")) as AgentWsList;

test("#1590 代取: Worker 读各台 /state, Hub 两拍且不再自己读; 回包与 Hub 自取相同 (一台离线时的离线原因也相同)", async () => {
  const saved = timing.stateMs;
  try {
    const a = await world();
    const direct = shape((await a.t.list(a.g.token)).body);
    // 第一次 Worker 没记着清单: 照原路一拍 (#23241 第四刀), Hub 自己读, 回包头交清单
    const first = await a.viaWorker();
    assert.deepEqual(shape(first.body), direct);
    assert.equal(a.hubMs.hits, 1, "没记着一拍");
    assert.deepEqual(a.states, [], "第一次 Worker 不读");
    a.hubMs.hits = 0;
    const via = await a.viaWorker();
    assert.equal(via.status, 200);
    assert.deepEqual(shape(via.body), direct);
    assert.deepEqual(a.states.sort(), [LOCAL, VPS].sort(), "Worker 读了两台");
    assert.equal(a.hubMs.hits, 1, "记着清单一拍交结果");

    a.t.f.down.add(LOCAL);
    const off = shape((await a.t.list(a.g.token)).body);
    assert.deepEqual(shape((await a.viaWorker()).body), off);
    assert.ok(JSON.stringify(off).includes("连不上"), "离线原因照旧写出");

    // 慢的那台由 Worker 等, Hub 不等: 状态读 300 ms 才回, 超时 150 ms
    a.t.f.down.delete(LOCAL);
    timing.stateMs = 150;
    a.t.f.slow.add(VPS);
    a.t.f.slowMs = 300;
    const t0 = performance.now();
    await a.t.list(a.g.token);
    const directMs = performance.now() - t0;
    a.hubMs.total = 0;
    a.hubMs.hits = 0;
    await a.viaWorker();
    assert.ok(directMs >= 140, `Hub 自取要等超时 (${directMs.toFixed(0)} ms)`);
    assert.ok(a.hubMs.total < directMs / 5, `代取后 Hub 墙钟 ${a.hubMs.total.toFixed(0)} ms, 自取 ${directMs.toFixed(0)} ms`);
  } finally {
    timing.stateMs = saved;
  }
});

test("#1590 内部路径只认 Worker 加的 fill 头; 没有 read 权限问清单也是 403; 外部不带头照原路", async () => {
  const a = await world();
  const url = new URL(HUB + PATH_CTX_WORKSPACES_FILL);
  const bare = await handleCtx(a.t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${a.g.token}` }, body: "{}" }), url);
  assert.equal(bare.status, 404);
  const plain = await a.t.list(a.g.token);
  assert.equal(plain.status, 200);
  assert.ok(plain.body.workspaces.length > 0);
  const ro = await a.t.issue({ perms: ["listen"] });
  const plan = new URL(HUB + PATH_CTX_WORKSPACES);
  const res = await handleCtx(a.t.core, new Request(plan, { headers: { Authorization: `Bearer ${ro.token}`, "X-Aioa-Gw-Plan": "1" } }), plan);
  assert.equal(res.status, 403);
});

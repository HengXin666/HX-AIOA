import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PATH_CTX_WORKSPACES, type AgentWsList } from "@hx-aioa/protocol";
import { handleCtx } from "../src/ctx/route";
import { HEADER_GW_SIDE, workspacesViaWorker } from "../src/ctx/workspaces";
import { timing } from "../src/hxoa/logical";
import { BASE as HUB } from "./chat-core";
import { BINDS, LOCAL, SPACES, VPS, setup } from "./hxoa-logical-setup";

// #1673: Worker 交回的 fill 里, 收回旧连接令牌与补标临时不在 Hub (DO) 里等 hxoad; Hub 回清单时把它们交 Worker 后台做, 结果再短送回记账
const real = { ...timing };
before(() => Object.assign(timing, { stateMs: 40, issueMs: 200, sideMs: 150 }));
after(() => Object.assign(timing, real));

async function world() {
  const t = await setup(structuredClone(SPACES), BINDS);
  const g = await t.issue();
  t.directAll(g.grant.id);
  const hubMs = { last: 0 };
  const hub = {
    fetch: async (req: Request) => {
      const t0 = performance.now();
      try {
        return await handleCtx(t.core, req, new URL(req.url));
      } finally {
        hubMs.last = Math.max(hubMs.last, performance.now() - t0);
      }
    },
  };
  const bg: Promise<unknown>[] = [];
  const viaWorker = async () => {
    hubMs.last = 0;
    const req = new Request(HUB + PATH_CTX_WORKSPACES, { headers: { Authorization: `Bearer ${g.token}` } });
    const res = (await workspacesViaWorker(hub, req, new URL(req.url), new Headers(req.headers), t.net, (p) => bg.push(p)))!;
    return { res, body: (await res.json()) as AgentWsList, hubMs: hubMs.last };
  };
  const drain = async () => {
    while (bg.length) await bg.shift();
  };
  return { t, g, viaWorker, drain };
}

const unmark = (t: Awaited<ReturnType<typeof world>>["t"]) => {
  for (const v of t.f.live.values()) delete v.temp;
};

test("补标挂住: 清单照常回来, Hub 不等补标超时, 回包不带代做头; 补标没成不记标记, 下次成了才记 (#1673)", async () => {
  const w = await world();
  w.t.f.down.add(VPS);
  const first = await w.viaWorker();
  assert.equal(first.res.status, 200);
  await w.drain();
  const links = w.t.hub.mappings.linksByGrant(w.g.grant.id);
  assert.ok(links.length > 0, "先给出登录");
  unmark(w.t);
  w.t.f.hang.add(LOCAL);
  const hung = await w.viaWorker();
  assert.equal(hung.res.status, 200);
  assert.equal(hung.res.headers.get(HEADER_GW_SIDE), null, "代做清单不给调用方");
  assert.match(hung.body.workspaces.find((x) => x.profile === "hx-aioa")?.login ?? "", /--login hx_conn_/, "登录照给");
  assert.ok(hung.hubMs < timing.sideMs, `Hub 墙钟 ${hung.hubMs.toFixed(0)} ms, 不等补标 ${timing.sideMs} ms`);
  await w.drain();
  assert.ok(links.every((l) => !w.t.hub.mappings.flagged(`temp:${l.conn}:${l.tok}`)), "挂住没标成, 不记");
  w.t.f.hang.delete(LOCAL);
  await w.viaWorker();
  await w.drain();
  assert.ok(links.every((l) => w.t.hub.mappings.flagged(`temp:${l.conn}:${l.tok}`)), "标成了记下, 之后不再发");
  assert.ok([...w.t.f.live.values()].every((v) => v.temp), "hxoad 上确实标成临时");
});

test("收回挂住: 撤掉的那把在 Hub 里当场去掉关联, Worker 收不成时记待删 (#1673)", async () => {
  const w = await world();
  w.t.f.down.add(VPS);
  await w.viaWorker();
  await w.drain();
  const before = w.t.hub.mappings.linksByGrant(w.g.grant.id);
  assert.ok(before.length > 0);
  // 主人把映射与直授都改成只剩 HX-Home: HX-AIOA 那把在下一次列清单时收 (prune); 撤光直授走的是 reclaim, 不在 fill 里
  await w.t.bind([{ host: LOCAL, ws: "a2" }]);
  w.t.directAll(w.g.grant.id);
  w.t.f.hang.add(LOCAL);
  const r = await w.viaWorker();
  assert.equal(r.res.status, 200);
  assert.ok(r.hubMs < timing.sideMs, `Hub 墙钟 ${r.hubMs.toFixed(0)} ms, 不等收回 ${timing.sideMs} ms`);
  const gone = before.filter((l) => l.ws === "a1");
  assert.equal(gone.length, 1, JSON.stringify(before));
  assert.ok(!w.t.hub.mappings.linksByGrant(w.g.grant.id).some((l) => l.tok === gone[0]!.tok), "关联当场去掉");
  assert.ok(!w.t.hub.mappings.unrevoked(gone[0]!.conn).includes(gone[0]!.tok), "结果回来前不记待删");
  await w.drain();
  assert.ok(w.t.hub.mappings.unrevoked(gone[0]!.conn).includes(gone[0]!.tok), "收不成记待删, 由补删接着做");
});

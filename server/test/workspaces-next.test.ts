import assert from "node:assert/strict";
import { test } from "node:test";
import { HEADER_GW_NEXT } from "../src/ctx/agents-next";
import { HEADER_GW_FILL, HEADER_GW_PLAN } from "../src/ctx/agents-route";
import { workspacesViaWorker } from "../src/ctx/workspaces";

// #23241: 列工作区记着 Hub 给的下一次 /state 清单就一拍 (直接代取交回), 不再每次先问清单
const U = "https://aioa.example.com/api/v1/ctx/workspaces";
const plan = [{ url: "https://h1.example.com/state", token: "t", ms: 1000 }];

test("第一次两拍, 回包头带下一次清单且不给调用方; 记着后一拍; Hub 不再给清单就忘掉", async () => {
  const seen: Request[] = [];
  let next: unknown = plan;
  const hub = {
    fetch: async (r: Request) => {
      seen.push(r);
      if (r.method === "GET") {
        const res = Response.json({ fetch: plan });
        res.headers.set(HEADER_GW_PLAN, "1");
        return res;
      }
      const res = Response.json({ workspaces: [] });
      if (r.headers.get(HEADER_GW_FILL) === "1" && r.headers.get(HEADER_GW_NEXT) === "1") res.headers.set(HEADER_GW_NEXT, JSON.stringify(next));
      return res;
    },
  };
  const net = (async () => new Response("{}", { status: 200 })) as typeof fetch;
  const cache = new Map<string, { list: typeof plan; at: number }>();
  const call = async (now: number) => {
    const req = new Request(U, { headers: { Authorization: "Bearer x" } });
    return (await workspacesViaWorker(hub, req, new URL(U), new Headers(req.headers), net, () => undefined, cache, now))!;
  };
  const a = await call(1_000);
  assert.deepEqual(seen.map((r) => r.method), ["GET", "POST"]);
  assert.equal(a.headers.get(HEADER_GW_NEXT), null, "下一次清单不给调用方");
  seen.length = 0;
  await call(2_000);
  assert.deepEqual(seen.map((r) => r.method), ["POST"], "记着就一拍");
  next = [];
  seen.length = 0;
  await call(3_000);
  seen.length = 0;
  await call(4_000);
  assert.deepEqual(seen.map((r) => r.method), ["GET", "POST"], "清单空了就回到先问");
});

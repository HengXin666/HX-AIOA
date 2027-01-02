import assert from "node:assert/strict";
import { test } from "node:test";
import { HXOA_RETRY_MS, HxoaDown, HxoaService, setupHxoa } from "../src/hxoa/service";
import { memSql } from "./sql";

// #2612: 读请求撞上 hxoad 重启那几秒的网关 502 空回, 等一会儿重试一次; 写请求与 hxoad 自己回的 JSON 5xx 不重试
const env = { TOKEN_SECRET: "s3cret" } as never;
const ADMIN = "hxadm_abcdefgh12345678";
const HOST = "https://h.example";
const STATE = { ok: true, server: "hxoad/2.40.5", public_url: HOST, workspaces: [] };

function fake(bad: Record<string, (() => Response)[]>) {
  const calls: string[] = [];
  const net = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const k = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.replace("/v1/admin", "")}`;
    calls.push(k);
    const next = bad[k]?.shift();
    if (next) return next();
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.40.5", admin: "aioa", public_url: HOST });
    if (k === "GET /state") return Response.json(STATE);
    if (k === "POST /mkdir") return Response.json({ ok: true, path: "/x/y" });
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  }) as typeof fetch;
  return { calls, net };
}

async function svcOf(h: ReturnType<typeof fake>) {
  HXOA_RETRY_MS.v = 5;
  const sql = memSql();
  setupHxoa(sql, "u1");
  const svc = new HxoaService(env, sql, "u1", h.net);
  const id = (await svc.add({ name: "VPS", base: HOST, token: ADMIN })).id;
  h.calls.length = 0;
  return { svc, id };
}

const gw502 = () => new Response("error code: 502", { status: 502 });

test("#2612 GET 第一次网关 502 空回, 重试一次拿到结果", async () => {
  const h = fake({ "GET /state": [gw502] });
  const { svc, id } = await svcOf(h);
  const s = await svc.state(id);
  assert.equal(s.server, "hxoad/2.40.5");
  assert.deepEqual(h.calls, ["GET /state", "GET /state"]);
});

test("#2612 GET 连着两次 502 仍报连不上, 只重试一次", async () => {
  const h = fake({ "GET /state": [gw502, gw502, gw502] });
  const { svc, id } = await svcOf(h);
  await assert.rejects(svc.state(id), HxoaDown);
  assert.equal(h.calls.length, 2);
});

test("#2612 POST 502 空回不重试", async () => {
  const h = fake({ "POST /mkdir": [gw502] });
  const { svc, id } = await svcOf(h);
  await assert.rejects(svc.mkdir(id, "/x", "y"), HxoaDown);
  assert.deepEqual(h.calls, ["POST /mkdir"]);
});

test("#2612 hxoad 自己回的 JSON 503 不重试", async () => {
  const h = fake({ "GET /state": [() => Response.json({ ok: false, error: "忙" }, { status: 503 })] });
  const { svc, id } = await svcOf(h);
  await assert.rejects(svc.state(id));
  assert.deepEqual(h.calls, ["GET /state"]);
});

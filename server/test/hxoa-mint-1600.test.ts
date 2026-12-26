import assert from "node:assert/strict";
import { test } from "node:test";
import { HxoaService, setupHxoa } from "../src/hxoa/service";
import { memSql } from "./sql";

// #1600: 建连接令牌先用名字直接建, 撞名才读一次整份 /state; 挑出的身份名与先读再建逐字相同
const env = { TOKEN_SECRET: "s3cret" } as never;
const ADMIN = "hxadm_abcdefgh12345678";
const HOST = "https://h.example";

function fakeHxoad(labels: string[], opt: { stateFail?: boolean } = {}) {
  const calls: string[] = [];
  let n = 0;
  const net = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const k = `${init?.method ?? "GET"} ${u.pathname.replace("/v1/admin", "")}`;
    calls.push(k);
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.31.0", admin: "aioa", public_url: HOST });
    if (k === "GET /state") {
      if (opt.stateFail) return Response.json({ ok: false, error: "忙" }, { status: 500 });
      return Response.json({ ok: true, server: "hxoad/2.31.0", public_url: HOST, workspaces: [{ id: "w1", name: "w", path: "/w", workers: true, exec: true, git: true, online: 0, tokens: labels.map((label, i) => ({ id: `o${i}`, label, online: false, ops: 0 })) }] });
    }
    if (k === "POST /workspaces/w1/tokens") {
      const { label } = JSON.parse(String(init?.body)) as { label: string };
      if (labels.includes(label)) return Response.json({ ok: false, error: `已经有叫 ${label} 的连接` }, { status: 409 });
      labels.push(label);
      const id = `t${++n}`;
      return Response.json({ ok: true, token: { id, label, secret: `hx_conn_${id}_0123456789` }, prompt: "p" });
    }
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  }) as typeof fetch;
  return { calls, net, labels };
}

async function svcOf(h: ReturnType<typeof fakeHxoad>) {
  const sql = memSql();
  setupHxoa(sql, "u_owner");
  const svc = new HxoaService(env, sql, "u_owner", h.net);
  const id = (await svc.add({ name: "VPS", base: HOST, token: ADMIN })).id;
  h.calls.length = 0;
  return { svc, id };
}

test("#1600 名字没人用: 直接建, 对 hxoad 0 次 /state, 1 次 POST, 身份名就是它", async () => {
  const h = fakeHxoad(["别人"]);
  const { svc, id } = await svcOf(h);
  const t = await svc.issueToken(id, "w1", "服务端开发-衡砚");
  assert.deepEqual(h.calls, ["POST /workspaces/w1/tokens"]);
  assert.equal(h.labels.at(-1), "服务端开发-衡砚");
  assert.match(t.secret, /^hx_conn_t1_/);
});

test("#1600 名字被占: 被拒一次后读一次 /state, 按原规则挑出 名字-3 (与先读再建相同)", async () => {
  const h = fakeHxoad(["agent", "agent-2"]);
  const { svc, id } = await svcOf(h);
  await svc.issueToken(id, "w1", "agent");
  assert.deepEqual(h.calls, ["POST /workspaces/w1/tokens", "GET /state", "POST /workspaces/w1/tokens"]);
  assert.equal(h.labels.at(-1), "agent-3");
  // 再建一把: 还是只多读一次状态
  h.calls.length = 0;
  await svc.issueToken(id, "w1", "agent");
  assert.equal(h.labels.at(-1), "agent-4");
  assert.equal(h.calls.filter((c) => c === "GET /state").length, 1);
});

test("#1600 撞名且读状态失败: 照原规则逐个加后缀; 一直撞名时最后换唯一名把登录发下来 (#23186)", async () => {
  const h = fakeHxoad(["x", "x-2"], { stateFail: true });
  const { svc, id } = await svcOf(h);
  await svc.issueToken(id, "w1", "x");
  assert.equal(h.labels.at(-1), "x-3");
  const all = fakeHxoad(["y", "y-2", "y-3", "y-4", "y-5", "y-6", "y-7"], { stateFail: true });
  const s2 = await svcOf(all);
  const t = await s2.svc.issueToken(s2.id, "w1", "y");
  assert.ok(t.secret, "不再整单拒掉");
  assert.match(all.labels.at(-1)!, /^y-[0-9a-f]{6}$/);
});

test("#23186 读到的 /state 里没有那个名字 (临时连接折叠) 却撞名: 读过一次后直接换唯一名, 不逐个猜到上限", async () => {
  // agent-5 在 hxoad 里有, 但 state 列不出来 (只列 agent..agent-4)
  const h = fakeHxoad(["agent", "agent-2", "agent-3", "agent-4"]);
  const shown = h.labels.slice();
  h.labels.push("agent-5");
  const net0 = h.net;
  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET" && String(input).endsWith("/state")) {
      const res = await net0(input, init);
      const b = (await res.json()) as { workspaces: { tokens: { label: string }[] }[] };
      b.workspaces[0]!.tokens = b.workspaces[0]!.tokens.filter((t) => shown.includes(t.label));
      return Response.json(b);
    }
    return net0(input, init);
  }) as typeof fetch;
  const { svc, id } = await svcOf({ ...h, net: wrapped });
  const t = await svc.issueToken(id, "w1", "agent");
  assert.ok(t.secret);
  assert.match(h.labels.at(-1)!, /^agent-[0-9a-f]{6}$/);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { HxoaService, setupHxoa } from "../src/hxoa/service";
import { TakenLabels } from "../src/hxoa/push-live";
import { memSql } from "./sql";

// #1613: 建连接令牌挑空名先用内存名单 (列工作区读到的状态, hxoad 推来的令牌事件, 自己建成的), 不在 DO 里读整份 /state; 挑出的名字与读 /state 再挑相同
const env = { TOKEN_SECRET: "s3cret" } as never;
const HOST = "https://h.example";

function fakeHxoad(labels: string[], hidden: string[] = []) {
  const calls: string[] = [];
  let n = 0;
  const net = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const k = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.replace("/v1/admin", "")}`;
    calls.push(k);
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.31.0", admin: "aioa", public_url: HOST });
    if (k === "GET /state") return Response.json({ ok: true, server: "hxoad/2.31.0", public_url: HOST, workspaces: [{ id: "w1", name: "w", path: "/w", workers: true, exec: true, git: true, online: 0, tokens: labels.map((label, i) => ({ id: `o${i}`, label, online: false, ops: 0 })) }] });
    if (k === "POST /workspaces/w1/tokens") {
      const { label } = JSON.parse(String(init?.body)) as { label: string };
      if (labels.includes(label) || hidden.includes(label)) return Response.json({ ok: false, error: `这个工作区已经有叫 ${label} 的连接` }, { status: 400 });
      labels.push(label);
      const id = `t${++n}`;
      return Response.json({ ok: true, token: { id, label, secret: `hx_conn_${id}_0123456789` }, prompt: "p" });
    }
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  }) as typeof fetch;
  return { calls, net, labels };
}

async function svcOf(h: ReturnType<typeof fakeHxoad>, taken: TakenLabels | null) {
  const sql = memSql();
  setupHxoa(sql, "u_owner");
  const svc = new HxoaService(env, sql, "u_owner", h.net);
  svc.labels = taken;
  const id = (await svc.add({ name: "VPS", base: HOST, token: "hxadm_abcdefgh12345678" })).id;
  h.calls.length = 0;
  return { svc, id };
}
const state = (labels: string[]) => ({ workspaces: [{ id: "w1", name: "w", path: "/w", tokens: labels.map((label, i) => ({ id: `o${i}`, label, online: false, ops: 0 })) }] }) as never;
const states = (calls: string[]) => calls.filter((c) => c === "GET /state").length;

test("#1613 名单在 (列工作区读到过): agent 到 agent-34 都占了, 一次 POST 直接建 agent-35, 不读 /state", async () => {
  const used = ["agent", ...Array.from({ length: 33 }, (_, i) => `agent-${i + 2}`)];
  const h = fakeHxoad([...used]);
  const taken = new TakenLabels();
  const { svc, id } = await svcOf(h, taken);
  taken.seed(id, state(used));
  await svc.issueToken(id, "w1", "agent");
  assert.deepEqual(h.calls, ["POST /workspaces/w1/tokens"]);
  assert.equal(h.labels.at(-1), "agent-35");
  // 自己建成的记进名单: 再建一把还是一次 POST
  h.calls.length = 0;
  await svc.issueToken(id, "w1", "agent");
  assert.deepEqual(h.calls, ["POST /workspaces/w1/tokens"]);
  assert.equal(h.labels.at(-1), "agent-36");
});

test("#1613 令牌事件: 推来 created 加进名单, deleted 拿掉, 空出来的低号照原规则先用", async () => {
  const h = fakeHxoad(["agent", "agent-2", "agent-3"]);
  const taken = new TakenLabels();
  const { svc, id } = await svcOf(h, taken);
  taken.seed(id, state(["agent", "agent-2"]));
  taken.event(id, { type: "token", at: 1, server: "x", event: "created", token: { id: "o9", workspace: "w1", label: "agent-3" } });
  await svc.issueToken(id, "w1", "agent");
  assert.equal(h.labels.at(-1), "agent-4");
  // agent-2 被回收: hxoad 推 deleted, 下一把用回 agent-2 (与读 /state 再挑相同)
  h.labels.splice(h.labels.indexOf("agent-2"), 1);
  taken.event(id, { type: "token", at: 2, server: "x", event: "deleted", token: { id: "o1", workspace: "w1", label: "agent-2" } });
  h.calls.length = 0;
  await svc.issueToken(id, "w1", "agent");
  assert.equal(h.labels.at(-1), "agent-2");
  assert.equal(states(h.calls), 0);
});

test("#1613 名单旧了一把 (别处刚建的没推到): 撞一次加上再试, 不读 /state; 连撞两次才读一次", async () => {
  const h = fakeHxoad(["agent", "agent-2"]);
  const taken = new TakenLabels();
  const { svc, id } = await svcOf(h, taken);
  taken.seed(id, state(["agent"]));
  await svc.issueToken(id, "w1", "agent");
  assert.equal(h.labels.at(-1), "agent-3");
  assert.equal(states(h.calls), 0);
  const h2 = fakeHxoad(["x", "x-2", "x-3", "x-4"]);
  const t2 = new TakenLabels();
  const s2 = await svcOf(h2, t2);
  t2.seed(s2.id, state(["x"]));
  await s2.svc.issueToken(s2.id, "w1", "x");
  assert.equal(h2.labels.at(-1), "x-5", "读到真名单后挑的与先读再建相同");
  assert.equal(states(h2.calls), 1);
});

test("#1613 没名单 (冷实例, 没读到过这台): 照 #1600 先建撞名才读一次, 读到的顺手记成名单", async () => {
  const h = fakeHxoad(["agent", "agent-2"]);
  const taken = new TakenLabels();
  const { svc, id } = await svcOf(h, taken);
  await svc.issueToken(id, "w1", "agent");
  assert.deepEqual(h.calls, ["POST /workspaces/w1/tokens", "GET /state", "POST /workspaces/w1/tokens"]);
  assert.equal(h.labels.at(-1), "agent-3");
  h.calls.length = 0;
  await svc.issueToken(id, "w1", "agent");
  assert.deepEqual(h.calls, ["POST /workspaces/w1/tokens"], "之后不再读");
  assert.equal(h.labels.at(-1), "agent-4");
});

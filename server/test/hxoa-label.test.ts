import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { hxoaFreeLabel } = await import("@hx-aioa/protocol");
const { HxoaHub } = await import("../src/hxoa/plugin");
const { ApiFail } = await import("../src/http");

const env = { TOKEN_SECRET: "s3cret" } as never;
const OWNER = "u-owner";
const TOKEN = "hxadm_abcdefgh12345678";
const WS = "a1b2";
const LONG = "a".repeat(32);

/** 假 hxoad: 同工作区身份名唯一 (同 state.go AddToken); hidden 是 /state 里看不到, 建时才撞上的名 (别人并发建的)。 */
function fakeHxoa(labels: string[], hidden: string[] = []) {
  const posts: string[] = [];
  const net = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace("/v1/admin", "");
    const k = `${init?.method ?? "GET"} ${path}`;
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.14.5", admin: "aioa" });
    if (k === "GET /state") return Response.json({ ok: true, workspaces: [{ id: WS, name: "w", path: "/w", tokens: labels.map((label, i) => ({ id: `t${i}`, label })) }] });
    if (k === `POST /workspaces/${WS}/tokens`) {
      const label = String(JSON.parse(String(init?.body)).label);
      posts.push(label);
      if (labels.includes(label) || hidden.includes(label)) return Response.json({ ok: false, error: `这个工作区已经有叫 ${label} 的连接` }, { status: 400 });
      labels.push(label);
      return Response.json({ ok: true, token: { id: `n${posts.length}`, label, secret: "hx_s" }, prompt: "hxoa --login hx_s" });
    }
    return Response.json({ ok: false, error: "没有这个接口" }, { status: 404 });
  }) as typeof fetch;
  return { net, posts };
}

async function svc(labels: string[], hidden: string[] = []) {
  const f = fakeHxoa(labels, hidden);
  const s = new HxoaHub(env, memSql(), OWNER, f.net).of(OWNER);
  const c = await s.add({ name: "本机", base: "https://h.example", token: TOKEN });
  return { s, id: c.id, posts: f.posts };
}

test("空闲身份名: 没占用原样, 占了取 -2 -3, 截到 32 字保住后缀", () => {
  assert.equal(hxoaFreeLabel("agent", []), "agent");
  assert.equal(hxoaFreeLabel("agent", ["agent"]), "agent-2");
  assert.equal(hxoaFreeLabel("agent", ["agent", "agent-2", "agent-3"]), "agent-4");
  assert.equal(hxoaFreeLabel(LONG, [LONG]), `${"a".repeat(30)}-2`);
  const taken = [LONG, ...Array.from({ length: 8 }, (_, i) => `${"a".repeat(30)}-${i + 2}`)];
  assert.equal(hxoaFreeLabel(LONG, taken), `${"a".repeat(29)}-10`, "两位后缀多截一字");
});

test("建令牌重名: 自动取下一个空闲名, 回包与提示用实际名", async () => {
  const t = await svc(["agent", "agent-2"]);
  const r = await t.s.addToken(t.id, WS, "agent");
  assert.equal(r.token.label, "agent-3");
  assert.deepEqual(t.posts, ["agent", "agent-3"], "#1600 先用本名直接建, 撞名才读一次已有令牌, 挑出的名字与先读再建相同");
  assert.equal((await t.s.addToken(t.id, WS, "claude")).token.label, "claude", "不重名原样用");
});

test("并发冲突: hxoad 仍回已经有叫时换下一个重试, 超过次数报原错", async () => {
  const t = await svc(["agent"], ["agent-2", "agent-3"]);
  assert.equal((await t.s.addToken(t.id, WS, "agent")).token.label, "agent-4");
  assert.deepEqual(t.posts, ["agent", "agent-2", "agent-3", "agent-4"]);
  const busy = Array.from({ length: 20 }, (_, i) => `x-${i + 2}`);
  const u = await svc(["x"], busy);
  await assert.rejects(u.s.addToken(u.id, WS, "x"), (e: unknown) => e instanceof ApiFail && e.status === 400 && /已经有叫/.test(e.message));
  assert.equal(u.posts.length, 5, "最多试 5 次");
});

test("云 Agent 自动接入建令牌也去重", async () => {
  const t = await svc(["agent"]);
  const r = await t.s.issueToken(t.id, WS, "agent");
  assert.equal(r.secret, "hx_s");
  assert.deepEqual(t.posts, ["agent", "agent-2"]);
});

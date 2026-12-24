import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import type { Principal } from "../src/core";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID, memberWho, ownerWho } from "./chat-core";
import { G, OTHER, STRANGER, T0, setup, topicOf } from "./topic-core";
import { EXPECTED } from "./topic-twins-expected";

// #1194: 议题接口的两扇门 (人走 /chats/{群}/..., 外接令牌走 /ctx/...) 钉住同一张身份 × 接口 × 输入表的状态码;
// TOPIC_TWINS_DUMP=<文件> 时另把全部回应写出来, 改前改后逐字比对
const MEMBER = "u_mem";
const KEY: Principal = {
  owner: false,
  key: { id: "k_agent", scopes: ["events:read"], channels: [G] } as never,
};
type Hit = { status: number; body: unknown };
type Door = (method: string, path: string, body?: unknown) => Promise<Hit>;

async function world() {
  const t = setup();
  t.people.set(MEMBER, {
    id: MEMBER,
    name: MEMBER,
    display: MEMBER,
    role: "member",
    status: "active",
    created: 1,
  });
  t.rooms.add(G, MEMBER, "member", T0);
  const a = await t.post("登录页白屏了", { ts: T0 });
  await t.post("看着像 SW 缓存", { ts: T0 + 1 });
  const open = async (title: string, room = G) => topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${room}/topics`, { title })).id;
  const main = await open("登录页白屏");
  const other = await open("别的群的事", OTHER);
  await t.post("议题里 控制台 404", { topic: main, ts: T0 + 2 });
  await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/{main}`, {
    now: "查缓存",
  });
  const ids = new Map<string, string>();
  const chat =
    (who: Principal): Door =>
    async (method, path, body) => {
      const r = await t.api(who, method, `/api/v1/chats${path}`, body);
      return { status: r.status, body: r.body };
    };
  const ctx = async (name: string, scope: Parameters<typeof t.grant>[0], perms?: Parameters<typeof t.grant>[1]): Promise<Door> => {
    const r = await t.ctx.store.issue(OWNER_UID, {
      kind: "local",
      name: "助手",
      scope,
      perms: perms ?? ["read", "listen", "send"],
      ttlMs: 86_400_000,
    });
    t.ctx.store.join(t.ctx.store.grant(r.grant.id)!);
    ids.set(r.grant.id, name);
    return async (method, path, body) => {
      const url = new URL(`${BASE}/api/v1/ctx${path}`);
      const res = await handleCtx(
        t.core,
        new Request(url, {
          method,
          headers: { Authorization: `Bearer ${r.token}` },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        }),
        url,
      );
      const text = await res.text();
      return {
        status: res.status,
        body: res.headers.get("Content-Type")?.includes("json") ? JSON.parse(text) : text,
      };
    };
  };
  return { t, a: a.seq, main, other, ids, chat, ctx };
}

// 每个身份把同一组请求走一遍 ({main} {other} {a} {max} 运行时代入); 写请求按顺序改状态, 两次运行顺序一致
const CHAT_CASES: [string, string, unknown?][] = [
  ["GET", `/${G}/topics`],
  ["GET", `/${G}/topics?all=1`],
  ["GET", `/${G}/topics/{main}`],
  ["GET", `/${G}/topics/{main}?before={max}&limit=1`],
  ["GET", `/${G}/topics/999`],
  ["GET", `/${G}/topics/{other}`],
  ["GET", `/${G}/topics/{main}/edits`],
  ["GET", `/${G}/topic-anchor`],
  ["GET", `/${G}/topic-anchor?quote={a}`],
  ["POST", `/${G}/topics`, "x"],
  ["POST", `/${G}/topics`, { title: "新议题" }],
  ["PATCH", `/${G}/topics/{main}`, "x"],
  ["PATCH", `/${G}/topics/999`, { now: "x" }],
  ["PATCH", `/${G}/topics/{main}`, { now: "改一下" }],
  ["POST", `/${G}/topics/{main}/edits/999/revert`],
  ["POST", `/${G}/topics/{main}/edits/1/revert`],
  ["POST", `/${G}/topics/{main}/close`, "x"],
  ["POST", `/${G}/topics/999/close`, { conclusion: "完" }],
];

const j = "format=json";
const CTX_CASES: [string, string, unknown?][] = [
  ["GET", `/topics?room=${G}&${j}`],
  ["GET", `/topics?room=${G}&all=1&${j}`],
  ["GET", `/topics?room=${G}`],
  ["GET", `/topics?room=${OTHER}&${j}`],
  ["GET", `/topics/{main}?${j}`],
  ["GET", `/topics/{main}`],
  ["GET", `/topics/{main}?before={max}&limit=1&${j}`],
  ["GET", `/topics/999?${j}`],
  ["GET", `/topics/{other}?${j}`],
  ["GET", `/topics/{main}/edits`],
  ["GET", `/topic-anchor?room=${G}`],
  ["GET", `/topic-anchor?room=${G}&quote={a}`],
  ["GET", `/topic-anchor?room=${OTHER}`],
  ["POST", `/topics`, "x"],
  ["POST", `/topics`, { title: "没给群" }],
  ["POST", `/topics`, { room: OTHER, title: "别的群" }],
  ["POST", `/topics`, { room: G, title: "令牌开的" }],
  ["PATCH", `/topics/{main}`, "x"],
  ["PATCH", `/topics/999`, { now: "x" }],
  ["PATCH", `/topics/{main}`, { now: "令牌改" }],
  ["POST", `/topics/{main}/edits/999/revert`],
  ["POST", `/topics/{main}/edits/1/revert`],
  ["POST", `/topics/{main}/close`, "x"],
  ["POST", `/topics/999/close`, { conclusion: "完" }],
];

async function run(): Promise<{ table: string; dump: unknown[] }> {
  const w = await world();
  const doors: [string, Door, [string, string, unknown?][]][] = [
    ["主人", w.chat(ownerWho), CHAT_CASES],
    ["成员", w.chat(memberWho(MEMBER)), CHAT_CASES],
    ["陌生人", w.chat(memberWho(STRANGER)), CHAT_CASES],
    ["接入key", w.chat(KEY), CHAT_CASES],
    ["读写令牌", await w.ctx("读写令牌", { kind: "room", channel: G }), CTX_CASES],
    ["只读令牌", await w.ctx("只读令牌", { kind: "room", channel: G }, ["read"]), CTX_CASES],
    ["别群令牌", await w.ctx("别群令牌", { kind: "room", channel: OTHER }), CTX_CASES],
    ["议题令牌", await w.ctx("议题令牌", { kind: "room", channel: G, topic: w.main }), CTX_CASES],
  ];
  const rows: string[] = [];
  const dump: unknown[] = [];
  const evIds = new Map<string, string>();
  for (const [who, door, cases] of doors) {
    for (const [method, path, body] of cases) {
      const real = path
        .replace("{main}", String(w.main))
        .replace("{other}", String(w.other))
        .replace("{a}", String(w.a))
        .replace("{max}", String(Number.MAX_SAFE_INTEGER));
      const hit = await door(method, real, body);
      rows.push(`${who} ${method} ${path}${body === undefined ? "" : ` ${JSON.stringify(body)}`} ${hit.status}`);
      let text = JSON.stringify(hit.body);
      for (const [id, name] of w.ids) text = text.replaceAll(id, name);
      text = text.replace(/e_[0-9a-f]{16}/g, (id) => evIds.get(id) ?? evIds.set(id, `e#${evIds.size}`).get(id)!);
      dump.push({
        who,
        method,
        path,
        status: hit.status,
        body: JSON.parse(text),
      });
    }
  }
  return { table: rows.join("\n"), dump };
}

test("议题两扇门: 身份 × 接口 × 输入的状态码钉住 (人 4 种, 外接令牌 4 种)", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: T0 + 60_000 });
  const { table, dump } = await run();
  const out = process.env.TOPIC_TWINS_DUMP;
  if (out) writeFileSync(out, `${table}\n${JSON.stringify(dump, null, 1)}\n`);
  assert.equal(table, EXPECTED);
});

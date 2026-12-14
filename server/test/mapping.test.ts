import assert from "node:assert/strict";
import { test } from "node:test";

const { bindGroups, resolveMapping, parseMapping, parseMappingStatus, parseMappingScopeKey, mappingScopeKey, resetSession, sessionStep, sessionState, MAPPING_TOKEN_EXPIRES } = await import("@hx-aioa/protocol");

type Mapping = Exclude<ReturnType<typeof parseMapping>, string>;
type Session = Parameters<typeof resetSession>[0];

const T0 = Date.parse("Sat 2026-12-12 01:40 AM (UTC+08:00)");
const PROJECT = "j:aioa";
const DOMAIN = "d_dev";
const ROOM = "g-612";
const place = { project: PROJECT, domain: DOMAIN, channel: ROOM };

const map = (id: string, scope: Mapping["scope"], over: Partial<Mapping> = {}): Mapping => {
  const conn = over.conn ?? "hx1";
  const ws = over.ws ?? "HX-AIOA";
  return { id, scope, owner: "u-owner", created: T0, ...over, binds: [{ conn, ws }], conn, ws };
};
const onProject = map("m-p", { kind: "project", id: PROJECT });
const onDomain = map("m-d", { kind: "domain", id: `d:${DOMAIN}` }, { ws: "HX-AIOA-dev" });
const onRoom = map("m-r", { kind: "room", channel: ROOM }, { ws: "HX-AIOA-612" });

test("只有项目层: 群与域都继承项目", () => {
  assert.deepEqual(resolveMapping([onProject], place), { mapping: onProject, level: "project" });
  assert.deepEqual(resolveMapping([onProject], { project: PROJECT, channel: "g-loose" }), { mapping: onProject, level: "project" });
});

test("覆盖: 域盖项目, 群盖域, 与列表顺序无关", () => {
  assert.deepEqual(resolveMapping([onProject, onDomain], place), { mapping: onDomain, level: "domain" });
  assert.deepEqual(resolveMapping([onRoom, onProject, onDomain], place), { mapping: onRoom, level: "room" });
  assert.deepEqual(resolveMapping([onDomain, onRoom, onProject], place), { mapping: onRoom, level: "room" });
});

test("缺层: 群不在域里时跳过域, 三层都没有返回 null", () => {
  assert.deepEqual(resolveMapping([onDomain, onProject], { project: PROJECT, channel: ROOM }), { mapping: onProject, level: "project" });
  assert.equal(resolveMapping([onDomain], { project: PROJECT, channel: ROOM }), null);
  assert.equal(resolveMapping([], place), null);
});

test("别的项目, 别的域, 别的群的映射不串", () => {
  const others = [map("x1", { kind: "project", id: "j:other" }), map("x2", { kind: "domain", id: "d:d_other" }), map("x3", { kind: "room", channel: "g-other" })];
  assert.equal(resolveMapping(others, place), null);
});

test("同一层有两条时取最新建的", () => {
  const newer = map("m-p2", { kind: "project", id: PROJECT }, { created: T0 + 1 });
  assert.equal(resolveMapping([onProject, newer], place)?.mapping.id, "m-p2");
  assert.equal(resolveMapping([newer, onProject], place)?.mapping.id, "m-p2");
});

test("parseMapping 收好的, 拒坏的", () => {
  for (const m of [onProject, onDomain, onRoom]) assert.deepEqual(parseMapping(JSON.parse(JSON.stringify(m))), m);
  const { binds: _b, ...legacy } = onProject;
  assert.deepEqual(parseMapping(legacy), onProject, "#700 前只有 conn / ws 的行当一个绑定");
  const bad: [string, unknown][] = [
    ["不是对象", "m"],
    ["工作区范围不能挂映射", { ...onProject, scope: { kind: "workspace", id: "w:1" } }],
    ["项目 id 没有 j:", { ...onProject, scope: { kind: "project", id: "aioa" } }],
    ["域 id 没有 d:", { ...onDomain, scope: { kind: "domain", id: DOMAIN } }],
    ["只有前缀", { ...onProject, scope: { kind: "project", id: "j:" } }],
    ["群没有 channel", { ...onRoom, scope: { kind: "room" } }],
    ["旧行没有 conn", { ...onProject, binds: undefined, conn: "" }],
    ["绑定没有 conn", { ...onProject, binds: [{ conn: "", ws: "w" }] }],
    ["绑定是空的", { ...onProject, binds: [] }],
    ["同一个工作区绑两次", { ...onProject, binds: [{ conn: "c", ws: "w" }, { conn: "c", ws: "w" }] }],
    ["created 不是数", { ...onProject, created: "today" }],
  ];
  for (const [why, raw] of bad) assert.equal(typeof parseMapping(raw), "string", why);
});

test("parseMappingStatus 收好的, 拒坏的", () => {
  const ok = {
    online: true,
    checkedAt: T0,
    agents: [
      { tok: "c3d4", grant: "ctx_1", name: "hark/impl", state: "working", planStep: 2, planTotal: 3, ckpt: { phase: "impl", decision: "协议写完", at: "2026-12-11T17:40:00Z" }, branch: "hxoa/oa_2-612-p0", last: T0, session: "ready", gen: 2 },
      { tok: "e5f6", name: "codex", state: "ended" },
    ],
  };
  assert.deepEqual(parseMappingStatus(ok), ok);
  const agent = ok.agents[0]!;
  const bad: [string, unknown][] = [
    ["online 不是布尔", { ...ok, online: "yes" }],
    ["agents 不是数组", { ...ok, agents: {} }],
    ["状态不认识", { ...ok, agents: [{ ...agent, state: "quiet" }] }],
    ["步数超过总数", { ...ok, agents: [{ ...agent, planStep: 4 }] }],
    ["会话状态不认识", { ...ok, agents: [{ ...agent, session: "maybe" }] }],
    ["会话轮次不是整数", { ...ok, agents: [{ ...agent, gen: 1.5 }] }],
    ["没有名字", { ...ok, agents: [{ ...agent, name: "" }] }],
  ];
  for (const [why, raw] of bad) assert.equal(typeof parseMappingStatus(raw), "string", why);
});

test("地址里的 {scope} 来回一致, 群加 r: 前缀不和项目撞", () => {
  for (const m of [onProject, onDomain, onRoom]) assert.deepEqual(parseMappingScopeKey(mappingScopeKey(m.scope)), m.scope);
  assert.deepEqual(parseMappingScopeKey("r:j:odd"), { kind: "room", channel: "j:odd" });
  for (const k of ["", "r:", "j:", "w:1", "aioa"]) assert.equal(parseMappingScopeKey(k), null, k);
});

test("会话: 第一次发初始化, 之后复用, 版本升级补增量", () => {
  const fresh = { initVersion: 0 };
  const inited = { initVersion: 2, initAt: T0 };
  assert.equal(sessionStep(fresh, 2), "init");
  assert.equal(sessionStep(inited, 2), "reuse");
  assert.equal(sessionStep(inited, 3), "delta");
  assert.deepEqual([sessionState(fresh, 2), sessionState(inited, 2), sessionState(inited, 3)], ["pending", "ready", "stale"]);
});

test("重置会话: gen 加一, 清初始化与网关对话; 不交出旧对话 (旧的一律保留)", () => {
  const gw: Session = { grant: "ctx_1", via: "gateway", gateway: "gw1", agentId: "bot1", accountId: "a1", projectId: "p1", gen: 0, initVersion: 2, initAt: T0 };
  const next = resetSession(gw, T0 + 5);
  assert.deepEqual(next, { grant: "ctx_1", via: "gateway", gateway: "gw1", agentId: "bot1", accountId: "a1", gen: 1, initVersion: 0, resetAt: T0 + 5 });
  assert.equal(sessionStep(next, 2), "init");
  assert.equal(resetSession(resetSession(next, T0 + 6), T0 + 7).gen, 3);
  const manual: Session = { grant: "ctx_2", via: "manual", gen: 4, initVersion: 1, initAt: T0 };
  assert.deepEqual(resetSession(manual, T0 + 5), { grant: "ctx_2", via: "manual", gen: 5, initVersion: 0, resetAt: T0 + 5 });
});

test("映射令牌不过期: 比任何现实时间都大", () => {
  assert.ok(MAPPING_TOKEN_EXPIRES > Date.parse("2999-01-01T00:00:00Z"));
});

test("群信息按工作区分组 (#700): 每个绑定一组, Agent 按所在的接入与工作区归组, 认不出的归第一组; 旧服务端没给 binds 时按映射的绑定", () => {
  const agent = (tok: string, at?: { conn: string; ws: string }) => ({ tok, name: tok, state: "idle" as const, ...at });
  const binds = [
    { conn: "home", ws: "a1", name: "HX-AIOA", host: "本机", note: "主仓" },
    { conn: "vps", ws: "b2", name: "HX-Home", host: "VPS" },
  ];
  const status = {
    online: true,
    binds: [
      { conn: "home", ws: "a1", name: "HX-AIOA", host: "本机", note: "主仓", online: true },
      { conn: "vps", ws: "b2", name: "HX-Home", host: "VPS", online: false },
    ],
    agents: [agent("t1", binds[0]), agent("t2", binds[1]), agent("t3", { conn: "vps", ws: "a1" }), agent("t4")],
  };
  const g = bindGroups(status, binds);
  assert.deepEqual(g.map((x) => [x.bind.name, x.bind.online, x.agents.map((a) => a.tok)]), [["HX-AIOA", true, ["t1", "t3", "t4"]], ["HX-Home", false, ["t2"]]]);
  const old = bindGroups({ online: false, wsName: "HX-AIOA 新名", agents: [agent("t1")] }, binds);
  assert.deepEqual(old.map((x) => x.bind), [
    { conn: "home", ws: "a1", name: "HX-AIOA 新名", host: "本机", note: "主仓", online: false },
    { conn: "vps", ws: "b2", name: "HX-Home", host: "VPS", online: false },
  ]);
  assert.deepEqual(old[0]!.agents.map((a) => a.tok), ["t1"]);
  assert.deepEqual(bindGroups({ online: true, agents: [] }, []), [], "没有绑定就没有组");
});

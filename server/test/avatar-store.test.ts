import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ANIME_PACK, BUILTIN_PACKS, CHAT_SYNC_AVATARS, migrateAvatars, type AvatarPack, type AvatarRef, type LegacyState } from "@hx-aioa/protocol";
import { AVATAR_ROUTES } from "../src/avatar/api";
import { AVATAR_REF_CA_DONE_KEY, AVATAR_REF_DONE_KEY, SETTING_CA_FACES } from "../src/avatar/constants";
import { adoptAvatarBase, adoptAvatarCa } from "../src/avatar/migrate";
import { acctLook, avatarCtx, grantLook, lookShown, srcLook } from "../src/avatar/points";
import { setAvatar } from "../src/avatar/set";
import { AvatarStore, avatarSchema } from "../src/avatar/store";
import type { Core } from "../src/core";
import { doneKeys } from "../src/migrations";
import { call, chatCore, memberWho, ownerWho } from "./chat-core";
import { memSql } from "./sql";

// 头像统一 (#2123): 迁移 (协议样例 protocol/fixtures/avatar-ref/migrate.json), 解析, 用户包, 接口权限
type Case = { name: string; prev: Record<string, AvatarRef>; state: LegacyState; out: { rows: Record<string, AvatarRef>; caDone: boolean; conflicts: string[] }; again: Record<string, AvatarRef> };
const FIX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/avatar-ref/migrate.json", import.meta.url), "utf8")) as { cases: Case[] };
const IMG = (c: string) => c.repeat(24);
const OWNER = "u_owner";

/** 只有迁移与头像接口用到的那几块 Core。 */
function fakeCore(st: LegacyState, prev: Record<string, AvatarRef> = {}) {
  const sql = memSql();
  sql.exec("CREATE TABLE ev_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
  sql.exec("CREATE TABLE ctx_grant (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, uid TEXT NOT NULL, body TEXT NOT NULL)");
  for (const g of st.grants) sql.exec("INSERT INTO ctx_grant VALUES (?, ?, ?, ?)", g.id, `h_${g.id}`, OWNER, JSON.stringify(g));
  avatarSchema(sql);
  const avatars = new AvatarStore(sql);
  for (const [h, r] of Object.entries(prev)) avatars.put(h, r, "user");
  const settings: Record<string, unknown> = { [SETTING_CA_FACES]: st.caFaces };
  const frames: unknown[] = [];
  const agents = st.senders.filter((x) => x.target).map((x) => ({ sourceId: x.sourceId, target: { agentId: "a", ...x.target! } }));
  const core = {
    avatars,
    users: { ownerId: () => OWNER, get: () => null },
    config: { settings: async () => settings, patchSettings: async (p: Record<string, unknown>) => (Object.assign(settings, p), { ...settings }) },
    sockets: { toAllClients: (f: unknown) => frames.push(f), toV1Clients: (f: unknown) => frames.push(f), toEach() {} },
    chats: { chats: () => (agents.length ? [{ channel: "c1", agents }] : []), chat: () => null, avatar: () => new ArrayBuffer(1) },
    pipeline: { senders: { list: () => st.senders.map((x) => ({ sid: x.sourceId, name: x.sourceId, first: 0, last: 0, updated: 0, ...(x.avatar ? { avatar: x.avatar } : {}) })), get: () => null, patch() {} } },
    ctx: { store: { live: () => [], grant: () => null, update() {} } },
    rooms: { members: () => [] },
    l2a: { aspects: () => [] },
  } as unknown as Core;
  return { core, sql, avatars, settings, frames };
}

const rows = (s: AvatarStore) => Object.fromEntries([...s.all()].map(([h, r]) => [h, r.ref]));
const sorted = (o: Record<string, AvatarRef>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

test("协议样例: migrateAvatars 每个样例出 out, 再跑一次 rows 不变", () => {
  for (const c of FIX.cases) {
    const out = migrateAvatars(c.prev, c.state);
    assert.deepEqual(sorted(out.rows), sorted(c.out.rows), c.name);
    assert.equal(out.caDone, c.out.caDone, c.name);
    assert.deepEqual(out.conflicts, c.out.conflicts, c.name);
    assert.deepEqual(sorted(migrateAvatars(out.rows, { ...c.state, done: { base: true, ca: out.caDone } }).rows), sorted(c.again), c.name);
  }
});

test("adoptAvatarRefs 落库: 每个样例两遍结果相同, 与协议样例一致 (本机看板娘走 POST local)", async () => {
  for (const c of FIX.cases) {
    const t = fakeCore(c.state, c.prev);
    const ask = async () => c.state.gatewayAccounts ?? {};
    for (let round = 0; round < 2; round++) {
      if (!doneKeys(t.sql, [AVATAR_REF_DONE_KEY]).size) await adoptAvatarBase(t.core, t.sql, t.avatars);
      if (!doneKeys(t.sql, [AVATAR_REF_CA_DONE_KEY]).size) await adoptAvatarCa(t.core, t.sql, t.avatars, ask);
      for (const [holder, item] of Object.entries(c.state.localMascots ?? {})) await setAvatar(t.core, OWNER, true, { type: "ref", holder: holder as `acct:${string}`, ref: { pack: "builtin.mascot", item }, local: true });
      assert.deepEqual(sorted(rows(t.avatars)), sorted(c.out.rows), `${c.name} 第 ${round + 1} 遍`);
    }
    assert.equal(doneKeys(t.sql, [AVATAR_REF_CA_DONE_KEY]).size, c.out.caDone ? 1 : 0, c.name);
    if (c.out.conflicts.length) assert.deepEqual(t.settings.avatarConflicts, c.out.conflicts);
  }
});

test("两个网关同一 accountId: 各自一行, 改一边不动另一边, caFaces 双写", async () => {
  const t = fakeCore({ grants: [], senders: [], caFaces: { same: IMG("a") } });
  await adoptAvatarBase(t.core, t.sql, t.avatars);
  assert.equal(await adoptAvatarCa(t.core, t.sql, t.avatars, async () => ({ gw: ["same"], gw2: ["same", "x"] })), true);
  assert.deepEqual(t.avatars.get("acct:gw/same"), { photo: IMG("a") });
  assert.deepEqual(t.avatars.get("acct:gw2/same"), { photo: IMG("a") });
  assert.equal((await setAvatar(t.core, OWNER, true, { type: "ref", holder: "acct:gw2/same", ref: { photo: IMG("b") } })).ok, true);
  assert.deepEqual(t.avatars.get("acct:gw/same"), { photo: IMG("a") });
  assert.deepEqual((t.settings[SETTING_CA_FACES] as Record<string, string>).same, IMG("b"));
  assert.ok(t.frames.some((f) => (f as { topic?: string }).topic === CHAT_SYNC_AVATARS));
});

test("网关离线: 第 2 步不打标记, grant 保留自己那行; 下次唤醒网关在线补上并合并", async () => {
  const st: LegacyState = { grants: [{ id: "g1", faceSeed: "s1", target: { gateway: "gw", accountId: "a1" } }], senders: [], caFaces: { a9: IMG("c") } };
  const t = fakeCore(st);
  await adoptAvatarBase(t.core, t.sql, t.avatars);
  assert.equal(await adoptAvatarCa(t.core, t.sql, t.avatars, async () => ({})), false);
  assert.equal(doneKeys(t.sql, [AVATAR_REF_CA_DONE_KEY]).size, 0);
  assert.deepEqual(rows(t.avatars), { "grant:g1": { seed: "s1", span: 61 } });
  assert.equal(await adoptAvatarCa(t.core, t.sql, t.avatars, async () => ({ gw: ["a1", "a9"] })), true);
  assert.deepEqual(sorted(rows(t.avatars)), sorted({ "acct:gw/a1": { seed: "s1", span: 61 }, "acct:gw/a9": { photo: IMG("c") } }));
  const shown = await lookShown(t.core, grantLook({ id: "g1", faceSeed: "s1", target: { gateway: "gw", agentId: "x", accountId: "a1" } }));
  assert.equal(shown?.from.via, "follow", "定 A: 令牌跟账号, 网关列表与群里同一张");
  assert.deepEqual(shown?.shown, (await lookShown(t.core, acctLook("gw", "a1")))?.shown);
});

test("删用户包里一张图: 同包别的图照旧, 指向被删那张的退回默认", async () => {
  const t = fakeCore({ grants: [], senders: [], caFaces: {} });
  const made = await setAvatar(t.core, OWNER, true, { type: "pack", body: { name: "猫", for: "any", items: [IMG("1"), IMG("2"), IMG("3")] } });
  const id = made.pack!.id;
  await setAvatar(t.core, OWNER, true, { type: "ref", holder: "src:s1", ref: { pack: id, item: IMG("1") } });
  await setAvatar(t.core, OWNER, true, { type: "ref", holder: "src:s3", ref: { pack: id, item: IMG("3") } });
  await setAvatar(t.core, OWNER, true, { type: "ref", holder: "src:s2", ref: { pack: id, item: IMG("2") } });
  assert.equal((await setAvatar(t.core, OWNER, true, { type: "pack", id, body: { items: [IMG("1"), IMG("3")] } })).ok, true);
  assert.deepEqual((await lookShown(t.core, srcLook("s1", true)))?.shown, { img: IMG("1") });
  assert.deepEqual((await lookShown(t.core, srcLook("s3", true)))?.shown, { img: IMG("3") });
  assert.equal((await lookShown(t.core, srcLook("s2", true)))?.from.via, "default");
  assert.equal((await setAvatar(t.core, OWNER, true, { type: "pack", id: ANIME_PACK, body: null })).status, 404, "内置包只读");
});

test("内置包加一张 (hashSpan 不变): 没设头像的对象一张不变", async () => {
  const t = fakeCore({ grants: [], senders: [], caFaces: {} });
  const base = await avatarCtx(t.core);
  const anime = BUILTIN_PACKS.find((p) => p.id === ANIME_PACK)!;
  const grown: AvatarPack[] = base.packs.map((p) => (p.id === ANIME_PACK ? { ...p, items: [...anime.items, "anime/62", "anime/63"] } : p));
  for (let i = 0; i < 200; i++) {
    const looks = [grantLook({ id: `g${i}`, ...(i % 2 ? { faceSeed: `seed${i}` } : {}) }), acctLook("gw", `acc${i}`)];
    for (const l of looks) assert.deepEqual((await lookShown(t.core, l, { ...base, packs: grown }))?.shown, (await lookShown(t.core, l, base))?.shown);
  }
});

test("接口权限: 成员能读 state 不能写, 主人能写; ref null 删行回到跟账号", async () => {
  const t = chatCore(["u_b"]);
  const f = fakeCore({ grants: [], senders: [], caFaces: {} });
  Object.assign(t.core, { avatars: f.avatars, config: f.core.config, ctx: f.core.ctx, pipeline: f.core.pipeline });
  t.core.chats.avatar = (() => new ArrayBuffer(1)) as never;
  const body = { holder: "acct:gw/a1", ref: { photo: IMG("d") } };
  const m = await call(t.core, AVATAR_ROUTES, memberWho("u_b"), "PUT", "/api/v1/avatar-state/ref", body);
  assert.equal(m.status, 403);
  assert.equal((await call(t.core, AVATAR_ROUTES, memberWho("u_b"), "POST", "/api/v1/avatar-state/packs", { name: "x", for: "any", items: [] })).status, 403);
  assert.equal((await call(t.core, AVATAR_ROUTES, memberWho("u_b"), "PUT", "/api/v1/avatar-state/defaults", { kind: "agent", pack: null })).status, 403);
  const s = await call(t.core, AVATAR_ROUTES, memberWho("u_b"), "GET", "/api/v1/avatar-state");
  assert.equal(s.status, 200);
  assert.equal(s.body.canEdit, false);
  assert.equal((await call(t.core, AVATAR_ROUTES, ownerWho, "PUT", "/api/v1/avatar-state/ref", body)).status, 200);
  assert.deepEqual(f.avatars.get("acct:gw/a1"), { photo: IMG("d") });
  assert.equal((await call(t.core, AVATAR_ROUTES, ownerWho, "PUT", "/api/v1/avatar-state/ref", { holder: "acct:gw/a1", ref: null })).status, 200);
  assert.equal(f.avatars.get("acct:gw/a1"), null);
  const o = await call(t.core, AVATAR_ROUTES, ownerWho, "GET", "/api/v1/avatar-state");
  assert.equal(o.body.canEdit, true);
  assert.ok((o.body.packs as AvatarPack[]).some((p) => p.id === ANIME_PACK));
});

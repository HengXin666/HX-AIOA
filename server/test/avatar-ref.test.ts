import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BUILTIN_PACKS, migrateAvatars, parseHolder, parseRef, resolveAvatar, type AvatarPack, type AvatarRows, type LegacyState, type ResolveInput } from "@hx-aioa/protocol";

// 头像统一 (#2123, 迁移定 A: 统一成群里那张): 协议的解析与四步迁移按共享样例 protocol/fixtures/avatar-ref 核, 两端与服务端读同一份

const load = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../protocol/fixtures/avatar-ref/${name}.json`, import.meta.url), "utf8")) as T;

type ResolveCase = { name: string; in: Omit<ResolveInput, "packs"> & { packs: string[] }; out: ReturnType<typeof resolveAvatar>; userPacks: AvatarPack[] };
type MigrateCase = { name: string; prev: AvatarRows; state: LegacyState; out: ReturnType<typeof migrateAvatars>; again: AvatarRows };

test("resolveAvatar 按样例: 自己那行 > 跟账号 > 默认包按 key 取 > 交回兜底", () => {
  const { cases } = load<{ cases: ResolveCase[] }>("resolve");
  assert.ok(cases.length >= 5);
  for (const c of cases) {
    const all = [...BUILTIN_PACKS, ...c.userPacks];
    const packs = c.in.packs.map((id) => all.find((p) => p.id === id)).filter((p): p is AvatarPack => !!p);
    assert.deepEqual(resolveAvatar({ ...c.in, packs }), c.out, c.name);
  }
});

test("migrateAvatars 按样例: 四步一次到位, 再跑一次不变 (幂等, 不丢已有的行)", () => {
  const { cases } = load<{ cases: MigrateCase[] }>("migrate");
  assert.ok(cases.length >= 4);
  for (const c of cases) {
    const out = migrateAvatars(c.prev, c.state);
    assert.deepEqual(out, c.out, c.name);
    const again = migrateAvatars(out.rows, { ...c.state, done: { base: true, ca: out.caDone } });
    assert.deepEqual(again.rows, c.again, `${c.name}: 再跑一次`);
    for (const [h, r] of Object.entries(c.prev)) if (!out.conflicts.includes(h)) assert.ok(h in out.rows || Object.values(out.rows).some((x) => JSON.stringify(x) === JSON.stringify(r)), `${c.name}: 原有的 ${h} 不丢`);
  }
});

test("holder 与 ref 解析只认三种形状", () => {
  assert.equal(parseHolder("acct:gw/a1"), "acct:gw/a1");
  assert.equal(parseHolder("grant:g1"), "grant:g1");
  assert.equal(parseHolder("src:sys.gh"), "src:sys.gh");
  assert.equal(parseHolder("acct:gw"), null);
  assert.equal(parseHolder("user:u1"), null);
  assert.deepEqual(parseRef({ photo: "p" }), { photo: "p" });
  assert.deepEqual(parseRef({ pack: "builtin.anime", item: "anime/07" }), { pack: "builtin.anime", item: "anime/07" });
  assert.deepEqual(parseRef({ seed: "s", span: 61 }), { seed: "s", span: 61 });
  assert.equal(parseRef({ photo: "" }), null);
  assert.equal(parseRef(null), null);
});

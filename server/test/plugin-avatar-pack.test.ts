import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ANIME_PACK, avatarPacksError, checkManifest, parseManifest, parsePluginAvatarId, pluginAvatarId, type AvatarPack, type PluginManifest } from "@hx-aioa/protocol";
import { checkAssets } from "../../tools/plugin-index";
import { CHAT_ROUTES } from "../src/api-chats";
import { avatarCtx, grantLook, lookShown } from "../src/avatar/points";
import { AvatarStore, avatarSchema } from "../src/avatar/store";
import type { Core } from "../src/core";
import { chatCore, ownerWho } from "./chat-core";
import type { ReqCtx } from "../src/core";
import { memSql } from "./sql";

// 插件头像包 (#2123 P4): 样例插件 plugins/hengxin666.avatars 的清单与图过 CI 校验; 启用后 avatar.packs 多出它, 图 id 经 GET /avatars/{id} 出图; 停用后选了它的回到默认
const ROOT = new URL("../../plugins/", import.meta.url).pathname;
const ID = "hengxin666.avatars";
const RAW = JSON.parse(readFileSync(new URL(`${ID}/plugin.json`, `file://${ROOT}`), "utf8")) as Record<string, unknown>;
const INDEX = JSON.parse(readFileSync(new URL("index.json", `file://${ROOT}`), "utf8")) as { plugins: { id: string; version: string; assets?: Record<string, string> }[] };
const ENTRY = INDEX.plugins.find((p) => p.id === ID)!;
const CAT = (i: number) => `assets/cat-${i}.webp`;

test("avatarPacks 格式: 1 到 4 包, id 小写, 图只能在 assets/ 下且不重复, 不认多余字段", () => {
  const ok = [{ id: "cats", name: "猫猫", for: "any", items: [CAT(1), CAT(2)] }];
  assert.equal(avatarPacksError(ok), null);
  assert.match(avatarPacksError([])!, /1 到 4/);
  assert.match(avatarPacksError([{ ...ok[0], id: "Cats" }])!, /id/);
  assert.match(avatarPacksError([ok[0], ok[0]])!, /重复/);
  assert.match(avatarPacksError([{ ...ok[0], items: ["../x.webp"] }])!, /assets/);
  assert.match(avatarPacksError([{ ...ok[0], items: [CAT(1), CAT(1)] }])!, /重复/);
  assert.match(avatarPacksError([{ ...ok[0], for: "sender" }])!, /for/);
  assert.match(avatarPacksError([{ ...ok[0], extra: 1 }])!, /只能有/);
  // 校验走清单入口: 坏的 avatarPacks 整个清单不收
  assert.match(String(parseManifest({ ...RAW, avatarPacks: [{ id: "x", name: "x", items: [] }] })), /items/);
});

test("插件包图 id: pa~<插件>~<文件> 往返一致, 别的 id 与越界路径不认", () => {
  const id = pluginAvatarId(ID, CAT(3));
  assert.equal(id, "pa~hengxin666.avatars~cat-3.webp");
  assert.deepEqual(parsePluginAvatarId(id), { plugin: ID, path: CAT(3) });
  assert.equal(parsePluginAvatarId("a".repeat(24)), null);
  assert.equal(parsePluginAvatarId("pa~hengxin666.avatars~../x.webp"), null);
  assert.equal(parsePluginAvatarId("pa~hengxin666.avatars~x.svg"), null);
});

test("样例插件: 清单过校验, 8 张图按图标规格查过, 索引 sha256 与文件一致", () => {
  const m = parseManifest(RAW);
  assert.notEqual(typeof m, "string", String(m));
  assert.deepEqual(checkManifest(RAW, { strict: true }).errors, []);
  const packs = (m as PluginManifest).avatarPacks!;
  assert.equal(packs.length, 1);
  assert.equal(packs[0]!.items.length, 8);
  const errors: string[] = [];
  checkAssets(ROOT, m as PluginManifest, ENTRY, errors);
  assert.deepEqual(errors, []);
  for (const p of packs[0]!.items) assert.equal(ENTRY.assets?.[p], createHash("sha256").update(readFileSync(`${ROOT}${ID}/${p}`)).digest("hex"));
});

/** 只有头像与内核用到的那几块 Core; enabled 控制插件是否启用。 */
function fakeCore(enabled: { on: boolean }) {
  const sql = memSql();
  avatarSchema(sql);
  const avatars = new AvatarStore(sql);
  const kernel = { list: () => (enabled.on ? [{ id: ID }] : []), get: (id: string) => (enabled.on && id === ID ? { manifest: RAW } : undefined) };
  const core = {
    avatars,
    kernel,
    users: { ownerId: () => "u_owner", get: () => null },
    config: { settings: async () => ({}) },
    l2a: { aspects: () => [] },
  } as unknown as Core;
  return { core, avatars };
}

test("启用后 avatar.packs 多出插件包, 选它那张解析成插件图; 停用后包消失, 回到默认包", async () => {
  const on = { on: true };
  const t = fakeCore(on);
  const pack = (await avatarCtx(t.core)).packs.find((p) => p.source === "plugin") as AvatarPack;
  assert.deepEqual({ id: pack.id, name: pack.name, plugin: pack.plugin, for: pack.for, n: pack.items.length }, { id: `${ID}/cats`, name: "猫猫", plugin: ID, for: "any", n: 8 });
  assert.equal(pack.items[2], pluginAvatarId(ID, CAT(3)));
  t.avatars.put("grant:g1", { pack: pack.id, item: pack.items[2]! }, "u_owner");
  const look = grantLook({ id: "g1" });
  assert.deepEqual((await lookShown(t.core, look))?.shown, { img: pack.items[2] });
  on.on = false;
  assert.equal((await avatarCtx(t.core)).packs.some((p) => p.source === "plugin"), false);
  const after = await lookShown(t.core, look);
  assert.notDeepEqual(after?.shown, { img: pack.items[2] });
  assert.equal(after?.from.via, "default");
  assert.equal(after?.from.pack, ANIME_PACK);
});

test("GET /avatars/pa~...: 已启用插件索引里登记的图经插件图代理出图; 没启用, 没登记, 越界都 404", async () => {
  const t = chatCore([]);
  const on = { on: true };
  const bytes = new Uint8Array(readFileSync(`${ROOT}${ID}/${CAT(3)}`));
  const pulled: string[] = [];
  Object.assign(t.core, {
    kernel: { list: () => (on.on ? [{ id: ID }] : []), get: (id: string) => (on.on && id === ID ? { manifest: RAW } : undefined) },
    market: {
      located: async (id: string) => (id === ID ? { src: { id: "official" }, entry: ENTRY } : Promise.reject(new Error("no"))),
      asset: async (_s: unknown, id: string, path: string) => (pulled.push(`${id}/${path}`), bytes),
    },
  });
  const route = CHAT_ROUTES.find((r) => r.method === "GET" && r.re.test("/api/v1/avatars/x"))!;
  const get = async (id: string) => {
    const url = new URL(`https://aioa.test/api/v1/avatars/${encodeURIComponent(id)}`);
    return route.handler({ req: new Request(url), url, params: route.re.exec(url.pathname)!.slice(1), who: ownerWho, core: t.core } as ReqCtx);
  };
  const ok = await get(pluginAvatarId(ID, CAT(3)));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/webp");
  assert.deepEqual(pulled, [`${ID}/${CAT(3)}`]);
  assert.equal((await get(`pa~${ID}~cat-99.webp`)).status, 404);
  assert.equal((await get(`pa~other.plugin~cat-1.webp`)).status, 404);
  on.on = false;
  assert.equal((await get(pluginAvatarId(ID, CAT(3)))).status, 404);
});

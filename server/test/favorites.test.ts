import assert from "node:assert/strict";
import { test } from "node:test";
import type { Favorite } from "@hx-aioa/protocol";
import { CHAT_ROUTES } from "../src/api-chats";
import { ChatStore } from "../src/chat-store";
import type { Principal } from "../src/core";
import { DRIVE_ROUTES } from "../src/drive/api";
import { removeMessage } from "../src/recall";
import { OWNER_UID, call, chatCore, memberWho, ownerWho, said } from "./chat-core";
import { memSql } from "./sql";

const CH = "开发群";
const seqsOf = (r: { body: Record<string, unknown> }) => (r.body.favorites as Favorite[]).map((f) => f.seq);
const favFrames = (frames: Record<string, unknown>[]) => frames.filter((f) => f.t === "chat_sync" && f.topic === "favorites").length;

function room() {
  const t = chatCore(["u_a", "u_b", "u_c"]);
  t.rooms.add(CH, "u_a", "member");
  t.rooms.add(CH, "u_b", "member");
  const m = said(t.store, CH, "你好");
  Object.assign(t.core, { files: { track: async () => undefined } });
  return { ...t, seq: m.seq };
}

test("收藏按账号存: A 看不到也删不掉 B 的收藏, 主人的收藏也各自独立 (#427)", async () => {
  const t = room();
  const a = memberWho("u_a");
  const b = memberWho("u_b");
  assert.equal((await call(t.core, CHAT_ROUTES, a, "PUT", `/api/v1/favorites/${t.seq}`)).status, 200);
  assert.deepEqual(seqsOf(await call(t.core, CHAT_ROUTES, a, "GET", "/api/v1/favorites")), [t.seq]);
  assert.deepEqual(seqsOf(await call(t.core, CHAT_ROUTES, b, "GET", "/api/v1/favorites")), []);
  assert.deepEqual(seqsOf(await call(t.core, CHAT_ROUTES, ownerWho, "GET", "/api/v1/favorites")), []);
  assert.equal((await call(t.core, CHAT_ROUTES, b, "DELETE", `/api/v1/favorites/${t.seq}`)).body.ok, false);
  assert.deepEqual(seqsOf(await call(t.core, CHAT_ROUTES, a, "GET", "/api/v1/favorites")), [t.seq]);
  assert.equal((await call(t.core, CHAT_ROUTES, a, "DELETE", `/api/v1/favorites/${t.seq}`)).body.ok, true);
  assert.deepEqual(seqsOf(await call(t.core, CHAT_ROUTES, a, "GET", "/api/v1/favorites")), []);
});

test("收藏只通知本人的设备", async () => {
  const t = room();
  const owner = t.connect({ uid: OWNER_UID });
  const wa = t.connect({ uid: "u_a", member: true });
  const wb = t.connect({ uid: "u_b", member: true });
  await call(t.core, CHAT_ROUTES, memberWho("u_a"), "PUT", `/api/v1/favorites/${t.seq}`);
  assert.deepEqual([favFrames(wa.frames), favFrames(wb.frames), favFrames(owner.frames)], [1, 0, 0]);
});

test("不是群成员不能收藏 (403), 退群后收藏也不再列出; Agent key 不能收藏", async () => {
  const t = room();
  assert.equal((await call(t.core, CHAT_ROUTES, memberWho("u_c"), "PUT", `/api/v1/favorites/${t.seq}`)).status, 403);
  const key: Principal = { owner: false, key: { id: "k1", scopes: ["events:read"], channels: ["*"] } as never };
  assert.equal((await call(t.core, CHAT_ROUTES, key, "PUT", `/api/v1/favorites/${t.seq}`)).status, 403);
  assert.equal((await call(t.core, CHAT_ROUTES, key, "GET", "/api/v1/favorites")).status, 403);
  await call(t.core, CHAT_ROUTES, memberWho("u_a"), "PUT", `/api/v1/favorites/${t.seq}`);
  t.rooms.remove(CH, "u_a");
  assert.deepEqual(seqsOf(await call(t.core, CHAT_ROUTES, memberWho("u_a"), "GET", "/api/v1/favorites")), []);
});

test("撤回原消息: 所有账号的这条收藏都移除, 只通知收藏过的账号", async () => {
  const t = room();
  await call(t.core, CHAT_ROUTES, memberWho("u_a"), "PUT", `/api/v1/favorites/${t.seq}`);
  await call(t.core, CHAT_ROUTES, ownerWho, "PUT", `/api/v1/favorites/${t.seq}`);
  const wa = t.connect({ uid: "u_a", member: true });
  const wb = t.connect({ uid: "u_b", member: true });
  await removeMessage(t.core, ownerWho, t.seq, "recall");
  assert.deepEqual(await t.chats.favorites("u_a", () => null), []);
  assert.deepEqual(await t.chats.favorites(OWNER_UID, () => null), []);
  assert.deepEqual([favFrames(wa.frames), favFrames(wb.frames)], [1, 0]);
});

test("迁移: 旧的共用收藏表整表归主账号, 重开不重复", async () => {
  const sql = memSql();
  sql.exec("CREATE TABLE fav (seq INTEGER PRIMARY KEY, saved INTEGER NOT NULL, body TEXT NOT NULL)");
  sql.exec("INSERT INTO fav (seq, saved, body) VALUES (7, 1, ?)", JSON.stringify({ id: "m7", ts: 1, src: "张三", text: "旧收藏" }));
  const first = new ChatStore(sql, () => OWNER_UID);
  assert.deepEqual((await first.favorites(OWNER_UID, () => null)).map((f) => [f.seq, f.ev.data]), [[7, { title: "旧收藏", severity: "normal" }]]);
  assert.deepEqual(await first.favorites("u_a", () => null), []);
  const again = new ChatStore(sql, () => OWNER_UID);
  assert.equal((await again.favorites(OWNER_UID, () => null)).length, 1);
  assert.equal(sql.exec("SELECT name FROM sqlite_master WHERE name = 'fav'").toArray().length, 0);
});

test("删号时清掉他的收藏", async () => {
  const t = room();
  await call(t.core, CHAT_ROUTES, memberWho("u_a"), "PUT", `/api/v1/favorites/${t.seq}`);
  t.chats.forgetFavorites("u_a");
  assert.deepEqual(await t.chats.favorites("u_a", () => null), []);
});

// 存网盘: 成员按主人的授权 (#188) 存进自己的文件夹
type DriveCall = { path: string; body?: { toPath?: string } };
function driveSave(who: unknown, grants: unknown[], canSee = true) {
  const calls: DriveCall[] = [];
  const env = {
    TOKEN_SECRET: "k",
    CFD_ORIGIN: "https://save.example",
    CFD_TOKEN: "hxd_aioa",
    CFD_DRIVE_TOKEN: "hxd_whole",
    DRIVE: {
      async fetch(req: Request) {
        const u = new URL(req.url);
        const body = req.headers.get("content-type")?.includes("json") ? await req.json() : undefined;
        calls.push({ path: u.pathname, body });
        if (u.pathname.endsWith("/fs/stat")) return Response.json({ node: { id: "root" }, path: req.headers.get("x-drive-scope") ?? "/" });
        if (u.pathname.endsWith("/fs/copy")) return Response.json({ node: { id: "c1", name: "a.txt", kind: "file", size: 1 } });
        return Response.json({ ok: true });
      },
    },
  };
  const files = { row: () => ({ id: "f_1", grp: CH, done: true, store: "cfd", ext: "n_att", name: "a.txt" }) };
  const rooms = { member: () => (canSee ? { role: "member" } : null) };
  const projects = { canSeeChat: () => false };
  const url = new URL("https://hub.test/api/v1/drive/save");
  const save = DRIVE_ROUTES.find((r) => r.re.test(url.pathname))!;
  const req = new Request(url, { method: "POST", body: JSON.stringify({ file: "f_1" }) });
  const core = { env, files, rooms, projects, config: { driveGrants: async () => grants } };
  return { calls, run: () => save.handler({ req, url, params: [], who, core } as never) };
}

test("成员存网盘: 没授权或只读 403; 可写时存进授权文件夹下的 /聊天文件, 回的路径相对授权根", async () => {
  const m = memberWho("u_a");
  assert.equal((await driveSave(m, []).run()).status, 403);
  assert.equal((await driveSave(m, [{ user: "u_a", path: "/share", mode: "read", at: 1 }]).run()).status, 403);
  const w = driveSave(m, [{ user: "u_a", path: "/share", mode: "write", at: 1 }]);
  const r = await w.run();
  assert.equal(r.status, 200);
  assert.equal((await r.json<{ path: string }>()).path, "/聊天文件");
  assert.equal(w.calls.find((x) => x.path.endsWith("/fs/copy"))?.body?.toPath, "/drive/share/聊天文件");
});

test("成员存网盘: 读不到文件所在的群 403; Agent key 403", async () => {
  const grants = [{ user: "u_a", path: "/share", mode: "write", at: 1 }];
  assert.equal((await driveSave(memberWho("u_a"), grants, false).run()).status, 403);
  assert.equal((await driveSave({ owner: false, key: { id: "k", scopes: [] } }, grants).run()).status, 403);
});

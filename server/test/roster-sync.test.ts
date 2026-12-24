import assert from "node:assert/strict";
import { test } from "node:test";
import type { RosterDelta } from "@hx-aioa/protocol";
import { ROOM_ROUTES, profileChanged } from "../src/api-rooms";
import { OWNER_UID, call, chatCore, memberWho, ownerWho } from "./chat-core";

const CH = "名单群";
const base = `/api/v1/chats/${encodeURIComponent(CH)}/members`;

function setup() {
  const t = chatCore(["u_a", "u_b", "u_c"]);
  t.rooms.add(CH, "u_a", "member", 10);
  t.chats.patchChat(CH, { title: CH }, 100);
  const owner = t.connect({ uid: OWNER_UID });
  const a = t.connect({ uid: "u_a", member: true });
  return { ...t, owner, a };
}

const rosterOf = (frames: Record<string, unknown>[]) => frames.filter((f) => f.t === "chat_sync" && f.topic === "chats" && f.channel === CH && f.roster).map((f) => f.roster as RosterDelta);

test("@ 名单增量 (#1295): 加人推 put, 改身份推新身份, 踢人推 del, 群成员与主人都收到", async () => {
  const t = setup();
  await call(t.core, ROOM_ROUTES, ownerWho, "POST", base, { user: "u_b" });
  await call(t.core, ROOM_ROUTES, ownerWho, "PATCH", `${base}/u_b`, { role: "admin" });
  await call(t.core, ROOM_ROUTES, ownerWho, "DELETE", `${base}/u_b`);
  for (const frames of [t.owner.frames, t.a.frames]) {
    const r = rosterOf(frames);
    assert.equal(r.length, 3);
    assert.equal(r[0].put?.[0].id, "u_b");
    assert.equal(r[0].put?.[0].role, "member");
    assert.equal(r[1].put?.[0].role, "admin");
    assert.deepEqual(r[2], { del: ["u_b"] });
  }
});

test("@ 名单增量 (#1295): 改昵称推这个人的新名单行; 子号自己退群也推 del", async () => {
  const t = setup();
  t.people.set("u_a", { ...t.people.get("u_a")!, display: "阿甲" });
  profileChanged(t.core, "u_a");
  assert.equal(rosterOf(t.owner.frames).at(-1)?.put?.[0].display, "阿甲");
  await call(t.core, ROOM_ROUTES, memberWho("u_a"), "DELETE", `${base}/u_a`);
  assert.deepEqual(rosterOf(t.owner.frames).at(-1), { del: ["u_a"] });
});

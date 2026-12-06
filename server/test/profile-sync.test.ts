import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_SYNC_FACES, type ChatMeta } from "@hx-aioa/protocol";
import { profileChanged } from "../src/api-rooms";
import { OWNER_UID, chatCore } from "./chat-core";

const CH = "家里";

function setup() {
  const t = chatCore(["u_a", "u_b", "u_c"]);
  t.rooms.add(CH, "u_a", "member", 10);
  t.rooms.add(CH, "u_b", "member", 10);
  t.chats.patchChat(CH, { title: "家里" }, 100);
  const owner = t.connect({ uid: OWNER_UID });
  const b = t.connect({ uid: "u_b", member: true });
  const c = t.connect({ uid: "u_c", member: true });
  return { ...t, owner, b, c };
}

const facesOf = (frames: Record<string, unknown>[]) => frames.filter((f) => f.t === "chat_sync" && f.topic === CHAT_SYNC_FACES).map((f) => f.faces);
const chatOf = (frames: Record<string, unknown>[]) => frames.find((f) => f.t === "chat_sync" && f.topic === "chats" && f.channel === CH)?.chat as ChatMeta | undefined;

test("换头像 (#468): 同群的人与主人立刻收到 faces 帧和新版群资料, 不用重开群或重启; 群外的人收不到", () => {
  const t = setup();
  t.people.set("u_a", { ...t.people.get("u_a")!, avatar: "face_a2" });
  profileChanged(t.core, "u_a");
  assert.deepEqual(facesOf(t.b.frames), [{ u_a: "face_a2" }]);
  assert.deepEqual(facesOf(t.owner.frames), [{ u_a: "face_a2" }]);
  assert.ok((chatOf(t.b.frames)?.updated ?? 0) > 100);
  assert.ok((chatOf(t.owner.frames)?.updated ?? 0) > 100);
  assert.deepEqual(t.c.frames, []);
});

test("去掉头像 (#468): faces 里给空串, 端上据此删掉记下的旧图", () => {
  const t = setup();
  profileChanged(t.core, "u_a");
  assert.deepEqual(facesOf(t.b.frames), [{ u_a: "" }]);
});

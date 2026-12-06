import assert from "node:assert/strict";
import { test } from "node:test";
import { PROFILE_ROUTES } from "../src/profile";
import { call, chatCore, memberWho, ownerWho } from "./chat-core";

const path = (ids: string) => `/api/v1/users/faces?ids=${encodeURIComponent(ids)}`;

test("批量头像 (#465): 按 uid 回账号头像, 没头像与不存在的不给; 成员与主人都能取", async () => {
  const t = chatCore(["u_a", "u_b"]);
  t.people.set("u_a", { ...t.people.get("u_a")!, avatar: "face_a1" });
  const m = await call(t.core, PROFILE_ROUTES, memberWho("u_b"), "GET", path("u_a,u_b,u_none"));
  assert.equal(m.status, 200);
  assert.deepEqual(m.body, { faces: { u_a: "face_a1" } });
  const o = await call(t.core, PROFILE_ROUTES, ownerWho, "GET", path("u_a"));
  assert.deepEqual(o.body, { faces: { u_a: "face_a1" } });
});

test("批量头像 (#465): 一次最多取 100 个, 多的不查", async () => {
  const ids = Array.from({ length: 120 }, (_, i) => `u_${i}`);
  const t = chatCore(ids);
  for (const id of ids) t.people.set(id, { ...t.people.get(id)!, avatar: `f_${id}` });
  const r = await call(t.core, PROFILE_ROUTES, memberWho("u_0"), "GET", path(ids.join(",")));
  assert.equal(Object.keys(r.body.faces as object).length, 100);
});

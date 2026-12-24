import assert from "node:assert/strict";
import { test } from "node:test";
import type { UserPublic } from "@hx-aioa/protocol";
import { adoptSettingsAvatar } from "../src/accounts/legacy-avatar";

const OWNER: UserPublic = { id: "u_owner", name: "Heng_Xin", display: "恒心", role: "owner", status: "active", created: 1 };
const OLD = "0123abcd4567";

function acct(owner: UserPublic | null) {
  const saved: UserPublic[] = [];
  const changed: string[] = [];
  return { saved, changed, a: { dir: { owner: () => saved.at(-1) ?? owner, saveUser: (u: UserPublic) => void saved.push(u) }, onProfile: (uid: string) => void changed.push(uid) } };
}

test("主人头像只在旧设置里: 搬到账号上, 成员列表等跟着失效 (#462)", async () => {
  const t = acct(OWNER);
  assert.equal(await adoptSettingsAvatar(t.a, async () => ({ avatar: OLD })), true);
  assert.deepEqual(t.saved, [{ ...OWNER, avatar: OLD }]);
  assert.deepEqual(t.changed, [OWNER.id]);
  await adoptSettingsAvatar(t.a, async () => ({ avatar: OLD }));
  assert.equal(t.saved.length, 1, "再跑一次不重复写");
});

test("账号上已有头像, 旧设置没有或不是头像 id: 不写", async () => {
  for (const [owner, settings] of [
    [{ ...OWNER, avatar: "ffff0000" }, { avatar: OLD }],
    [OWNER, {}],
    [OWNER, { avatar: "../x" }],
    [null, { avatar: OLD }],
  ] as const) {
    const t = acct(owner);
    assert.equal(await adoptSettingsAvatar(t.a, async () => settings), owner !== null, "没有母号返回 false, 账本下次唤醒再跑 (#1194)");
    assert.deepEqual(t.saved, []);
    assert.deepEqual(t.changed, []);
  }
});

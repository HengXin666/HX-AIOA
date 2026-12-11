import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxFilter } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { call, chatCore, memberWho } from "./chat-core";

const UID = "u_in";
const ID = "f_empty";

function setup() {
  const t = chatCore([UID]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx });
  const put = (rules: unknown[]) =>
    call(
      t.core,
      CTX_GRANT_ROUTES,
      memberWho(UID),
      "PUT",
      `/api/v1/ctx-filters/${ID}`,
      { id: ID, name: "测试", v: 1, rules },
    ).catch((e) => ({ status: e.status as number, body: {} }));
  return { ctx, put };
}

// "添加" 出来不填就存的规则没有任何条件, 会作用于每一条消息; 打码的正则能匹配空串时每个字之间都插 ***
test("过滤器: 没有命中条件的规则存不进去", async () => {
  const t = setup();
  for (const r of [
    { when: {}, do: "mask" },
    { when: {}, do: "drop" },
    { when: {}, do: "alias", as: "同事A" },
    { when: { from: [], rooms: [], kinds: [] }, do: "mask" },
    { when: { text: "" }, do: "mask" },
    { when: {}, do: "redact", pattern: "" },
    { when: {}, do: "redact", pattern: "x*" },
    { when: { text: "(" }, do: "drop" },
  ]) {
    assert.equal((await t.put([r])).status, 400, JSON.stringify(r));
    assert.equal(t.ctx.store.filter(UID, ID), null, JSON.stringify(r));
  }
});

test("过滤器: 有条件的规则照常保存, 全部消息打码片段也行", async () => {
  const t = setup();
  const rules: CtxFilter["rules"] = [
    { when: { from: ["u2"] }, do: "mask" },
    { when: { text: "工资" }, do: "drop" },
    { when: { kinds: ["file"] }, do: "alias", as: "同事A" },
    { when: {}, do: "redact", pattern: "1\\d{10}" },
  ];
  assert.equal((await t.put(rules)).status, 200);
  assert.deepEqual(t.ctx.store.filter(UID, ID)?.rules, rules);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiFail, CR_STORE_MISSING } from "@hx-aioa/protocol";
import { D1ReviewStore } from "../src/codereview/d1-store";
import { codeReviewPlugin } from "../src/codereview/plugin";
import { REVIEW_SCHEMA } from "../src/codereview/schema";
import { fakeD1 } from "./d1-fake";
import { reviewStoreContract } from "./review-store.contract";

// 代码评审插件的存储 (#2273): D1 实现过契约; 只用自己的 REVIEW_DB, 没绑就不开新轮, 不退回别的库
reviewStoreContract("D1ReviewStore", async () => new D1ReviewStore(fakeD1().d1));

const ddl = (f: ReturnType<typeof fakeD1>) => f.log.filter((s) => /^\s*create\b/i.test(s.sql)).length;
const boot = (env: Record<string, unknown>) => {
  const svc = codeReviewPlugin.create({ env } as never);
  codeReviewPlugin.schema!({ env } as never, () => svc);
  return svc;
};

test("Hub init 建表一次, 之后的读写不再建; 别的库一条语句不碰", async () => {
  const review = fakeD1();
  const mail = fakeD1();
  const workflow = fakeD1();
  const svc = boot({ REVIEW_DB: review.d1, TEMP_MAIL_DB: mail.d1, WORKFLOW_DB: workflow.d1 });
  const store = svc.storeForRound();
  await store.repos("u");
  await store.ledger({ uid: "u", repo: "o/r", number: 1 });
  assert.equal(ddl(review), REVIEW_SCHEMA.length);
  assert.equal(mail.statements() + workflow.statements(), 0);
});

test("没绑 REVIEW_DB: 不开新轮, 回中文 503, 也不借别的库", async () => {
  const mail = fakeD1();
  const workflow = fakeD1();
  const svc = boot({ TEMP_MAIL_DB: mail.d1, WORKFLOW_DB: workflow.d1 });
  assert.equal(svc.store, null);
  assert.throws(
    () => svc.storeForRound(),
    (e: unknown) => e instanceof ApiFail && e.status === 503 && e.code === CR_STORE_MISSING && /REVIEW_DB/.test(e.message),
  );
  assert.equal(mail.statements() + workflow.statements(), 0);
});

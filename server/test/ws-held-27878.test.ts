import assert from "node:assert/strict";
import { test } from "node:test";
import { type CtxDispatchBridgeReq, type CtxGrant } from "@hx-aioa/protocol";
import { topicHeldAll } from "../src/ctx/pool";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// 群议题 #27878: 议题里已有的接入要转活给它时, 工作区部分只看 wsBlockOf (自检结果), 不看接入时勾没勾 workspace
const ISSUER = "u_in";
const ROOM = "100008";
const TOPIC = 42;
const NOW = Date.now();

async function held(extra: Partial<CtxGrant>) {
  const store = new CtxStore(memSql());
  const r = await store.issue(ISSUER, { kind: "cloud-user", name: "服务端开发-甲", scope: { kind: "room", channel: ROOM, topic: TOPIC }, perms: ["read", "send", "dispatch"], ttlMs: 86_400_000 });
  store.update({ ...store.grant(r.grant.id)!, target: { gateway: "gw", agentId: "b1", accountId: "acc_b1" }, joined: NOW - 600_000, ...extra } as CtxGrant);
  const core = { ctx: { store } } as never;
  const req: CtxDispatchBridgeReq = { gateway: "gw", agentId: "b9", room: ROOM, topic: TOPIC, name: "服务端开发-新人", workspace: true, auto: true };
  return topicHeldAll(core, ISSUER, req, NOW).map((x) => x.b.name);
}

test("#27878 带了工作区但自检没过的接入, 不再被当成议题里可转活的人", async () => {
  assert.deepEqual(await held({ workspace: true, wsCheck: { ok: false, at: NOW - 60_000, why: "没直授给这把令牌" } }), []);
});

test("#27878 自检过了的照转; 没带工作区的照旧不转", async () => {
  assert.deepEqual(await held({ workspace: true, wsCheck: { ok: true, at: NOW - 60_000, ws: ["HX-AIOA"] } }), ["服务端开发-甲"]);
  assert.deepEqual(await held({ workspace: true }), ["服务端开发-甲"], "带了工作区还没自检的不拦 (wsBlockOf 第 3 条)");
  assert.deepEqual(await held({}), [], "接入时没带工作区");
});

// 固化 (#27878): 以后谁加入口都过这道门, 不靠人记。判 "工作区能不能干活" 只许经 wsBlockOf;
// 自检结果 wsCheck 只许在下面这几处读写, 旧的 noWorkspace 标记不许回来, 人员池 / 选人 / 桥接状态 / 右栏这几处不许再拿令牌的 workspace 勾选当能用
const ROOT = new URL("../../", import.meta.url);
const WS_CHECK_AT = new Set(["protocol/src/v1/ws-ready.ts", "protocol/src/v1/agents-rows.ts", "protocol/src/v1/ctx.ts", "protocol/src/v1/aop-points-grant.ts", "server/src/ctx/workspaces.ts", "server/src/ctx/mention.ts", "server/src/ctx/receipt.ts"]);
const READY_FILES = ["server/src/ctx/pool.ts", "protocol/src/v1/agent-pick.ts", "protocol/src/v1/agent-pool.ts", "protocol/src/v1/ctx-bridges.ts", "protocol/src/v1/gateway-online.ts", "protocol/src/v1/agents-rows.ts"];
const SCAN = ["server/src", "protocol/src", "client/web/src", "cli/src", "client/android/app/src/main"];

async function files(dir: string): Promise<string[]> {
  const { readdir } = await import("node:fs/promises");
  const out: string[] = [];
  for (const e of await readdir(new URL(dir, ROOT), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...(await files(p)));
    else if (/\.(ts|tsx|mjs|kt)$/.test(e.name) && !e.name.includes(".gen.")) out.push(p);
  }
  return out;
}

test("#27878 门禁: 工作区判据只有 wsBlockOf 一处, 自检结果不被别处另读, 不回退到 noWorkspace / 令牌勾选", async () => {
  const { readFile } = await import("node:fs/promises");
  const bad: string[] = [];
  for (const dir of SCAN)
    for (const f of await files(dir)) {
      const src = await readFile(new URL(f, ROOT), "utf8");
      if (/\bnoWorkspace\b/.test(src)) bad.push(`${f}: noWorkspace (已由 wsBlockOf 取代)`);
      if (/\bwsCheck\b/.test(src) && !WS_CHECK_AT.has(f)) bad.push(`${f}: 读了 wsCheck, 改调 wsBlockOf 或登记进 WS_CHECK_AT 并说明理由`);
      if (READY_FILES.includes(f) && /!!\s*[\w.]*\.workspace\b|\bx\.g\.workspace\b/.test(src)) bad.push(`${f}: 拿令牌 workspace 勾选判能用, 改看 wsBlock`);
    }
  assert.deepEqual(bad, [], "见 docs/features/workspace-ready.md 「固化」一节");
});

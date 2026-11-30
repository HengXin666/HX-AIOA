import assert from "node:assert/strict";
import { test } from "node:test";
import { parseManifest, type Space } from "@hx-aioa/protocol";
import { SPACE_ROUTES } from "../src/api-spaces";
import type { Principal } from "../src/core";
import { AllowStore } from "../src/plugins/allow-store";
import { PluginKernel } from "../src/plugins/kernel";
import { syncWidgets, widgetSpaceId } from "../src/plugins/widgets";
import { Spaces } from "../src/spaces";
import { OWNER_UID, call, memberWho, ownerWho } from "./chat-core";
import { memSql } from "./sql";

// #200: 插件按账号独享, 组件空间 (插件界面) 子号启用了也要看得到, 只列给启用了的账号
const BOB = "u_bob";
const ID = "a.x";
const PATH = "/api/v1/spaces";

function world() {
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } as never;
  const kernel = new PluginKernel(new AllowStore(memSql()));
  const panel = { id: "p", title: "卡", refresh: { mode: "push" }, items: [{ id: "i", type: "value", bind: [{ subject: "s", field: "f" }] }] };
  const mf = parseManifest({ id: ID, name: "n", summary: "s", version: "1.0.0", readme: "README.md", prompt: "prompt.md", group: { title: "甲" }, api: "2", engines: { aioa: "^2" }, contributes: { widgets: [{ id: `${ID}.card`, title: "卡", panel }] } });
  if (typeof mf === "string") throw new Error(mf);
  kernel.put({ meta: { id: ID, version: "1.0.0", name: "n", by: OWNER_UID, at: 1 }, manifest: mf, prompt: "" });
  const toOwner: unknown[] = [];
  const spaces = new Spaces(storage);
  const core = {
    kernel,
    spaces,
    users: { ownerId: () => OWNER_UID },
    sockets: { toV1Clients: (f: unknown) => toOwner.push(f), toV1ClientsBy: (fn: (a: unknown) => unknown) => toOwner.push(fn({})) },
    metrics: { latestOf: () => ({}) },
    store: { recent: () => [] },
  } as never;
  return { core, kernel, spaces, toOwner };
}

const ids = (r: { body: Record<string, unknown> }) => ((r.body.spaces ?? []) as Space[]).map((s) => s.id);

test("组件空间: 子号自己启用就落成并只列给它; 主人没启用看不到, 也收不到推送; 都停用才拆 (#200)", async () => {
  const w = world();
  const sid = widgetSpaceId(ID);
  w.kernel.setEnabled(BOB, ID, true);
  await syncWidgets(w.core, ID);
  assert.ok(await w.spaces.get(sid), "子号启用就落成");
  assert.ok(!w.toOwner.some((f) => (f as { space?: unknown }).space), "主人没启用, 不把空间推给主人");
  assert.deepEqual(ids(await call(w.core, SPACE_ROUTES, memberWho(BOB), "GET", PATH)), [sid]);
  assert.deepEqual(ids(await call(w.core, SPACE_ROUTES, ownerWho, "GET", PATH)), [], "主人没启用看不到");
  assert.deepEqual(ids(await call(w.core, SPACE_ROUTES, memberWho("u_eve"), "GET", PATH)), [], "没启用的子号看不到");
  const data = await call(w.core, SPACE_ROUTES, memberWho(BOB), "GET", `${PATH}/${encodeURIComponent(sid)}/data`);
  assert.equal(data.status, 200);
  assert.deepEqual([data.body.values, data.body.events], [[], []], "子号读不到主人的指标与消息");
  assert.equal((await call(w.core, SPACE_ROUTES, memberWho("u_eve"), "GET", `${PATH}/${encodeURIComponent(sid)}/data`)).status, 404);
  const key: Principal = { owner: false, key: { id: "k", scopes: ["spaces:read", "spaces:write"], channels: [] } as never };
  assert.equal((await call(w.core, SPACE_ROUTES, key, "GET", PATH)).status, 403, "key 不能列空间");
  w.kernel.setEnabled(OWNER_UID, ID, true);
  await syncWidgets(w.core, ID);
  assert.deepEqual(ids(await call(w.core, SPACE_ROUTES, ownerWho, "GET", PATH)), [sid]);
  w.kernel.setEnabled(OWNER_UID, ID, false);
  await syncWidgets(w.core, ID);
  assert.ok(await w.spaces.get(sid), "子号还启用着, 不拆");
  assert.ok((w.toOwner.at(-1) as { deleted?: boolean }).deleted, "主人的界面拿掉");
  w.kernel.setEnabled(BOB, ID, false);
  await syncWidgets(w.core, ID);
  assert.equal(await w.spaces.get(sid), null, "都停用了才拆");
});

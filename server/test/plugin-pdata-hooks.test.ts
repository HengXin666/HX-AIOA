import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER, hub, row } from "./sdk-fixture";

// 通用 pdata 接口按集合所属插件的 PDataHooks 执行附加规则 (#176): 待办的按群限制, 取值校验, 服务端维护字段, 旧客户端通知
const { TODO_PLUGIN, TODO_COLL } = await import("@hx-aioa/protocol");
const { PDATA_ROUTES } = await import("../src/plugins/api-pdata");
const { PDataStore } = await import("../src/plugins/pdata");
const { memSql } = await import("./sql");
const { readFileSync } = await import("node:fs");

const manifest = JSON.parse(readFileSync(new URL("../../plugins/hengxin666.todo/plugin.json", import.meta.url), "utf8"));
const PUT_ROUTE = PDATA_ROUTES.find((r) => r.method === "PUT")!;

test("待办集合: 校验与规范化走插件的 pdata 规则, key 只能写白名单里的群", async () => {
  const { todoPlugin } = await import("../src/plugins/todo-plugin");
  const frames: unknown[] = [];
  const { core } = hub({ [TODO_PLUGIN]: { ...todoPlugin, create: () => ({ remind: { kick: () => undefined } }) } }, [row(TODO_PLUGIN, { ...manifest, version: manifest.version })], { [OWNER]: [TODO_PLUGIN] });
  Object.assign(core, { pdata: new PDataStore(memSql()), sockets: { clients: () => [], toAllClients: (f: unknown) => frames.push(f), chatSockets: () => [] }, registry: { allow: () => true }, chats: { byKey: () => ({ meta: {}, agent: { plugin: TODO_PLUGIN } }) } });
  const put = (who: unknown, id: string, body: unknown, ver = 0) => {
    const url = new URL(`http://x/api/v1/pdata/${TODO_PLUGIN}/${TODO_COLL}/${id}`);
    return PUT_ROUTE.handler({ core, who, url, params: PUT_ROUTE.re.exec(url.pathname)!.slice(1), req: new Request(url, { method: "PUT", body: JSON.stringify({ ver, body }) }) } as never);
  };
  const ok = await put({ owner: true }, "c1:t-1", { channel: "c1", title: "交电费", state: "done", prio: 2, src: 1, created: 1 });
  assert.equal(ok.status, 200, await ok.clone().text());
  const saved = core.pdata as InstanceType<typeof PDataStore>;
  assert.equal(typeof (saved.get(OWNER, TODO_PLUGIN, TODO_COLL, "c1:t-1")?.body as { doneAt?: number }).doneAt, "number", "doneAt 由服务端补上");
  assert.ok(frames.some((f) => (f as { channel?: string }).channel === "c1"), "主人的待办改了通知旧客户端");
  const bad = await put({ owner: true }, "c1:t-2", { channel: "c1", title: "", state: "nope" });
  assert.equal(bad.status, 400, "取值不合法");
  const key = { owner: false, key: { id: "k", scopes: [], channels: ["c1"] } };
  await assert.rejects(put(key, "c2:t-3", { channel: "c2", title: "别的群", state: "open", prio: 2, src: 1, created: 1 }), (e: { status?: number }) => e.status === 403, "key 写不了白名单外的群");
  assert.equal((await put(key, "c1:t-4", { channel: "c1", title: "本群", state: "open", prio: 2, src: 1, created: 1 })).status, 200);
  // #1100: 同群同 repo#issue 只留一条, 前置不成环
  const issue = { repo: "HengXin666/HX-AIOA", issue: 1100 };
  assert.equal((await put({ owner: true }, "c1:t-5", { channel: "c1", title: "一件事", state: "open", prio: 2, created: 1, ...issue })).status, 200);
  await assert.rejects(put({ owner: true }, "c1:m-6", { channel: "c1", title: "同一件事", state: "open", prio: 2, created: 1, ...issue }), (e: { status?: number; message?: string }) => e.status === 400 && /待办 t-5/.test(e.message ?? ""), "重号拒并给出已有 id");
  assert.equal((await put({ owner: true }, "c1:t-7", { channel: "c1", title: "后做", state: "open", prio: 2, created: 1, after: ["t-5"] })).status, 200);
  await assert.rejects(put({ owner: true }, "c1:t-5", { channel: "c1", title: "一件事", state: "open", prio: 2, created: 1, ...issue, after: ["t-7"] }, 1), (e: { status?: number }) => e.status === 400, "前置成环");
});

import { memSql } from "./sql";

const { parseManifest } = await import("@hx-aioa/protocol");
const { AllowStore } = await import("../src/plugins/allow-store");
const { PluginKernel } = await import("../src/plugins/kernel");
const { PluginHost } = await import("../src/plugins/sdk/host");

export const OWNER = "u-owner";
export const BOB = "u-bob";

/** 白名单行: 默认是带服务端代码的 api 2 插件, over 覆盖清单字段。 */
export function row(id: string, over: Record<string, unknown> = {}) {
  const m = parseManifest({ id, name: id, summary: "s", version: "1.0.0", readme: "README.md", prompt: "prompt.md", group: { title: id }, api: "2", engines: { aioa: "^2" }, server: true, ...over });
  if (typeof m === "string") throw new Error(m);
  return { meta: { id, version: m.version, name: id, by: OWNER, at: 1 }, manifest: m, prompt: "" };
}

/** 一套最小的 Hub: 内核 + 插件宿主 + 计数的 SQL, 足够跑门控, 服务, 事件, pipeline。 */
export function hub(defs: Record<string, any>, rows: ReturnType<typeof row>[], enable: Record<string, string[]> = {}) {
  const sql = memSql();
  let queries = 0;
  const counted = { exec: (...a: Parameters<SqlStorage["exec"]>) => ((queries += 1), sql.exec(...a)) } as unknown as SqlStorage;
  const kernel = new PluginKernel(new AllowStore(counted));
  for (const r of rows) kernel.put(r);
  for (const [uid, ids] of Object.entries(enable)) for (const id of ids) kernel.setEnabled(uid, id, true);
  // chats.byKey: 按 key 找群 Agent (插件 Agent 的 key 归哪个账号), 这里都不是插件 Agent
  const core: Record<string, unknown> = { kernel, users: { ownerId: () => OWNER }, chats: { byKey: () => null } };
  // 假闹钟: 只记下最近一次排程
  const alarms = new Map<string, number>();
  const timers = { set: async (n: string, at: number) => void alarms.set(n, at), clear: async (n: string) => void alarms.delete(n) } as never;
  const host = new PluginHost(defs, {} as never, counted, {} as never, () => core as never, timers);
  core.l2a = host;
  return { core, kernel, host, alarms, queries: () => queries };
}

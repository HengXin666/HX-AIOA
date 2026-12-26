import { TODO_PLUGIN, type PluginManifest } from "@hx-aioa/protocol";
import { TrustStore } from "./trust-store";
import { ShareStore } from "./share-store";
import { AllowStore, type AllowRow } from "./allow-store";
import { SEED_BY, refreshBuiltins, seedBuiltins } from "./builtins";
import { PluginKernel } from "./kernel";
import { PDataStore, type PDataAt, type PDataD1Opts } from "./pdata";
import { PluginSettings } from "./settings";
import { SERVER_PLUGINS } from "./registry";
import { PluginStore } from "./store";
import { OLD_TABLE, asTodoV2 } from "./todo-migrate";

const LEGACY_README = "README.md";
const LEGACY_PROMPT = "prompt.md";

/** 升级前已安装的插件: 用安装时存下的模板拼最小清单 (api 1), 放进白名单并为主人启用。 */
export function legacySeed(store: PluginStore, uid: string): { rows: AllowRow[]; uid: string } {
  const rows = store.legacy().map((s): AllowRow => {
    const i = s.install;
    const manifest: PluginManifest = {
      id: i.id,
      name: s.name,
      summary: "",
      version: i.version,
      readme: LEGACY_README,
      prompt: LEGACY_PROMPT,
      group: { title: s.name },
      agent: { name: s.name, ...(s.job?.interval ? { interval: s.job.interval } : {}), ...(s.job?.task ? { task: s.job.task } : {}) },
    };
    return { meta: { id: i.id, version: i.version, name: s.name, by: SEED_BY, at: i.installed }, manifest: asTodoV2(manifest), prompt: s.prompt };
  });
  return { rows, uid };
}

type PDataDecl = Record<string, { pdata?: { at?: PDataAt; store?: "d1" } }>;
// 服务端插件声明的 pdata 到点时刻 (#379)
const pdataAts = (): Record<string, PDataAt> => Object.fromEntries(Object.entries(SERVER_PLUGINS as PDataDecl).flatMap(([id, d]) => (d.pdata?.at ? [[id, d.pdata.at]] : [])));
// 声明数据存 D1 的服务端插件 (#1438)
export const pdataD1Plugins = (): string[] => Object.entries(SERVER_PLUGINS as PDataDecl).flatMap(([id, d]) => (d.pdata?.store === "d1" ? [id] : []));

// 迁移前的旧表或迁移后的 pdata 里有待办; 只在一次性迁移时读
function hasTodos(sql: SqlStorage): boolean {
  const tables = new Set(sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map((r) => r.name));
  if (tables.has(OLD_TABLE) && sql.exec(`SELECT 1 FROM ${OLD_TABLE} LIMIT 1`).toArray().length) return true;
  return tables.has("pdata") && sql.exec("SELECT 1 FROM pdata WHERE plugin = ? LIMIT 1", TODO_PLUGIN).toArray().length > 0;
}

// 内置插件迁移时的现有账号 (#1359); 子号 DO 没有账号目录, 取不到当没有
function safeList(members?: () => string[]): string[] {
  try {
    return members?.() ?? [];
  } catch {
    return [];
  }
}

/** Hub 装配插件相关的三件: 安装记录, 内核 (带升级迁移种子), 插件数据 (d1 给了: 声明存 D1 的插件存那里, #1438); ev: 部署配了群消息存储服务 (#1649)。 */
export function pluginParts(sql: SqlStorage, ownerId: () => string, members?: () => string[], d1?: Omit<PDataD1Opts, "plugins">, ev = false): { plugins: PluginStore; kernel: PluginKernel; pdata: PDataStore; psettings: PluginSettings; trust: TrustStore; shares: ShareStore } {
  const plugins = new PluginStore(sql);
  const allow = new AllowStore(sql);
  const kernel = new PluginKernel(allow, () => legacySeed(plugins, ownerId()), (rows) => {
    // 先迁移再升快照: 迁移写了白名单就按新白名单升, 两件都做 (#1460)
    const seeded = seedBuiltins(allow, ownerId, Date.now(), { has: (id) => !!plugins.get(id), remove: (id) => plugins.remove(id), hasTodos: () => hasTodos(sql), members: () => safeList(members) }, ev);
    return refreshBuiltins(allow, seeded ? allow.allows() : rows) || seeded;
  });
  return { plugins, kernel, pdata: new PDataStore(sql, pdataAts(), d1 && { ...d1, plugins: pdataD1Plugins() }), psettings: new PluginSettings(sql), trust: new TrustStore(sql), shares: new ShareStore(sql) };
}

// Hub 建待办到点提醒用 (#105)
export { newRemind } from "./todo-notice";

// Hub 账号回调用: 管理员降级, 停用或删号时撤掉他的开发插件
export { retireDev } from "./api-dev";
export { forgetAccount } from "./forget";

// Hub 账号回调用: 新账号注册时补上默认启用的插件
export { applyDefaultOn } from "./default-on";

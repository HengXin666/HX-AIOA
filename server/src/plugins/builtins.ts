import { BGM_PLUGIN, GH_LEGACY_ID, GH_PLUGIN_ID, GITHUB_PLUGIN, TODO_PLUGIN, cmpVer, isRisky, parseManifest, parseVer } from "@hx-aioa/protocol";
import bgmManifest from "../../../plugins/hengxin666.bgm/plugin.json";
import ghManifest from "../../../plugins/hengxin666.gh/plugin.json";
import githubManifest from "../../../plugins/hengxin666.github/plugin.json";
import kitManifest from "../../../plugins/hengxin666.kit/plugin.json";
import metroManifest from "../../../plugins/hengxin666.metro/plugin.json";
import todoManifest from "../../../plugins/hengxin666.todo/plugin.json";
import type { AllowRow, AllowStore } from "./allow-store";

export const SEED_BY = "升级迁移";
const FLAG_PREFIX = "builtin:";

/** 旧安装记录: 只用来判断升级前装没装过 GitHub 授权 (base 插件 gh), 迁移后删掉。 */
export type LegacyInstalls = { has(id: string): boolean; remove(id: string): void; hasTodos?(): boolean };

/** 内置插件的清单随部署打包, 迁移时直接用, 不去市场拉。 */
export function builtinRow(raw: unknown, now: number): AllowRow {
  const m = parseManifest(raw);
  if (typeof m === "string") throw new Error(`内置插件清单有误: ${m}`);
  const risky = (m.permissions ?? []).filter(isRisky);
  return { meta: { id: m.id, version: m.version, name: m.name, by: SEED_BY, at: now, ...(risky.length ? { risky } : {}) }, manifest: m, prompt: "" };
}

// 每个内置插件只迁移一次; 之后管理员撤销或主人停用都不会被改回来
// want 迁移时才算: 判断要扫库 (如有没有待办), 已迁移过就不该每次唤醒都扫 (#169)
function once(store: AllowStore, id: string, want: () => boolean, raw: unknown, uid: string, now: number): boolean {
  const flag = FLAG_PREFIX + id;
  if (store.flag(flag)) return false;
  store.setFlag(flag);
  if (!want() || store.allows().some((r) => r.meta.id === id)) return false;
  store.putAllow(builtinRow(raw, now));
  store.setEnabled(uid, id, true, now);
  return true;
}

/**
 * 升级迁移: 以前写死在服务端或以 base 插件装的, 现有部署行为不变。
 * - GitHub 接入 (hengxin666.github): 以前总是开着, 放行并为主人启用。
 * - GitHub 授权 (hengxin666.gh, 旧 id gh): 只有升级前装过才放行并启用, 删掉旧安装记录; 令牌与规则原样保留。
 * - 待办 (hengxin666.todo): 没装过插件但用过待办接口 (库里有待办) 的, 放行并为主人启用, 免得升级后待办接口 404。
 * - 番剧记录 (hengxin666.bgm, #1069): 放行并为主人启用一次, 入口默认就看得见; 之后撤销或停用不改回。
 */
export function seedBuiltins(store: AllowStore, uid: string, now = Date.now(), old?: LegacyInstalls): boolean {
  const github = once(store, GITHUB_PLUGIN, () => true, githubManifest, uid, now);
  const hadGh = !!old?.has(GH_LEGACY_ID);
  const gh = once(store, GH_PLUGIN_ID, () => hadGh, ghManifest, uid, now);
  if (hadGh) old?.remove(GH_LEGACY_ID);
  const todo = once(store, TODO_PLUGIN, () => !!old?.hasTodos?.(), todoManifest, uid, now);
  const bgm = once(store, BGM_PLUGIN, () => true, bgmManifest, uid, now);
  return github || gh || todo || bgm;
}

// 随部署打包的官方插件清单: 服务端代码本来就随部署走, 白名单快照落后时按它补上
const BUNDLED: unknown[] = [bgmManifest, ghManifest, githubManifest, kitManifest, metroManifest, todoManifest];
const permsKey = (m: { permissions?: string[] }) => [...(m.permissions ?? [])].sort().join(",");
const newer = (a: string, b: string) => {
  const x = parseVer(a);
  const y = parseVer(b);
  return !!x && !!y && cmpVer(x, y) > 0;
};

/**
 * 官方内置插件随部署升快照 (#1170): 已放行的官方插件 (不是第三方源, 私有源, 开发插件), 部署里打包的清单版本更新且权限一模一样时, 换成打包的清单;
 * 权限有任何变化 (多了或少了) 照旧等管理员放行。只比内存里已读到的白名单, 不多读库; 返回是否写了白名单。
 */
export function refreshBuiltins(store: AllowStore, rows: AllowRow[], now = Date.now()): boolean {
  let wrote = false;
  for (const raw of BUNDLED) {
    const m = parseManifest(raw);
    if (typeof m === "string") continue;
    const row = rows.find((r) => r.meta.id === m.id);
    if (!row || row.meta.source || row.meta.private || row.meta.dev || !newer(m.version, row.meta.version) || permsKey(m) !== permsKey(row.manifest)) continue;
    store.putAllow({ ...row, meta: { ...row.meta, version: m.version, at: now }, manifest: m });
    wrote = true;
  }
  return wrote;
}

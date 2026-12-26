import { BGM_PLUGIN, DRIVE_PLUGIN, EV_VPS_PLUGIN, GH_LEGACY_ID, GH_PLUGIN_ID, GITHUB_PLUGIN, HOSTS_PLUGIN, MAIL_PLUGIN, TODO_PLUGIN, cmpVer, isRisky, parseManifest, parseVer } from "@hx-aioa/protocol";
import bgmManifest from "../../../plugins/hengxin666.bgm/plugin.json";
import driveManifest from "../../../plugins/hengxin666.drive/plugin.json";
import ghManifest from "../../../plugins/hengxin666.gh/plugin.json";
import githubManifest from "../../../plugins/hengxin666.github/plugin.json";
import hostsManifest from "../../../plugins/hengxin666.hosts/plugin.json";
import kitManifest from "../../../plugins/hengxin666.kit/plugin.json";
import mailManifest from "../../../plugins/hengxin666.mail/plugin.json";
import metroManifest from "../../../plugins/hengxin666.metro/plugin.json";
import todoManifest from "../../../plugins/hengxin666.todo/plugin.json";
import cloudAgentManifest from "../cloud-agent/manifest.json";
import evVpsManifest from "../ev-vps/manifest.json";
import hxoaManifest from "../hxoa/manifest.json";
import type { AllowRow, AllowStore } from "./allow-store";

export const SEED_BY = "升级迁移";
const FLAG_PREFIX = "builtin:";
// seedBuiltins 依次迁移的内置插件; 加一个就加在这里
const BUILTIN_IDS = [GITHUB_PLUGIN, GH_PLUGIN_ID, TODO_PLUGIN, BGM_PLUGIN, MAIL_PLUGIN, HOSTS_PLUGIN, DRIVE_PLUGIN];

/** 旧安装记录: 只用来判断升级前装没装过 GitHub 授权 (base 插件 gh), 迁移后删掉。 */
export type LegacyInstalls = { has(id: string): boolean; remove(id: string): void; hasTodos?(): boolean; members?(): string[] };

/** 内置插件的清单随部署打包, 迁移时直接用, 不去市场拉。 */
export function builtinRow(raw: unknown, now: number): AllowRow {
  const m = parseManifest(raw);
  if (typeof m === "string") throw new Error(`内置插件清单有误: ${m}`);
  const risky = (m.permissions ?? []).filter(isRisky);
  return { meta: { id: m.id, version: m.version, name: m.name, by: SEED_BY, at: now, ...(risky.length ? { risky } : {}) }, manifest: m, prompt: "" };
}

// 每个内置插件只迁移一次; 之后管理员撤销或主人停用都不会被改回来
// want 迁移时才算: 判断要扫库 (如有没有待办), 已迁移过就不该每次唤醒都扫 (#169)
// members 给了: 同时打开 "成员默认启用" 并为现有成员启用 (以前写死时成员也看得见的入口)
function once(store: AllowStore, id: string, want: () => boolean, raw: unknown, uid: () => string, now: number, members?: () => string[]): boolean {
  const flag = FLAG_PREFIX + id;
  if (store.flag(flag)) return false;
  store.setFlag(flag);
  if (!want() || store.allows().some((r) => r.meta.id === id)) return false;
  const row = builtinRow(raw, now);
  store.putAllow(members ? { ...row, meta: { ...row.meta, defaultOn: true } } : row);
  for (const u of new Set([uid(), ...(members?.() ?? [])])) store.setEnabled(u, id, true, now);
  return true;
}

/**
 * 升级迁移: 以前写死在服务端或以 base 插件装的, 现有部署行为不变。
 * - GitHub 接入 (hengxin666.github): 以前总是开着, 放行并为主人启用。
 * - GitHub 授权 (hengxin666.gh, 旧 id gh): 只有升级前装过才放行并启用, 删掉旧安装记录; 令牌与规则原样保留。
 * - 待办 (hengxin666.todo): 没装过插件但用过待办接口 (库里有待办) 的, 放行并为主人启用, 免得升级后待办接口 404。
 * - 番剧记录 (hengxin666.bgm, #1069): 放行并为主人启用一次, 入口默认就看得见; 之后撤销或停用不改回。
 * - 邮件 (hengxin666.mail, #1408): 邮件列表, 筛选与规则以前写死在内核, 放行并为主人启用一次, 邮件页照旧能用。
 * - 群消息存 VPS (hengxin666.ev-vps, #1649): 部署配了 EV_STORE_URL 与 EV_STORE_TOKEN (ev 为真) 才放行并为主人启用一次; 没配的部署不迁移, 也不记标记, 以后配上再迁。
 * - 主机 (hengxin666.hosts) 与网盘 (hengxin666.drive, #1359): 资源下的入口以前写死, 放行, 为主人和现有成员启用并打开成员默认启用一次。
 */
// 主人 id 与旧安装记录只在还有没迁移的内置插件时才取 (#1416): 都迁移过的库唤醒不读账号表与旧安装表
export function seedBuiltins(store: AllowStore, uid: string | (() => string), now = Date.now(), old?: LegacyInstalls, ev = false): boolean {
  if ((ev ? [...BUILTIN_IDS, EV_VPS_PLUGIN] : BUILTIN_IDS).every((id) => store.flag(FLAG_PREFIX + id))) return false;
  let owner: string | undefined;
  const who = () => (owner ??= typeof uid === "string" ? uid : uid());
  const github = once(store, GITHUB_PLUGIN, () => true, githubManifest, who, now);
  const ghDone = store.flag(FLAG_PREFIX + GH_PLUGIN_ID);
  const hadGh = !ghDone && !!old?.has(GH_LEGACY_ID);
  const gh = once(store, GH_PLUGIN_ID, () => hadGh, ghManifest, who, now);
  if (hadGh) old?.remove(GH_LEGACY_ID);
  const todo = once(store, TODO_PLUGIN, () => !!old?.hasTodos?.(), todoManifest, who, now);
  const bgm = once(store, BGM_PLUGIN, () => true, bgmManifest, who, now);
  const mail = once(store, MAIL_PLUGIN, () => true, mailManifest, who, now);
  const members = () => old?.members?.() ?? [];
  const hosts = once(store, HOSTS_PLUGIN, () => true, hostsManifest, who, now, members);
  const drive = once(store, DRIVE_PLUGIN, () => true, driveManifest, who, now, members);
  const evVps = ev && once(store, EV_VPS_PLUGIN, () => true, evVpsManifest, who, now);
  return github || gh || todo || bgm || mail || hosts || drive || evVps;
}

// 随部署打包的官方插件清单: 服务端代码本来就随部署走, 白名单快照落后时按它补上
const BUNDLED: unknown[] = [bgmManifest, driveManifest, evVpsManifest, ghManifest, githubManifest, hostsManifest, kitManifest, mailManifest, metroManifest, todoManifest];
// 私有源上架清单的随部署副本 (#1357): 代码随部署走, 快照落后时挂载 (space.page, app.page) 就丢了, 端上入口看不到 (#1460)
const SHIPPED_PRIVATE: unknown[] = [cloudAgentManifest, hxoaManifest];
const permsKey = (m: { permissions?: string[] }) => [...(m.permissions ?? [])].sort().join(",");
const newer = (a: string, b: string) => {
  const x = parseVer(a);
  const y = parseVer(b);
  return !!x && !!y && cmpVer(x, y) > 0;
};

/**
 * 内置插件随部署升快照 (#1170): 已放行的官方插件 (不是第三方源, 私有源, 开发插件), 部署里打包的清单版本更新且权限一模一样时, 换成打包的清单;
 * 私有源随部署副本 (cloud-agent, hxoa) 同样按版本与权限升, 源与私有标记不动 (#1460);
 * 权限有任何变化 (多了或少了) 照旧等管理员放行。只比内存里已读到的白名单, 不多读库; 返回是否写了白名单。
 */
export function refreshBuiltins(store: AllowStore, rows: AllowRow[], now = Date.now()): boolean {
  let wrote = false;
  for (const raw of [...BUNDLED, ...SHIPPED_PRIVATE]) {
    const m = parseManifest(raw);
    if (typeof m === "string") continue;
    const row = rows.find((r) => r.meta.id === m.id);
    // 私有源随部署副本: 私有源 / 私有标记的行也升 (标记保留); 官方打包清单只升官方行
    const foreign = !SHIPPED_PRIVATE.includes(raw) && (row?.meta.source || row?.meta.private);
    if (!row || foreign || row.meta.dev || !newer(m.version, row.meta.version) || permsKey(m) !== permsKey(row.manifest)) continue;
    store.putAllow({ ...row, meta: { ...row.meta, version: m.version, at: now }, manifest: m });
    wrote = true;
  }
  return wrote;
}

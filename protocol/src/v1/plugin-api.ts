import { API_V1 } from "./constants";

// 白名单 (全局, 管理员放行), 账号启用, 单选扩展点的账号选择, 插件数据 pdata
export const PATH_PLUGIN_ALLOW_LIST = `${API_V1}/plugin-allow`;
export const PATH_PLUGIN_ALLOW = `${API_V1}/plugin-allow/{id}`;
export const PATH_PLUGIN_ENABLED = `${API_V1}/plugins/{id}/enabled`;
// 新账号/成员默认启用 (只有主人): PUT 打开并立即给还没表过态的成员启用, DELETE 关掉 (已启用的不动)
export const PATH_PLUGIN_DEFAULT_ON = `${API_V1}/plugin-allow/{id}/default-on`;
export type PluginDefaultOnSet = { defaultOn: boolean; applied: number };
// *_ROOT 是模板的前缀, 给按段拼路径的客户端 (安卓 listOf(前缀, 段...)) 用, 由 gen:paths 生成过去
export const PATH_PLUGIN_CHOICE_ROOT = `${API_V1}/plugin-choice`;
export const PATH_PLUGIN_CHOICE = `${PATH_PLUGIN_CHOICE_ROOT}/{point}`;
// 本账号在某扩展点上实际生效的贡献 (single 已裁决, pipeline 已排序), 客户端按它渲染命令, 组件, 主题
export const PATH_PLUGIN_CONTRIB_ROOT = `${API_V1}/plugin-contrib`;
export const PATH_PLUGIN_CONTRIB = `${PATH_PLUGIN_CONTRIB_ROOT}/{point}`;
// 开发模式: 管理员在自己账号上装本地插件, 只允许 L0 / L1 / L3 (不带服务端代码)
export const PATH_PLUGIN_DEV_MODE = `${API_V1}/plugin-dev`;
export const PATH_PLUGIN_DEV = `${API_V1}/plugin-dev/{id}`;
// 插件命令 (commands 扩展点) 的 run.api 由服务端代理执行, 只能落在该插件自己的接口上 (#176)
export const PATH_PLUGIN_COMMAND_ROOT = `${API_V1}/plugin-command`;
export const PATH_PLUGIN_COMMAND = `${PATH_PLUGIN_COMMAND_ROOT}/{id}/{command}`;
// 插件设置 (settings 扩展点, layered): 清单给默认值, 账号自己的值覆盖; 服务端插件经 ctx.settings(uid) 读
export const PATH_PLUGIN_SETTINGS_ROOT = `${API_V1}/plugin-settings`;
export const PATH_PLUGIN_SETTINGS = `${PATH_PLUGIN_SETTINGS_ROOT}/{id}`;
export const PATH_PDATA_ROOT = `${API_V1}/pdata`;
export const PATH_PDATA_COLL = `${PATH_PDATA_ROOT}/{plugin}/{coll}`;
export const PATH_PDATA_ITEM = `${PATH_PDATA_COLL}/{id}`;

export const MAX_PDATA_BODY = 16_000;
export const MAX_PDATA_ROWS = 2_000;
export const MAX_PDATA_PAGE = 200;
// 批量写一次最多几行: Agent 一轮整理多条只用一次请求
export const MAX_PDATA_BATCH = 50;
export const PDATA_ID_RE = /^[\w.:-]{1,64}$/;

// 白名单里的一项: 每个插件只放一个版本; defaults 为它被指定为默认提供者的扩展点或服务
// dev: 开发模式下管理员 by 自己装的本地插件, 只有他看得到, 只能他启用
// source: 放行时的市场源 id, 没有就是官方源 (旧数据)
export type PluginAllow = { id: string; version: string; name: string; by: string; at: number; defaults?: string[]; risky?: string[]; dev?: true; source?: string; private?: true; auto?: true; defaultOn?: true };
// auto: 这个版本是始终信任自动放行的 (#202)
// defaultOn: 主人设了 "新账号/成员默认启用", 从没自己启用或停用过它的成员账号自动启用; 换版本时保留, 撤销放行时清掉
// private: 来自主人的私有源 (只在这次部署里有, 不公开); 只有主人能放行与撤销, 放行后与官方插件一样每个账号自己启用, 数据归自己 (#200)
// PUT /plugin-allow/{id} 的请求体: 不写 version 就放行市场当前版本; 第三方插件必须带详情给的 digest
export type PluginAllowInput = { version?: string; defaults?: string[]; digest?: string };
export type PluginAllowView = {
  allow: PluginAllow[];
  // 本账号启用了哪些, 单选扩展点选了谁
  enabled: string[];
  choices: Record<string, string>;
  budget: { total: number; limit: number };
  admin: boolean;
  // 这次部署编进去的服务端插件 (L2a)
  server: string[];
  // 本账号开没开开发模式 (只有管理员能开)
  dev: boolean;
};
// items 每项带 client: { level, need? } (#156); 客户端渲染的扩展点不给请求方端不支持的贡献
export type PluginSettingItem = { id: string; title: string; type: "string" | "number" | "boolean" | "object" | "array"; default?: unknown; value: unknown };
// GET 返回全部设置项 (已合并默认值); PUT { values: { 设置 id: 值 } }, 值为 null 回到默认
export type PluginSettingsView = { plugin: string; items: PluginSettingItem[] };
export type PluginSettingsInput = { values: Record<string, unknown> };
export type PluginContribView = { point: string; card: string; items: ({ plugin: string } & Record<string, unknown>)[] };
// PUT /plugin-dev 开关开发模式; 关掉时本账号的开发插件全部撤掉
export type PluginDevMode = { on: boolean };
// PUT /plugin-dev/{id}: 本地插件目录里的清单, 提示词模板与介绍原文
export type PluginDevInput = { manifest: unknown; prompt?: string; readme?: string };

export const PLUGIN_CHANGES = ["allowed", "revoked", "enabled", "disabled", "updated"] as const;
export type PluginChange = (typeof PLUGIN_CHANGES)[number];
// 插件变化的推送: 客户端据此刷新插件相关界面; Agent 长连收到带 guide 的就立即重拉专属指令
export type PluginUpdateFrame = { t: "plugin_update"; id: string; change: PluginChange; version?: string; guide?: string };

// 插件数据: ver 每改一次加 1, 写入必须带读到的 ver (新建为 0); rev 是该账号该插件内递增的变更序号, 增量同步用
export type PDataItem = { id: string; ver: number; rev: number; updated: number; deleted?: true; body?: unknown };
// reset: since 早于回收掉的墓碑, 增量会漏删除, 这一页从头给; 客户端先清空本地副本再用
export type PDataList = { items: PDataItem[]; rev: number; more: boolean; reset?: true };
export type PDataPut = { ver: number; body: unknown };
// 批量写: 每行独立生效, deleted 为 true 时写墓碑; 结果按顺序给出新行, 冲突时的当前行或错误
export type PDataBatch = { items: { id: string; ver: number; body?: unknown; deleted?: true }[] };
export type PDataBatchResult = { items: { id: string; item?: PDataItem; conflict?: PDataItem | null; error?: string }[]; rev: number };
// 插件数据有变: 只推给该账号的界面连接, 客户端按 rev 增量拉; owner 给了表示是共享给这个账号的所有者那份 (#204), 按 ?owner= 拉
export type PDataSyncFrame = { t: "pdata_sync"; plugin: string; coll: string; rev: number; owner?: string };

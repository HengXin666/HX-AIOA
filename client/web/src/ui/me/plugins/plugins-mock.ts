// 插件页截图入口的假数据 (只在 vite dev 由 plugins.harness / plugindetail.harness 用, 生产包里剔除):
// 清单, 介绍与主题文件都直接读仓库 plugins/ 里的真文件 (挂载点, 权限, 主题色板就是上架的那份), 状态 (放行, 启用, 安装) 按场景摆好
import {
  PATH_PLUGIN_ALLOW_LIST,
  PATH_PLUGIN_DEV_MODE,
  PATH_PLUGIN_SOURCES,
  PATH_PLUGIN_TRUST_LIST,
  PATH_PLUGINS,
  parseThemeFile,
  pluginFacets,
  themePreview,
  type PluginAllow,
  type PluginDetail,
  type PluginInstall,
  type PluginList,
  type PluginManifest,
  type PluginSettingsView,
  type ThemeShown,
} from "@hx-aioa/protocol";
import { MOCK_NOW } from "../../../core/projects-mock";

const DAY = 86_400_000;
const MANIFESTS = import.meta.glob<PluginManifest>("../../../../../../plugins/*/plugin.json", { eager: true, import: "default" });
const READMES = import.meta.glob<string>("../../../../../../plugins/*/README.md", { eager: true, query: "?raw", import: "default" });
const THEME_FILES = import.meta.glob<unknown>("../../../../../../plugins/*/themes/*.json", { eager: true, import: "default" });
const DIR = /plugins\/([^/]+)\//;
const byDir = <T>(files: Record<string, T>) => Object.fromEntries(Object.entries(files).map(([k, v]) => [DIR.exec(k)?.[1] ?? k, v]));
const manifests = byDir(MANIFESTS);
const readmes = byDir(READMES);

type Item = PluginList["plugins"][number];
type State = { allowed?: boolean; enabled?: boolean; installed?: string; dev?: boolean; source?: string; fit?: Item["client"]; risky?: string[] };

// 场景: 主人 + 管理员; 已安装里有开关的 (无 Agent), 装好的 Agent 插件, 开发中的; 发现里有可启用的 (含主题) 与待放行的
const STATES: Record<string, State> = {
  "hengxin666.todo": { allowed: true, installed: "3.8.0" },
  "hengxin666.github": { allowed: true, enabled: true },
  "hengxin666.metro": { allowed: true, enabled: true, risky: ["device.location"] },
  "hengxin666.hosts": { allowed: true, enabled: true },
  "hengxin666.drive": { allowed: true, enabled: true },
  "hengxin666.mail": { allowed: true, enabled: true },
  "hengxin666.theme-nord": { allowed: true, enabled: true },
  "hengxin666.bgm": { allowed: true, risky: ["net:api.bgm.tv", "net:lain.bgm.tv", "net:bgm.tv"] },
  "hengxin666.theme-tokyo": { allowed: true },
  "hengxin666.theme-gruvbox": { allowed: true },
  "hengxin666.kit": { allowed: true },
  "hengxin666.codereview": {},
};
const enabled = new Set(Object.entries(STATES).flatMap(([id, s]) => (s.enabled ? [id] : [])));

/** 主题插件的预览: 按清单 contributes.themes 读主题文件, 与服务端 shownThemes 同一个 themePreview */
function themesOf(id: string): ThemeShown[] | undefined {
  const out = Object.entries(THEME_FILES).flatMap(([path, raw]) => {
    if (DIR.exec(path)?.[1] !== id) return [];
    const r = parseThemeFile(raw);
    return "theme" in r ? [themePreview(id, r.theme)] : [];
  });
  return out.length ? out : undefined;
}

const allowOf = (m: PluginManifest, s: State): PluginAllow | undefined => (s.allowed || s.dev ? { id: m.id, version: m.version, name: m.name, by: "u_me", at: MOCK_NOW - 3 * DAY, ...(s.risky ? { risky: s.risky } : {}), ...(s.dev ? { dev: true as const } : {}) } : undefined);
const installOf = (m: PluginManifest, s: State): PluginInstall | undefined => (s.installed ? { id: m.id, version: s.installed, name: m.name, channel: "1105", keyId: "k1", installed: MOCK_NOW - 9 * DAY, auto: true } : undefined);

function entry(m: PluginManifest, s: State): Item {
  const { id, name, summary, version, icon, tags, author, category, clients } = m;
  const themes = themesOf(id);
  const allowed = allowOf(m, s);
  const installed = installOf(m, s);
  return { id, name, summary, version, icon, tags, author, category, clients, facets: pluginFacets(m), ...(themes ? { themes } : {}), ...(allowed ? { allowed } : {}), ...(installed ? { installed } : {}), ...(enabled.has(id) ? { enabled: true as const } : {}), ...(s.dev ? { dev: true as const } : {}), ...(s.fit ? { client: s.fit } : {}), ...(s.source ? { sourceName: s.source } : {}) };
}

// 仓库里没有的两个: 第三方源待放行 (只支持安卓, 缺能力标签), 开发模式装的本地插件
const EXTRA: Item[] = [
  { id: "loli.feed", name: "资讯速递", summary: "每天早上把关注的开源与热点整理成信息流卡片。", version: "0.9.1", icon: "cloud", category: ["资讯"], tags: ["每日"], sourceName: "loli/aioa-market", facets: { platforms: ["android"], agent: true, server: false, external: ["RSS"] }, client: { level: "unsupported" } },
  { id: "hengxin666.keys", name: "密钥柜", summary: "把常用令牌加密存在服务端, Agent 按需读取, 每次读取留痕。", version: "0.3.0", icon: "key", category: ["工具"], dev: true, allowed: { id: "hengxin666.keys", version: "0.3.0", name: "密钥柜", by: "u_me", at: MOCK_NOW - DAY, dev: true }, facets: { platforms: ["web"], agent: false, server: true, external: [] } },
];

export function mockList(empty = false): PluginList {
  if (empty) return { plugins: [], admin: true, owner: true };
  const real = Object.keys(STATES).flatMap((id) => (manifests[id] ? [entry(manifests[id]!, STATES[id]!)] : []));
  return { plugins: [...real, ...EXTRA], admin: true, owner: true };
}

export function mockDetail(id: string): PluginDetail | null {
  const extra = EXTRA.find((x) => x.id === id);
  if (extra) return { manifest: { ...extra, readme: "README.md", group: { title: extra.name } } as PluginManifest, readme: "", readmeType: "markdown", admin: true, owner: true, facets: extra.facets, ...(extra.allowed ? { allowed: extra.allowed } : {}) };
  const m = manifests[id];
  const s = STATES[id];
  if (!m || !s) return null;
  const e = entry(m, s);
  const trust = Boolean(e.allowed && !s.dev);
  return {
    manifest: m,
    readme: readmes[id] ?? "",
    readmeType: "markdown",
    admin: true,
    owner: true,
    facets: e.facets,
    ...(e.themes ? { themes: e.themes } : {}),
    ...(e.allowed ? { allowed: e.allowed } : {}),
    ...(e.installed ? { installed: e.installed } : {}),
    ...(trust ? { trustable: true, trustLog: [{ id, at: MOCK_NOW - 2 * DAY, from: "1.0.0", to: m.version, result: "allowed" as const }] } : {}),
  };
}

/** 设置项: 清单里 contributes.settings 的真声明, 值取默认 */
function mockSettings(id: string): PluginSettingsView {
  const list = ((manifests[id]?.contributes as Record<string, { id: string; title?: string; type?: string; default?: unknown }[]> | undefined)?.settings ?? []).map((c) => ({ id: c.id, title: c.title ?? c.id, type: (c.type ?? "string") as PluginSettingsView["items"][number]["type"], default: c.default, value: c.default }));
  return { plugin: id, items: list };
}

const PLUGIN_RE = /^\/api\/v1\/plugins\/([^/]+)$/;
const ENABLED_RE = /^\/api\/v1\/plugins\/([^/]+)\/enabled$/;
const SETTINGS_RE = /^\/api\/v1\/plugin-settings\/([^/]+)$/;

/** harness 的路由: 列表, 详情, 启用 / 停用 (记在内存, 再取列表与详情能看到), 设置, 放行表, 信任表 */
export function pluginsRoute(path: string, init: RequestInit | undefined, q: URLSearchParams): unknown {
  if (path === PATH_PLUGINS) {
    if (q.has("fail")) return Response.json({ error: "市场源超时: raw.githubusercontent.com 10 秒没有回应" }, { status: 502 });
    const list = mockList(q.has("empty"));
    if (q.has("err")) list.error = "市场源 loli/aioa-market 拉取失败: 404 index.json 不存在";
    return list;
  }
  const on = ENABLED_RE.exec(path);
  if (on) {
    if (init?.method === "DELETE") enabled.delete(on[1]!);
    else enabled.add(on[1]!);
    return {};
  }
  const d = PLUGIN_RE.exec(path);
  if (d) return mockDetail(decodeURIComponent(d[1]!)) ?? Response.json({ error: "市场里没有这个插件" }, { status: 404 });
  const st = SETTINGS_RE.exec(path);
  if (st) return mockSettings(decodeURIComponent(st[1]!));
  if (path === PATH_PLUGIN_ALLOW_LIST) return { allow: mockList().plugins.flatMap((p) => (p.allowed ? [p.allowed] : [])), enabled: [...enabled], choices: {}, budget: { total: 0, limit: 0 }, admin: true };
  if (path === PATH_PLUGIN_TRUST_LIST) return { trust: [] };
  if (path === PATH_PLUGIN_SOURCES) return { sources: [] };
  if (path === PATH_PLUGIN_DEV_MODE) return { on: false };
  return undefined;
}

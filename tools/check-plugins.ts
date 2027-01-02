// 市场 CI: 校验 plugins/ 下每个清单, 按 "全部放进白名单" 做静态冲突检测与每日请求估算, 输出兼容报告
// 用法: node --import tsx tools/check-plugins.ts [市场目录]; 环境变量 PR_AUTHOR + CHANGED (改动的插件目录, 逗号分隔) 时校验命名空间,
// BASE (git 引用, 如 origin/main) 时检查改了的插件与 skill 有没有升版本, 新增或升版本的插件按严格规则查端声明 (#156);
// --all: 每个插件都按严格规则查端声明与 tenancy (官方源与主人私有源的 CI, #198)
import { existsSync, readdirSync, readFileSync, appendFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { bumpedSince, checkAssets, checkThemeIndex, checkBumps, checkClosures, checkCycles, checkIndex, depTable, type IndexEntry } from "./plugin-index";
import { releasedLookup } from "./client-builds";
import { checkSkillBumps, checkSkills } from "./skill-check";
import { CLIENT_KINDS, THEMES_POINT, assetError, parseThemeFile, themeContrast, themeModes, wallAssetError, OFFICIAL_MIN_VIEW_POLL_S, PERM_WEBVIEW, PLUGIN_DAILY_BUDGET, PROTOCOL_VERSION, checkManifest, checkPlugins, dailyRequests, isL2a, matrixCell, pluginNamespace, type PluginManifest, tenancyLabel } from "@hx-aioa/protocol";

const args = process.argv.slice(2);
const all = args.includes("--all");
const root = args.find((a) => !a.startsWith("--")) ?? "plugins";
// 维护者可以动任何命名空间 (含旧 id 的插件)
const MAINTAINERS = (process.env.MAINTAINERS ?? "hengxin666").toLowerCase().split(",");
// 主人的 Agent 经 hxoa 开的 PR 作者是这个 GitHub App 机器人, 按主人算
const OWNER_AGENTS = (process.env.OWNER_AGENTS ?? "lolisuperagent[bot]").toLowerCase().split(",");
const author = (process.env.PR_AUTHOR ?? "").toLowerCase();
const maintainer = MAINTAINERS.includes(author) || OWNER_AGENTS.includes(author);
const changed = new Set((process.env.CHANGED ?? "").split(",").filter(Boolean));
const errors: string[] = [];
const warns: string[] = [];
// 三方源能带自带前端的插件 id (#2624, 主人逐个放行; 默认空)
const WEBVIEW_ALLOW = (JSON.parse(readFileSync(join(import.meta.dirname, "webview-allow.json"), "utf8")) as { plugins: string[] }).plugins;

const index = JSON.parse(readFileSync(join(root, "index.json"), "utf8")) as { plugins: IndexEntry[] };
const listed = new Map(index.plugins.map((p) => [p.id, p.version]));
const ms: PluginManifest[] = [];
const raws = new Map<string, unknown>();
const dirs = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(root, d.name, "plugin.json")));
// 没有基线 (本地直接跑) 判断不了新增或升版本: 端声明缺了只提示
const strict = process.env.BASE ? bumpedSince(process.env.BASE, dirs.map((d) => d.name), root) : new Set<string>();
const notes: string[] = [];
const released = releasedLookup(dirname(resolve(import.meta.dirname)), notes);
for (const dir of dirs) {
  const json = JSON.parse(readFileSync(join(root, dir.name, "plugin.json"), "utf8")) as unknown;
  const r = checkManifest(json, { strict: strict.has(dir.name), all, released });
  for (const w of r.warns) warns.push(`${dir.name}: ${w}`);
  for (const e of r.errors) errors.push(`${dir.name}: ${e}`);
  const m = r.manifest;
  if (!m) continue;
  if (m.id !== dir.name) errors.push(`${dir.name}: 目录名与 id ${m.id} 不一致`);
  if (listed.get(m.id) !== m.version) errors.push(`${m.id}: index.json 里的版本 ${listed.get(m.id) ?? "缺失"} 与清单 ${m.version} 不一致`);
  for (const f of [m.readme, m.prompt]) if (f && !existsSync(join(root, dir.name, f))) errors.push(`${m.id}: 缺少文件 ${f}`);
  checkAssets(root, m, index.plugins.find((p) => p.id === m.id), errors);
  checkThemeIndex(root, m, index.plugins.find((p) => p.id === m.id), errors);
  for (const c of m.contributes?.[THEMES_POINT] ?? []) checkTheme(join(root, dir.name), m.id, String(c.file));
  if (author && changed.has(dir.name) && !maintainer) {
    const ns = pluginNamespace(m.id);
    if (ns !== author) errors.push(`${m.id}: 命名空间必须是 PR 作者的 GitHub 登录名 ${author}`);
  }
  // 带服务端代码的插件必须编进部署 (L2A_PLUGINS), 反过来编进去的也必须声明
  if ((m.server === true) !== isL2a(m.id)) errors.push(`${m.id}: "server": true 与服务端 L2A_PLUGINS 不一致`);
  // #2624: ui.webview 只给插件自带前端 (contributes.frontends, 沙箱 iframe); 官方源与主人私有源 (--all) 和白名单 tools/webview-allow.json 里的放行, 三方源照旧拒
  if (strict.has(dir.name) && (m.permissions ?? []).includes(PERM_WEBVIEW) && !all && !WEBVIEW_ALLOW.includes(m.id)) errors.push(`${m.id}: 三方源的 ${PERM_WEBVIEW} (插件自带前端) 要先进白名单 tools/webview-allow.json, 否则界面用 contributes.views 与 mounts (docs/design/plugin-frontend.md)`);
  // #1189: 界面变化一律推送 (refresh.data); 市场插件确要定时重取也不快于 60 秒, 估算计入每天请求
  const vp = m.budget?.viewPoll;
  if (vp && vp.everySec < OFFICIAL_MIN_VIEW_POLL_S) errors.push(`${m.id}: budget.viewPoll.everySec 不能小于 ${OFFICIAL_MIN_VIEW_POLL_S} 秒, 数据变化改用 refresh.data 推送`);
  raws.set(m.id, json);
  ms.push(m);
}

/** 主题文件 (hxTheme 1): 能解析, id 与文件名一致, 图片在且合规; 对比度不达标官方源 (--all) 拦, 别的源只提示。 */
function checkTheme(dir: string, id: string, file: string): void {
  const at = `${id}: ${file}`;
  if (!existsSync(join(dir, file))) return void errors.push(`${at} 不存在`);
  const r = parseThemeFile(JSON.parse(readFileSync(join(dir, file), "utf8")) as unknown);
  if ("error" in r) return void errors.push(`${at}: ${r.error}`);
  if (`themes/${r.theme.id}.json` !== file) errors.push(`${at}: 主题 id ${r.theme.id} 与文件名不一致`);
  for (const w of r.ignored) warns.push(`${at}: 忽略 ${w}`);
  for (const m of themeModes(r.theme)) {
    const fails = themeContrast(r.theme, m)!.pairs.filter((p) => !p.ok).map((p) => `${p.fg}/${p.bg} ${p.ratio}`);
    if (fails.length) (all ? errors : warns).push(`${at}: ${m} 对比度不达标 ${fails.join(", ")}`);
    const wall = r.theme[m]!.wallpaper?.src;
    const wallErr = wall && (existsSync(join(dir, wall)) ? wallAssetError(wall, readFileSync(join(dir, wall))) : `${wall} 不存在`);
    if (wallErr) errors.push(`${at}: ${wallErr}`);
    const pv = r.theme.previews[m];
    const pvErr = pv && (existsSync(join(dir, pv)) ? assetError(pv, readFileSync(join(dir, pv)), "shot") : `${pv} 不存在`);
    if (pvErr) errors.push(`${at}: ${pvErr}`);
  }
}

const engine = `${PROTOCOL_VERSION}.0.0`;
checkIndex(index.plugins, ms, errors, warns, raws);
checkCycles(ms, errors);
checkClosures(ms, engine, errors, warns);
if (process.env.BASE) checkBumps(process.env.BASE, ms, root, errors);
// 核心 skill 与 server/ 在市场目录的上一级 (本仓库); 别的市场仓库里没有, 只查插件 skill
const repo = dirname(resolve(root));
checkSkills(repo, root, ms, errors);
if (process.env.BASE) checkSkillBumps(process.env.BASE, repo, resolve(root), ms, errors);
const r = checkPlugins(ms, { engine, budget: PLUGIN_DAILY_BUDGET });
for (const c of r.conflicts) {
  // 单选冲突由管理员放行时指定默认, 市场里只提示
  (c.kind === "single" ? warns : errors).push(`[${c.kind}] ${c.plugins.join(", ")}: ${c.detail}`);
}

const lines = [
  "## 插件兼容报告",
  "",
  "| 插件 | 版本 | 每天估算请求 | 界面定时重取 | 谁能用 · 数据归谁 |",
  "| --- | --- | --- | --- | --- |",
  ...ms.map((m) => `| ${m.id} | ${m.version} | ${dailyRequests(m)} | ${m.budget?.viewPoll ? `${m.budget.viewPoll.everySec} 秒` : "无"} | ${tenancyLabel(m.tenancy)} |`),
  "",
  `合计每天约 ${r.total} 次, 上限 ${PLUGIN_DAILY_BUDGET}。`,
  "",
  ...depTable(ms),
  "### 插件 × 端",
  "",
  `| 插件 | ${CLIENT_KINDS.join(" | ")} |`,
  `| --- |${CLIENT_KINDS.map(() => " --- |").join("")}`,
  ...ms.map((m) => `| ${m.id} | ${CLIENT_KINDS.map((k) => matrixCell(m, k)).join(" | ")} |`),
  "",
  ...notes.map((n) => `> ${n}`),
  ...(notes.length ? [""] : []),
  ...(errors.length ? ["### 错误", ...errors.map((e) => `- ${e}`), ""] : []),
  ...(warns.length ? ["### 提示 (放行时由管理员裁决)", ...warns.map((w) => `- ${w}`), ""] : []),
];
const report = lines.join("\n");
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
process.exit(errors.length ? 1 : 0);

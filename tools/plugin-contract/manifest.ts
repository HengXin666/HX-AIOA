// 清单那一侧的边: action / command 到插件路由, 无 call 的 action 与 def.actions, views, mounts, widgets, settings 读的键
import { type Findings, lineOf, manifestFile, type Src } from "./core.ts";

type Route = { method: string; path: string; re: RegExp; handler: (...a: unknown[]) => unknown };
// 只取扫描用到的字段; 清单的真类型在 protocol, 这里按 JSON 读, 少字段就当没有
type Manifest = { clients?: string[]; contributes?: Record<string, any[]> };
export type PluginDef = { manifest?: Manifest; routes?: (ctx: unknown) => Route[]; views?: Record<string, { act?: unknown }>; actions?: Record<string, unknown> };
export type Protocol = { actionName: (plugin: string, id: string) => string; callParams: (path: string) => string[] };

const HEUR = 4000;
const INPUT = "action.input↔handler";
const SIDES = ["web", "android"] as const;
const sample = (path: string) => path.replace(/\{(\w+)\}/g, "x1");
const stubCtx = (id: string) => ({ id, env: {}, table: (n: string) => n, settings: () => ({}), core: () => ({}), fetch, timers: {}, service: () => undefined });
const fnText = (f: unknown) => (typeof f === "function" ? f.toString() : "");
// 处理函数把整包入参交给帮手函数时, 它读了哪些键这层文本看不见
const opaqueBag = (src: string) => /\w+\(\s*(?:\w+\.)?(?:url\.searchParams|searchParams|q|b|body|args|input)\s*[,)]/.test(src) || /\w+\([^)]*\bargs\b/.test(src);

function readsOf(src: string): Set<string> {
  const s = new Set<string>();
  for (const m of src.matchAll(/\.get\(\s*["'`](\w+)["'`]/g)) s.add(m[1]!);
  for (const m of src.matchAll(/\b(?:b|body|args|a|input|o|j)\??\.(\w+)/g)) s.add(m[1]!);
  for (const m of src.matchAll(/\b(?:b|body|args|a|input)\??\.\[?["'](\w+)["']\]?/g)) s.add(m[1]!);
  for (const m of src.matchAll(/(?:field|str|num|int|bool|req\w*|opt\w*)\(\s*\w+\s*,\s*["'](\w+)["']/g)) s.add(m[1]!);
  for (const m of src.matchAll(/const\s*\{([^}]+)\}\s*=\s*(?:b|body|args|input)\b/g)) for (const k of m[1]!.split(",")) s.add(k.split(":")[0]!.trim());
  return s;
}

export type ClientText = (host: string, side: (typeof SIDES)[number]) => boolean;

export function checkManifest(out: Findings, src: Src, id: string, def: PluginDef, proto: Protocol, core: Route[], clientHas: ClientText) {
  const mf = manifestFile(id);
  const m = def.manifest ?? {};
  const c = m.contributes ?? {};
  const add = (edge: string, level: "error" | "warn" | "info", where: string, subject: string, detail: string) => out.add({ plugin: id, edge, level, where, subject, detail });
  let routes: Route[] = [];
  try {
    routes = def.routes ? def.routes(stubCtx(id)) : [];
  } catch (e) {
    add("routes", "warn", "routes()", "routes", `routes() 在桩 ctx 上抛错, 路由相关的边没法核: ${String(e).slice(0, 120)}`);
  }
  const views = new Set<string>((c.views ?? []).map((v) => v.id));
  const codeViews = new Set(Object.keys(def.views ?? {}));

  const declaredShort = new Set<string>();
  for (const a of c.actions ?? []) {
    const where = lineOf(src, mf, `"${a.id}"`);
    const props = Object.keys(a.input?.properties ?? {});
    const required: string[] = a.input?.required ?? [];
    if (!a.call) {
      const short = proto.actionName(id, a.id);
      declaredShort.add(short);
      const fn = def.actions?.[short];
      if (!fn) {
        add("action→def.actions", "error", where, a.id, `${a.id}: 没有 call, 代码也没有 def.actions["${short}"] (usable() 会悄悄滤掉它)`);
        continue;
      }
      const reads = readsOf(fnText(fn));
      for (const r of required) if (!reads.has(r) && !opaqueBag(fnText(fn)) && fnText(fn).length < HEUR) add(INPUT, "info", where, `${a.id}.${r}`, `${a.id}: 必填入参 ${r} 在 def.actions.${short} 里看不出读过 (启发式)`);
      continue;
    }
    const hit = routes.find((r) => r.method === a.call.method && r.re.test(sample(a.call.path)));
    if (!hit) {
      const coreHit = core.find((r) => r.method === a.call.method && r.re.test(sample(a.call.path)));
      const other = routes.find((r) => r.re.test(sample(a.call.path)));
      const why = coreHit ? " (命中的是核心路由, viaRoute 只查本插件路由, 运行时 404)" : other ? ` (路径存在, 方法是 ${other.method})` : "";
      add("action.call→route", "error", where, a.id, `${a.id}: ${a.call.method} ${a.call.path} 没有命中本插件任何路由${why}`);
      continue;
    }
    const pathPs = new Set(proto.callParams(a.call.path));
    for (const p of pathPs) {
      if (!props.includes(p)) add("action.input↔path", "error", where, `${a.id}.${p}`, `${a.id}: 路径参数 {${p}} 没在 input.properties 声明 (调用方与 Agent 不知道要传)`);
      else if (!required.includes(p)) add("action.input↔path", "warn", where, `${a.id}.${p}`, `${a.id}: 路径参数 {${p}} 不在 input.required (缺了 viaRoute 回 400)`);
    }
    const body = fnText(hit.handler);
    const reads = readsOf(body);
    const opaque = (!/\b(?:readJson|searchParams)\b/.test(body) && reads.size === 0) || opaqueBag(body);
    for (const p of props) if (!pathPs.has(p) && !reads.has(p) && !opaque && body.length < HEUR) add(INPUT, "info", where, `${a.id}.${p}`, `${a.id}: 声明了 input.${p}, 路由处理 (${hit.method} ${hit.path}) 里看不出读过 (启发式)`);
    if (a.call.method === "GET" || a.call.method === "DELETE") {
      for (const k of reads) if (body.includes(`searchParams.get("${k}")`) && !props.includes(k)) add(INPUT, "warn", where, `${a.id}?${k}`, `${a.id}: 处理函数读查询参数 "${k}", input 没声明 (Agent 与客户端不会传)`);
    }
  }
  for (const k of Object.keys(def.actions ?? {})) if (!declaredShort.has(k)) add("def.actions→manifest", "error", `def.actions.${k}`, k, `代码实现了 action "${k}", 清单没声明 (调不到)`);

  for (const v of views) if (!codeViews.has(v)) add("view→code", "error", lineOf(src, mf, `"${v}"`), v, `清单界面 ${v} 没有 def.views 实现 (取界面 404)`);
  for (const v of codeViews) if (!views.has(v)) add("code→view", "warn", `def.views["${v}"]`, v, `代码界面 ${v} 清单没声明 (宿主 404, 死代码或漏声明)`);

  for (const mt of c.mounts ?? []) {
    const where = lineOf(src, mf, `"${mt.id}"`);
    if (mt.view && !views.has(mt.view)) add("mount→view", "error", where, mt.id, `挂载 ${mt.id} 指向没声明的界面 ${mt.view}`);
    else if (mt.view && !codeViews.has(mt.view)) add("mount→view", "error", where, mt.id, `挂载 ${mt.id} 的界面 ${mt.view} 没有代码`);
    if (!mt.host) continue;
    const clients: string[] = mt.clients ?? m.clients ?? [...SIDES];
    for (const side of SIDES) if (clients.includes(side) && !clientHas(mt.host, side)) add("mount.host→client", "warn", where, `${mt.id}@${side}`, `挂载 ${mt.id} 的 host "${mt.host}" 在 ${side} 端源码里找不到这个字面量`);
  }
  for (const w of c.widgets ?? []) for (const it of w.panel?.items ?? []) {
    const v = it.props?.view;
    if (it.type === "plugin_view" && v && !views.has(v)) add("widget→view", "error", lineOf(src, mf, `"${v}"`), `${w.id}/${it.id}`, `组件 ${w.id} 的 ${it.id} 显示没声明的界面 ${v}`);
  }
  for (const cmd of c.commands ?? []) {
    const api = cmd.run?.api;
    if (!api) continue;
    const path = new URL(api, "http://h").pathname;
    if (routes.some((r) => r.method === "POST" && r.re.test(path)) || path.startsWith(`/api/v1/pdata/${id}/`)) continue;
    const other = routes.find((r) => r.re.test(path));
    add("command.run.api→route", "error", lineOf(src, mf, `"${cmd.id}"`), cmd.id, `命令 ${cmd.id}: run.api ${api} 没有命中本插件的 POST 路由${other ? ` (存在的是 ${other.method}, 命令只转发 POST)` : ""}, 运行时回 403 "只能调用插件自己的接口"`);
  }
}

const SETTINGS_READ = /\.settings\([^)]*\)(?:\[\s*([A-Za-z_.$"'0-9]+)\s*\]|\.(\w+))/g;

// ctx.settings(u)[KEY] 读的键要在清单 contributes.settings 里; KEY 是常量时按源码里的 const 解出字面量
export function checkSettings(out: Findings, src: Src, plugins: Record<string, PluginDef>, pluginOf: (f: string) => string | undefined) {
  const server = src.files("server/src", /\.ts$/);
  const all = [...server, ...src.files("protocol/src", /\.ts$/)];
  const ids = Object.keys(plugins);
  const resolve = (name: string, depth = 0): string | undefined => {
    if (depth > 4) return;
    for (const f of all) {
      const mm = new RegExp(`const\\s+${name}\\s*=\\s*["'\`]([^"'\`$]+)["'\`]`).exec(src.read(f));
      if (mm) return mm[1];
    }
    for (const f of server) {
      const mm = new RegExp(`const\\s+${name}\\s*=\\s*\`\\$\\{(\\w+)\\}([^\`]*)\``).exec(src.read(f));
      if (!mm) continue;
      const base = resolve(mm[1]!, depth + 1) ?? ids.find((i) => i.toUpperCase().includes(mm[1]!.replace(/_PLUGIN$/, "")));
      if (base) return base + mm[2];
    }
  };
  for (const f of server) {
    const id = pluginOf(f);
    if (!id) continue;
    const declared = new Set<string>((plugins[id]!.manifest?.contributes?.settings ?? []).map((s) => s.id));
    src.read(f).split("\n").forEach((line, i) => {
      for (const mm of line.matchAll(SETTINGS_READ)) {
        const raw = (mm[1] ?? mm[2])!;
        const key = /^["']/.test(raw) ? raw.slice(1, -1) : (resolve(raw) ?? raw);
        if (!declared.has(key)) out.add({ plugin: id, edge: "settings read→manifest", level: "error", where: `${f}:${i + 1}`, subject: key, detail: `读设置键 ${raw}${key !== raw ? ` (= "${key}")` : ""}, 清单 contributes.settings 没声明 (永远是 undefined)` });
      }
    });
  }
}

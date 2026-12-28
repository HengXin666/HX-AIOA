// 插件通用动作 (#1170): ls 列出所属账号启用的插件动作, run 执行一条; 动作由插件清单 actions 声明, 命令行不点名任何插件
import { ApiError, call, enc } from "./http.mjs";
import { ctxProfile } from "./ctx.mjs";
import { PATH_CTX_PLUGIN_ACTIONS, PATH_PLUGIN_ACTIONS } from "./proto.mjs";

const USAGE = "用法: hxaioa plugin ls [--json] | hxaioa plugin run <插件> <动作> [--json '{...}'|-]";

/** 一条动作一行: 动作名 [写] 标题: 说明 (入参 a*, b; * 必填)。 */
export function actionLine(a) {
  const req = new Set(a.input?.required ?? []);
  const fields = Object.keys(a.input?.properties ?? {}).map((k) => `${k}${req.has(k) ? "*" : ""}`);
  return `  ${a.action}${a.write ? " [写]" : ""} ${a.title}${a.summary ? `: ${a.summary}` : ""}${fields.length ? ` (入参 ${fields.join(", ")})` : ""}`;
}

/** 按插件分组的文字列表。 */
export function actionsText(list) {
  if (!list.length) return "所属账号没有启用带动作的插件";
  const lines = [];
  let last = "";
  for (const a of list) {
    if (a.plugin !== last) lines.push(`${(last = a.plugin)}`);
    lines.push(actionLine(a));
  }
  return lines.join("\n");
}

/** 插件写全 id 或只写名字 (todo = hengxin666.todo), 只写名字时按列表认, 认不出或撞名就报错。 */
export function resolvePlugin(list, name) {
  if (name.includes(".")) return name;
  const ids = [...new Set(list.map((a) => a.plugin).filter((p) => p.split(".").pop() === name))];
  if (ids.length !== 1) throw new ApiError(0, ids.length ? `插件 ${name} 有多个: ${ids.join(", ")}, 写全 id` : `没有启用名为 ${name} 的插件, 先 hxaioa plugin ls`);
  return ids[0];
}

function argsOf(raw, stdin) {
  if (raw === undefined) return {};
  const text = raw === "-" ? stdin() : raw;
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    throw new ApiError(0, "--json 要是 JSON 对象, 如 '{\"q\":\"进击的巨人\"}'");
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ApiError(0, "--json 要是 JSON 对象");
  return v;
}

// --json 在全局是开关: run 的入参是 --json 后面那个位置参数 (不写 --json 直接跟在动作后面也行)
// 没有群 key 只登录了外接令牌 (hxaioa ctx login) 时走令牌的同一套口: 按颁发人账号算启用, 写动作只有令牌颁发时放行的才列才能执行
export function target(cfg, v) {
  if (cfg.key) return { cfg, base: PATH_PLUGIN_ACTIONS };
  const p = ctxProfile(v);
  return p.server && p.key ? { cfg: { server: p.server, key: p.key }, base: PATH_CTX_PLUGIN_ACTIONS } : { cfg, base: PATH_PLUGIN_ACTIONS };
}

export async function plugin(cfg0, v, [sub, name, action, raw], out, stdin) {
  const { cfg, base } = target(cfg0, v);
  if (sub === "ls") {
    const r = await call(cfg, "GET", base);
    return out(v.json ? r : actionsText(r.actions ?? []));
  }
  if (sub !== "run" || !name || !action) throw new ApiError(0, USAGE);
  const id = name.includes(".") ? name : resolvePlugin((await call(cfg, "GET", base)).actions ?? [], name);
  const r = await call(cfg, "POST", `${base}/${enc(id)}/${enc(action)}`, argsOf(raw, stdin));
  out(r && typeof r === "object" && typeof r.text === "string" ? r.text : r);
}

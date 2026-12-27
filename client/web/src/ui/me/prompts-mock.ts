import {
  allModels,
  checkPrompt,
  checkSpecCreate,
  checkSpecStep,
  CONNECT_PARTS_PROMPT,
  CONNECT_SPECS,
  connectRouteOfPrompt,
  modelChain,
  PATH_PROMPT_ASSEMBLED,
  PATH_PROMPT_MODEL_ACTIVE,
  PATH_PROMPT_MODELS,
  PATH_PROMPT_VENDOR_STEP,
  PATH_PROMPTS,
  FEATURED_PRODUCTS,
  vendorList,
  vendorModel,
  vendorName,
  promptDef,
  promptPreview,
  PROMPT_DEFS,
  renderPrompt,
  renderSection,
  resolveSpec,
  sectionBody,
  SPEC_DEFAULT,
  SPEC_PRESETS,
  SPEC_PREVIEW_ROUTES,
  SPEC_ROUTE_TITLES,
  SPEC_STEPS,
  specRoutePrompt,
  specStale,
  specStep,
  type AssembledPrompt,
  type ConnectRoute,
  type PromptDef,
  type PromptId,
  type PromptItem,
  type PromptOverride,
  type SpecModelsState,
  type SpecPreview,
  type SpecSaved,
} from "@hx-aioa/protocol";
import type { MockRoute } from "../dev/harness";

// 提示词页的假服务端 (?prmock 与 ?mock=settings 共用, 生产包里没有): 仓库里的默认正文加两条假覆盖 (#313)
const RAW = import.meta.glob<string>("../../../../../server/src/prompts/*.md", { query: "?raw", import: "default", eager: true });
const DEFAULTS: Record<string, string> = Object.fromEntries(Object.entries(RAW).map(([p, t]) => [p.slice(p.lastIndexOf("/") + 1, -".md".length), t.replace(/\n$/, "")]));
const AT = Date.now() - 3_600_000;
const overrides = new Map<string, PromptOverride>([
  ["guide", { text: `${DEFAULTS["guide"]}\n- 每次干完活在群里用一句话说清做了什么。`, at: AT, by: "u1" }],
  ["ctx-grant", { text: `${DEFAULTS["ctx-grant"]}\n4. 回帖先给结论。`, at: AT, by: "u1" }],
]);
const STALE = [{ id: "setup-role-task", override: { text: "你按定时做下面的任务, 结果发到这个群; 没有新东西就不出声。", at: AT, by: "u1" }, reason: "注册表里已经没有这条 (提示词合并或改名了), 正文不再生效" }];
const PLUGIN_PROMPT = "你是主人的 \"点子整理员\", 群 \"{{title}}\"。主人在这里随手丢想法和要做的事, 你整理成待办。";

// 拼好的全文: 用示例值在浏览器里拼一份, 形状与服务端一样
function assembled(plugin: boolean): AssembledPrompt {
  const eff = (id: string) => overrides.get(id)?.text ?? DEFAULTS[id] ?? "";
  const vars = (id: string) => Object.fromEntries((promptDef(id)?.vars ?? []).map((v) => [v.name, v.sample]));
  const task = renderPrompt(eff("plugin-task"), { ...vars("plugin-task"), body: renderPrompt(PLUGIN_PROMPT, { title: "点子待办" }), gh: "" });
  const feed = renderPrompt(eff("feed-format"), vars("feed-format"));
  const guide = renderPrompt(eff("guide"), { ...vars("guide"), title: plugin ? "点子待办" : "福利羊毛", feed: plugin ? "" : feed, plugin: plugin ? task : "" });
  const setup = renderPrompt(eff("setup-again"), { ...vars("setup-again"), ...(plugin ? { plugin: "点子待办", task: "" } : {}) });
  const parts: AssembledPrompt["parts"] = [{ kind: "prompt", id: "guide", title: "专属指令" }, ...(plugin ? [{ kind: "prompt" as const, id: "plugin-task" as const, title: "插件任务" }, { kind: "plugin" as const, id: "alice.todo", name: "点子待办", source: "插件 点子待办 (alice.todo) 自带的 prompt.md, 装插件时从插件源取的, 归插件维护", text: PLUGIN_PROMPT }] : [{ kind: "prompt" as const, id: "feed-format" as const, title: "信息流推送格式" }]), { kind: "prompt", id: "setup-again", title: "接入语: 重新设置" }];
  const targets = [{ channel: "c_demo", title: "福利羊毛", key: "k1", name: "羊毛助手", skill: true }];
  return { label: plugin ? "示例群 + 插件 点子待办" : "示例群 福利羊毛 (信息流)", sample: true, guide, setup, parts, targets, plugins: [{ id: "alice.todo", name: "点子待办" }] };
}

// 特化模型 (#1780) 的假服务端: 与 server/src/prompts/store.ts 同一套协议函数, 接入语骨架照 connect.ts 拼五段
const spec: SpecSaved = { active: SPEC_DEFAULT, models: [] };
const base = (id: PromptId) => overrides.get(id)?.text ?? DEFAULTS[id] ?? "";
const textIn = (model: string, id: PromptId) => resolveSpec(modelChain(allModels(spec), model), id, base(id));
const samples = (def: PromptDef) => Object.fromEntries(def.vars.map((v) => [v.name, v.sample]));
const tidy = (s: string) => s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
function connectText(text: (id: PromptId) => string, id: PromptId, route: ConnectRoute, vars: Record<string, string>): string {
  const sp = CONNECT_SPECS[route];
  const part = (k: string) => renderSection(text(CONNECT_PARTS_PROMPT), k, vars).trim();
  const parts = { identity: part(sp.identity), taskPart: vars.task?.trim() ? part("task") : "", setupPart: part("setup"), modePart: sp.modes.map(part).filter(Boolean).join("\n\n"), keepPart: part("keep") };
  return tidy(renderPrompt(text(id), { ...vars, ...parts }));
}
function previewOf(model: string, def: PromptDef): string {
  const route = connectRouteOfPrompt(def.id);
  return route ? connectText((x) => textIn(model, x), def.id, route, samples(def)) : promptPreview(textIn(model, def.id), def);
}
const vendorsOf = () => Object.fromEntries(vendorList(FEATURED_PRODUCTS, Object.keys(spec.vendors ?? {})).flatMap((g) => g.keys).map((k) => [k, vendorModel(spec, k)]));
const modelsState = (): SpecModelsState => ({ active: spec.active, presets: [...SPEC_PRESETS], models: spec.models, steps: [...SPEC_STEPS], stale: specStale(spec, base), vendors: vendorsOf() });
const VENDOR_RE = new RegExp(`^${PATH_PROMPT_VENDOR_STEP.replace("{vendor}", "([^/]+)").replace("{step}", "([^/]+)")}$`);
// 按厂商改一步 (#2049): 同服务端 putVendorStep, 第一次改建它自己的模型并绑上
function vendorRoute(vendor: string, step: string, init?: RequestInit): unknown {
  let own = spec.models.find((m) => m.vendor === vendor && spec.vendors?.[vendor] === m.id);
  if (init?.method === "DELETE") {
    if (!own?.steps[step]) return bad(`没有改过 ${step}`);
    delete own.steps[step];
    return { model: own, state: modelsState() };
  }
  if (!own) {
    own = { id: `m_${Math.random().toString(36).slice(2, 10)}`, name: `${vendorName(vendor)} · 我改的`, extends: vendorModel(spec, vendor), builtin: false, note: "", steps: {}, vendor };
    spec.models.push(own);
    spec.vendors = { ...spec.vendors, [vendor]: own.id };
  }
  own.steps[step] = { text: body<{ text: string }>(init).text, at: Date.now(), by: "u1" };
  return { model: own, state: modelsState() };
}
function modelPreview(id: string, asked: string | null): SpecPreview {
  const chain = modelChain(allModels(spec), id);
  const routes = SPEC_PREVIEW_ROUTES.map((route) => {
    const prompt = specRoutePrompt(route);
    return { route, title: SPEC_ROUTE_TITLES[route], prompt, text: previewOf(id, promptDef(prompt)!) };
  });
  const keys = [...new Set(chain.flatMap((c) => Object.keys(c.steps)))];
  const changed = keys.flatMap((key) => {
    const s = specStep(key);
    if (!s) return [];
    const full = textIn(id, s.prompt);
    return [{ step: key, title: s.title, from: chain.find((c) => c.steps[key])!.name, text: s.section ? sectionBody(full, s.section) : full }];
  });
  const st = asked ? specStep(asked) : undefined;
  return { model: id, chain: chain.map((c) => c.id), routes, changed, ...(st ? { step: { key: st.key, text: st.section ? sectionBody(textIn(id, st.prompt), st.section) : textIn(id, st.prompt) } } : {}) };
}
const bad = (error: string) => Response.json({ error, code: /^没有/.test(error) ? "not_found" : "bad_request" }, { status: /^没有/.test(error) ? 404 : 400 });
const body = <T>(init?: RequestInit) => JSON.parse(String(init?.body ?? "{}")) as T;

function modelsRoute(path: string, init: RequestInit | undefined, url: URL): unknown {
  const method = init?.method ?? "GET";
  if (path === PATH_PROMPT_MODEL_ACTIVE) {
    const { id } = body<{ id: string }>(init);
    if (!allModels(spec).some((m) => m.id === id)) return bad(`没有模型 ${id}`);
    spec.active = id;
    return { state: modelsState() };
  }
  if (path === PATH_PROMPT_MODELS) {
    if (method === "GET") return modelsState();
    const b = body<{ name: string; extends?: string }>(init);
    const err = checkSpecCreate(spec, b);
    if (err) return bad(err);
    const model = { id: `m_${Math.random().toString(36).slice(2, 10)}`, name: b.name.trim(), extends: b.extends ?? spec.active, builtin: false, note: "", steps: {} };
    spec.models.push(model);
    return { model, state: modelsState() };
  }
  const seg = path.slice(PATH_PROMPT_MODELS.length + 1).split("/").map(decodeURIComponent);
  const id = seg[0]!;
  if (seg[1] === "preview") return modelPreview(id, url.searchParams.get("step"));
  const m = spec.models.find((x) => x.id === id);
  if (!m) return bad(allModels(spec).some((x) => x.id === id) ? "内置预设只读; 先新增一个继承它的模型再改" : `没有模型 ${id}`);
  if (seg[1] === "steps" && seg[2]) {
    const step = seg[2];
    if (method === "DELETE") delete m.steps[step];
    else {
      const { text } = body<{ text: string }>(init);
      const err = checkSpecStep(allModels(spec), m, step, text, base);
      if (err) return bad(err);
      m.steps[step] = { text, at: Date.now(), by: "u1" };
    }
    return { model: m, state: modelsState() };
  }
  spec.models = spec.models.filter((x) => x !== m).map((x) => (x.extends === id ? { ...x, extends: m.extends } : x));
  if (spec.active === id) spec.active = m.extends ?? SPEC_DEFAULT;
  return { state: modelsState() };
}

function itemOf(def: PromptDef): PromptItem {
  const o = overrides.get(def.id);
  const effective = textIn(spec.active, def.id);
  return { def, default: DEFAULTS[def.id] ?? "", ...(o ? { override: o } : {}), effective, preview: previewOf(spec.active, def) };
}


/** 只接提示词接口, 其余返回 undefined 交给别的假路由。 */
export const promptsRoute: MockRoute = (path, init, url) => {
  const v = VENDOR_RE.exec(path);
  if (v) return vendorRoute(decodeURIComponent(v[1]!), decodeURIComponent(v[2]!), init);
  if (path === PATH_PROMPT_MODEL_ACTIVE || path === PATH_PROMPT_MODELS || path.startsWith(`${PATH_PROMPT_MODELS}/`)) return modelsRoute(path, init, url);
  if (path === PATH_PROMPTS) return { prompts: (PROMPT_DEFS as readonly PromptDef[]).map(itemOf), stale: STALE };
  if (path === PATH_PROMPT_ASSEMBLED) return assembled(url.searchParams.has("plugin"));
  if (!path.startsWith(`${PATH_PROMPTS}/`)) return undefined;
  const id = decodeURIComponent(path.slice(PATH_PROMPTS.length + 1));
  const def = promptDef(id);
  if (!def && init?.method === "DELETE" && STALE.some((x) => x.id === id)) {
    STALE.splice(0);
    return { ok: true };
  }
  if (!def) return Response.json({ error: "没有这个提示词", code: "not_found" }, { status: 404 });
  if (init?.method === "DELETE") overrides.delete(def.id);
  else {
    const text = (JSON.parse(String(init?.body ?? "{}")) as { text: string }).text;
    const bad = checkPrompt(text, def);
    if (bad) return Response.json({ error: bad, code: "bad_request" }, { status: 400 });
    overrides.set(def.id, { text, at: Date.now(), by: "u1" });
  }
  return { item: itemOf(def) };
};

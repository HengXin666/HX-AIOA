import {
  allModels,
  checkPrompt,
  checkSpecCreate,
  checkSpecStep,
  connectRouteOfPrompt,
  modelChain,
  promptDef,
  promptPreview,
  PROMPT_DEFS,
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
  type PromptDef,
  type PromptId,
  type PromptItem,
  type PromptOverride,
  type PromptStale,
  type SpecCreate,
  type SpecModel,
  type SpecModelsState,
  type SpecPreview,
  type SpecSaved,
  FEATURED_PRODUCTS,
  MAX_SPEC_MODELS,
  parseVendor,
  vendorList,
  vendorModel,
  vendorName,
  agentVendor,
  vendorSteps,
  type AgentKind,
  type AgentProduct,
} from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";
import type { PromptBook } from "./book";
import { sayConnect } from "./connect";
import { PROMPT_DEFAULTS } from "./defaults";

const KV_PROMPT_OVERRIDES = "prompt_overrides";
// 特化模型 (#1780) 与旧的整份覆盖同存一个 KV 键 (唤醒只读一行, cf-baseline 的 init 读数不变): 保留键 @models 存 { active, models }, 只有用户模型的 diff
export const SPEC_KEY = "@models";
const GONE = "注册表里已经没有这条 (提示词合并或改名了), 正文不再生效";
type Overrides = Record<string, PromptOverride>;
type Stored = Record<string, PromptOverride | SpecSaved>;
type Kv = Pick<DurableObjectStorage, "get" | "put">;
/** 切点 prompt.model 的接线 (#1780): Hub 起来后由 bindModel 换成 aop.runSync, 单测与工具只跑 core:。 */
export type ModelVia = (id: PromptId, model: string, core: () => string) => string;
const CORE_VIA: ModelVia = (_id, _model, core) => core();
const EMPTY: SpecSaved = { active: SPEC_DEFAULT, models: [] };

// 覆盖不再生效的原因: 条目没了, 或与现在的变量与分节对不上; 生效的为 null
function staleReason(id: string, o: PromptOverride): string | null {
  const def = promptDef(id);
  if (!def) return GONE;
  const bad = checkPrompt(o.text, def);
  return bad ? `与现在的写法对不上 (${bad}), 正文不再生效, 用的是默认` : null;
}

const newId = () => `m_${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;

// 主账号改过的提示词: 一个 KV 键, 整张表一起读写; Hub 启动时先 load, 之后同步读。失效的覆盖原样留着, 列表里标出来
export class PromptStore implements PromptBook {
  private cache: Overrides = {};
  private bad = new Map<string, string>();
  private spec: SpecSaved = EMPTY;
  private memo = new Map<string, string>();
  private via: ModelVia = CORE_VIA;

  constructor(private readonly storage: Kv) {}

  /** 生效正文的解析挂到切点 prompt.model (插件可叠加); 不调就只跑 core:。 */
  bindModel(via: ModelVia): void {
    this.via = via;
    this.memo.clear();
  }

  /** Hub 起来时读一次; 给了 core 就把生效正文的解析挂到切点 prompt.model (#1780)。 */
  async load(core?: Core): Promise<void> {
    if (core) this.bindModel((id, model, inner) => aop.runSync(core, "prompt.model", { id, model }, () => ({ text: inner() })).text);
    this.use((await this.storage.get<Stored>(KV_PROMPT_OVERRIDES)) ?? {});
  }

  private use(next: Stored): void {
    const { [SPEC_KEY]: raw, ...rest } = next;
    const spec = raw as SpecSaved | undefined;
    this.cache = rest as Overrides;
    this.spec = spec && Array.isArray(spec.models) ? spec : EMPTY;
    this.memo.clear();
    this.bad = new Map(Object.entries(this.cache).flatMap(([id, o]) => {
      const reason = staleReason(id, o);
      return reason ? [[id, reason] as const] : [];
    }));
  }

  private live(id: PromptId): PromptOverride | undefined {
    return this.bad.has(id) ? undefined : this.cache[id];
  }

  /** 模型链之下的底: 旧的整份覆盖, 否则默认。 */
  base(id: PromptId): string {
    return this.live(id)?.text ?? PROMPT_DEFAULTS[id];
  }

  private models(): SpecModel[] {
    return allModels(this.spec);
  }

  /** 当前选中的模型 (没了就回默认)。 */
  active(): string {
    return this.models().some((m) => m.id === this.spec.active) ? this.spec.active : SPEC_DEFAULT;
  }

  /** core: 模型链上最近一份改写 > 旧的整份覆盖 > 默认。 */
  private resolved(model: string, id: PromptId): string {
    return resolveSpec(modelChain(this.models(), model), id, this.base(id));
  }

  /** 某个模型下的生效正文, 经切点 prompt.model; core: 的解析结果按 (模型, id) 记住, 存一次清一次。 */
  textIn(model: string, id: PromptId): string {
    return this.via(id, model, () => {
      const k = `${model}\u0000${id}`;
      let hit = this.memo.get(k);
      if (hit === undefined) this.memo.set(k, (hit = this.resolved(model, id)));
      return hit;
    });
  }

  text(id: PromptId): string {
    return this.textIn(this.active(), id);
  }

  /** 发给某个 Agent 的提示词按它的厂商取 (#2049): 厂商绑的模型 > 预设绑定 > 旧的全局选中。 */
  forAgent(g: { kind: AgentKind; product?: AgentProduct | undefined }): PromptBook {
    const model = vendorModel(this.spec, agentVendor(g));
    return { text: (id) => this.textIn(model, id) };
  }

  item(def: PromptDef): PromptItem {
    const override = this.live(def.id);
    const effective = this.text(def.id);
    return { def, default: PROMPT_DEFAULTS[def.id], ...(override ? { override } : {}), effective, preview: this.preview(def, effective, this) };
  }

  // 骨架 (#693) 的预览按接法拼上片段, 示例值来自注册表
  private preview(def: PromptDef, effective: string, book: PromptBook): string {
    const route = connectRouteOfPrompt(def.id);
    if (!route) return promptPreview(effective, def);
    const inner: PromptBook = { text: (id) => (id === def.id ? effective : book.text(id)) };
    return sayConnect(inner, def.id, route, Object.fromEntries(def.vars.map((x) => [x.name, x.sample])), { feed: true });
  }

  items(): PromptItem[] {
    return (PROMPT_DEFS as readonly PromptDef[]).map((d) => this.item(d));
  }

  stale(): PromptStale[] {
    return [...this.bad].map(([id, reason]) => ({ id, override: this.cache[id]!, reason }));
  }

  /** 保存覆盖; 与默认一字不差时等于恢复默认。 */
  async set(id: PromptId, text: string, by: string, at = Date.now()): Promise<void> {
    const next: Overrides = { ...this.cache };
    if (text === PROMPT_DEFAULTS[id]) delete next[id];
    else next[id] = { text, at, by };
    await this.save(next, this.spec);
  }

  /** 删掉覆盖 (恢复默认, 或清掉已失效的); 本来就没有返回 false。 */
  async reset(id: string): Promise<boolean> {
    if (!this.cache[id]) return false;
    const next: Overrides = { ...this.cache };
    delete next[id];
    await this.save(next, this.spec);
    return true;
  }

  private async save(next: Overrides, spec: SpecSaved): Promise<void> {
    const stored: Stored = spec.models.length || spec.active !== SPEC_DEFAULT || Object.keys(spec.vendors ?? {}).length ? { ...next, [SPEC_KEY]: spec } : next;
    this.use(stored);
    await this.storage.put(KV_PROMPT_OVERRIDES, stored);
  }

  // ---- 特化模型 (#1780) ----

  modelsState(): SpecModelsState {
    const keys = vendorList(FEATURED_PRODUCTS, Object.keys(this.spec.vendors ?? {})).flatMap((g) => g.keys);
    const vendors = Object.fromEntries(keys.map((k) => [k, vendorModel(this.spec, k)]));
    return { active: this.active(), presets: [...SPEC_PRESETS], models: this.spec.models, steps: [...SPEC_STEPS], stale: specStale(this.spec, (id) => this.base(id)), vendors };
  }

  model(id: string): SpecModel | undefined {
    return this.models().find((m) => m.id === id);
  }

  /** 模型下拉里选中一个; 没有这个模型返回原因。 */
  async setActive(id: string): Promise<string | null> {
    if (!this.model(id)) return `没有模型 ${id}`;
    await this.save(this.cache, { ...this.spec, active: id });
    return null;
  }

  /** 新增 B 模型: 默认继承当前选中, 一步不改 (全部继承)。 */
  async createModel(body: SpecCreate): Promise<SpecModel | string> {
    const bad = checkSpecCreate(this.spec, body);
    if (bad) return bad;
    let id = newId();
    while (this.model(id)) id = newId();
    const m: SpecModel = { id, name: body.name.trim(), extends: body.extends ?? this.active(), builtin: false, note: "", steps: {} };
    await this.save(this.cache, { ...this.spec, models: [...this.spec.models, m] });
    return m;
  }

  private userModel(id: string): SpecModel | string {
    const m = this.spec.models.find((x) => x.id === id);
    if (m) return m;
    return this.model(id) ? "内置预设只读; 先新增一个继承它的模型再改" : `没有模型 ${id}`;
  }

  /** 只重写一步: 存这一步的 diff; 与父模型这一步一字不差时等于还原。 */
  async putStep(id: string, step: string, text: string, by: string, check: (book: PromptBook, prompt: PromptId, full: string) => string | null, at = Date.now()): Promise<SpecModel | string> {
    const m = this.userModel(id);
    if (typeof m === "string") return m;
    const bad = checkSpecStep(this.models(), m, step, text, (x) => this.base(x));
    if (bad) return bad;
    const s = specStep(step)!;
    const parent = m.extends ?? SPEC_DEFAULT;
    const parentText = this.resolved(parent, s.prompt);
    const same = s.section ? sectionBody(parentText, s.section) === text : parentText === text;
    const steps = { ...m.steps };
    if (same) delete steps[step];
    else steps[step] = { text, at, by };
    const next: SpecModel = { ...m, steps };
    const trial = { ...this.spec, models: this.spec.models.map((x) => (x.id === id ? next : x)) };
    const book: PromptBook = { text: (x) => resolveSpec(modelChain(allModels(trial), id), x, this.base(x)) };
    const loginBad = check(book, s.prompt, book.text(s.prompt));
    if (loginBad) return loginBad;
    await this.save(this.cache, trial);
    return next;
  }

  /** 还原一步 = 删掉这步的 diff, 回到父模型; 本来就没改返回 false。 */
  async resetStep(id: string, step: string): Promise<SpecModel | string | false> {
    const m = this.userModel(id);
    if (typeof m === "string") return m;
    if (!m.steps[step]) return false;
    const { [step]: _drop, ...steps } = m.steps;
    const next: SpecModel = { ...m, steps };
    await this.save(this.cache, { ...this.spec, models: this.spec.models.map((x) => (x.id === id ? next : x)) });
    return next;
  }

  /** 删掉一个自己的模型; 继承它的改挂到它的父模型, 选中的是它就回到它的父模型。 */
  async removeModel(id: string): Promise<string | null> {
    const m = this.userModel(id);
    if (typeof m === "string") return m;
    const up = m.extends ?? SPEC_DEFAULT;
    const models = this.spec.models.filter((x) => x.id !== id).map((x) => (x.extends === id ? { ...x, extends: up } : x));
    const vendors = Object.fromEntries(Object.entries(this.spec.vendors ?? {}).filter(([, v]) => v !== id));
    await this.save(this.cache, { active: this.spec.active === id ? up : this.spec.active, models, vendors });
    return null;
  }

  // ---- 按厂商改 (#2049) ----

  /** 这个厂商自己的模型 (第一次按厂商改时建的, 只有它用); 还没有为 undefined。 */
  private vendorOwn(key: string): SpecModel | undefined {
    const id = this.spec.vendors?.[key];
    return this.spec.models.find((m) => m.id === id && m.vendor === key);
  }

  /** 只对这个厂商改一步: 第一次改时建一个继承它当前模型的自有模型并绑上, 之后只存 diff; 改不进去就把新建的撤掉。 */
  async putVendorStep(key: string, step: string, text: string, by: string, check: (book: PromptBook, prompt: PromptId, full: string) => string | null, at = Date.now()): Promise<SpecModel | string> {
    if (!parseVendor(key)) return `没有厂商 ${key}`;
    if (!vendorSteps(key).includes(step)) return `${vendorName(key)} 收不到这一步 ${step}`;
    const own = this.vendorOwn(key);
    if (own) return this.putStep(own.id, step, text, by, check, at);
    if (this.spec.models.length >= MAX_SPEC_MODELS) return `最多 ${MAX_SPEC_MODELS} 个自己的模型, 先删掉不用的`;
    const before = this.spec;
    let id = newId();
    while (this.model(id)) id = newId();
    const m: SpecModel = { id, name: `${vendorName(key)} · 我改的`, extends: vendorModel(before, key), builtin: false, note: `只给 ${vendorName(key)} 用 (提示词页按厂商改时建的)`, steps: {}, vendor: key };
    await this.save(this.cache, { ...before, models: [...before.models, m], vendors: { ...before.vendors, [key]: id } });
    const out = await this.putStep(id, step, text, by, check, at);
    if (typeof out === "string" || !Object.keys(out.steps).length) await this.save(this.cache, before);
    return out;
  }

  /** 这个厂商的一步回到它继承的正文; 没改过返回 false。 */
  async resetVendorStep(key: string, step: string): Promise<SpecModel | string | false> {
    const own = this.vendorOwn(key);
    return own ? this.resetStep(own.id, step) : false;
  }

  /** 预览: 这个模型下每种接法拼好的接入语, 加它链上改了的每一步。 */
  modelPreview(id: string, stepAsked?: string): SpecPreview | string {
    const m = this.model(id);
    if (!m) return `没有模型 ${id}`;
    const chain = modelChain(this.models(), id);
    const book: PromptBook = { text: (x) => this.textIn(id, x) };
    const routes = SPEC_PREVIEW_ROUTES.map((route) => {
      const prompt = specRoutePrompt(route);
      const def = promptDef(prompt)!;
      return { route, title: SPEC_ROUTE_TITLES[route], prompt, text: this.preview(def, book.text(prompt), book) };
    });
    const keys = [...new Set(chain.flatMap((c) => Object.keys(c.steps)))];
    const changed = keys.flatMap((key) => {
      const s = specStep(key);
      if (!s) return [];
      const from = chain.find((c) => c.steps[key])!;
      const full = book.text(s.prompt);
      return [{ step: key, title: s.title, from: from.name, text: s.section ? sectionBody(full, s.section) : full }];
    });
    const asked = stepAsked ? specStep(stepAsked) : undefined;
    const step = asked ? { key: asked.key, text: asked.section ? sectionBody(book.text(asked.prompt), asked.section) : book.text(asked.prompt) } : undefined;
    return { model: id, chain: chain.map((c) => c.id), routes, changed, ...(step ? { step } : {}) };
  }
}

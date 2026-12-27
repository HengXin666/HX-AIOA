import { API_V1 } from "./constants";
import { checkPrompt, promptDef, promptSections, PROMPT_DEFS, type PromptDef, type PromptId } from "./prompts";
import { CONNECT_SPECS, type ConnectRoute } from "./connect-prompt";
import { AGENT_FAMILY_LABEL, AGENT_KIND_CAPS, FEATURED_PRODUCTS, kindOfFamily, OTHER_PRODUCT, productName, type AgentFamily, type AgentKind, type AgentFeatured } from "./agent-kinds";
import { CTX_PRODUCT_PROMPT, type AgentProduct, type CtxProduct } from "./ctx";
import { agentAdapterOf } from "./agent-adapters";

// 提示词特化模型 (#1780, 设计 docs/design/spec-model.md): 模型 = 对一组具名步骤每步选一份实现; 步骤是一份提示词整份, 或分节提示词的一节 (如 connect-parts 的 bot 节)
// 默认模型全部 core; 内置预设 (只读) 与用户的 B 模型都 extends 一个父模型, 只存改了的步 (diff), 还原一步 = 删掉这步的 diff
// 生效正文 = 当前模型链上最近一份整份改写 > 旧的整份覆盖 (prompt_overrides) > 默认; 再叠上比整份改写更近的分节改写. 切点 prompt.model 的 core: 走这条链

export const PATH_PROMPT_MODELS = `${API_V1}/prompt-models`;
export const PATH_PROMPT_MODEL = `${API_V1}/prompt-models/{id}`;
export const PATH_PROMPT_MODEL_STEP = `${API_V1}/prompt-models/{id}/steps/{step}`;
export const PATH_PROMPT_MODEL_PREVIEW = `${API_V1}/prompt-models/{id}/preview`;
export const PATH_PROMPT_MODEL_ACTIVE = `${API_V1}/prompt-model-active`;
export const PATH_PROMPT_VENDOR_STEP = `${API_V1}/prompt-vendors/{vendor}/steps/{step}`;

export const SPEC_DEFAULT = "default";
export const SPEC_HARK = "hark";
export const SPEC_PUSH = "push-only";
export const SPEC_STEP_SEP = "#";
export const MAX_SPEC_MODELS = 20;
export const MAX_SPEC_NAME = 24;
const USER_ID = /^m_[a-z0-9]{4,16}$/;

/** 步骤键: 整份是提示词 id, 一节是 `id#节名`。 */
export type SpecStepKey = string;
/** 一步: 属于哪份提示词, 哪一节 (整份没有), 页面上的名字。 */
export type SpecStep = { key: SpecStepKey; prompt: PromptId; section?: string; title: string };
/** 一步的实现: 整段正文; 内置预设可以写 append (接在父模型这一步后面), 用户的 B 模型只存 text。 */
export type SpecImpl = { text?: string; append?: string; at: number; by: string };
// vendor: 按厂商改时自动建的模型记着它是哪个厂商的 (#2049), 只有这个厂商用它
export type SpecModel = { id: string; name: string; extends: string | null; builtin: boolean; note: string; steps: Record<SpecStepKey, SpecImpl>; vendor?: string };
/** 存储里的形状 (只有用户模型与当前选中, 内置预设随代码走). */
// vendors: 厂商 -> 模型 (#2049); 没绑的厂商走 DEFAULT_VENDORS, 再走 active (旧的全局选中)
export type SpecSaved = { active: string; models: SpecModel[]; vendors?: Record<string, string> };
/** 失效的一步: 提示词或节没了, 或与现在的写法对不上; 不生效, 列出来. */
export type SpecStale = { model: string; step: SpecStepKey; reason: string };
export type SpecModelsState = { active: string; presets: SpecModel[]; models: SpecModel[]; steps: SpecStep[]; stale: SpecStale[]; vendors: Record<string, string> };
/** 预览: 这个模型下每种接法拼好的接入语, 加它改了的每一步的生效正文. */
export type SpecPreview = { model: string; chain: string[]; routes: { route: ConnectRoute; title: string; prompt: PromptId; text: string }[]; changed: { step: SpecStepKey; title: string; from: string; text: string }[]; step?: { key: SpecStepKey; text: string } };
export type SpecModelsFrame = { t: "prompt-models"; state: SpecModelsState };
export type SpecCreate = { name: string; extends?: string };
export type SpecStepPut = { text: string };

export const SPEC_ROUTE_TITLES: Readonly<Record<ConnectRoute, string>> = { local: "本地 Agent", "cloud-user": "云 Agent 用户触发", "cloud-poll": "定时巡群", "cloud-push": "仅推送" };

const CORE = "core";
const at0 = { at: 0, by: CORE };
// 内置预设 (只读): 都实现, 用户在设置里下拉切换并按接法预览; 改的都是接入语片段的分节, 其余步继承默认
export const SPEC_PRESETS: readonly SpecModel[] = [
  { id: SPEC_DEFAULT, name: "默认模型", extends: null, builtin: true, note: "全部走内核默认正文 (core:), 旧的整份改写照旧生效", steps: {} },
  {
    id: SPEC_HARK,
    name: "Hark 特化",
    extends: SPEC_DEFAULT,
    builtin: true,
    note: "云 Agent 平台 Hark 一类: @ 由服务端经网关转进它的对话, 不跑 listen; 回复先给结论, 每轮回复由服务端归档到群",
    steps: {
      "connect-parts#bot": { append: "你接在云 Agent 平台上: 回复先给结论再给细节; 每轮回复由服务端归档到群, 不用自己再发一遍。", ...at0 },
      "connect-parts#listen": {
        text: "{{#if listen}}\n- 群里 @ 你的消息由服务端经网关转进你的对话, 不用后台跑 `hxaioa ctx listen`; 干活超过 2 分钟时用 `hxaioa ctx working --room <群>` 续上 \"处理中\"。\n{{/if}}\n{{#if send}}\n- 回复直接写在对话里, 服务端转进群; 要发图片或文件用 `hxaioa ctx send <群> <文字> --file <路径>`。\n{{/if}}\n{{#if read}}\n- 需要更多上下文时用 `hxaioa ctx read` / `thread` / `search`; 读到 `[图片 ... file:<id>]` 时用 `hxaioa ctx file <seq>` 取到本地再看。\n{{/if}}",
        ...at0,
      },
    },
  },
  {
    id: SPEC_PUSH,
    name: "仅推送",
    extends: SPEC_DEFAULT,
    builtin: true,
    note: "只往群里推结果, 不被 @ 干活: 接法段不跑 listen, 定时一轮只推送",
    steps: {
      "connect-parts#listen": { text: "{{#if listen}}\n- 只推送, 不接 @ 派活: 不用跑 `hxaioa ctx listen`。\n{{/if}}\n{{#if send}}\n- 有结果用 `hxaioa ctx send <群> <文字>` 发到群, 没有新东西就不出声。\n{{/if}}\n{{#if read}}\n- 需要上下文时用 `hxaioa ctx read`。\n{{/if}}", ...at0 },
      "connect-parts#schedule": { append: "这一轮只推送结果, 不回应群里的 @; 没有新东西就不出声。", ...at0 },
    },
  },
];

export const stepKey = (prompt: string, section?: string): SpecStepKey => (section ? `${prompt}${SPEC_STEP_SEP}${section}` : prompt);
export function parseStep(key: string): { prompt: string; section?: string } {
  const i = key.indexOf(SPEC_STEP_SEP);
  return i < 0 ? { prompt: key } : { prompt: key.slice(0, i), section: key.slice(i + 1) };
}

/** 全部步骤: 每份提示词整份一步, 分节的每节再各一步. */
export const SPEC_STEPS: readonly SpecStep[] = (PROMPT_DEFS as readonly PromptDef[]).flatMap((d) => [
  { key: d.id, prompt: d.id, title: d.title },
  ...(d.sections ?? []).map((s) => ({ key: stepKey(d.id, s.key), prompt: d.id, section: s.key, title: `${d.title} · ${s.title}` })),
]);
export const specStep = (key: string): SpecStep | undefined => SPEC_STEPS.find((s) => s.key === key);

export const isUserModelId = (id: string): boolean => USER_ID.test(id);

/** 模型表: 内置预设加用户模型 (内置的 id 不能被用户模型占). */
export function allModels(saved: SpecSaved): SpecModel[] {
  return [...SPEC_PRESETS, ...saved.models.filter((m) => !SPEC_PRESETS.some((p) => p.id === m.id))];
}

/** 链: 自己到根 (默认); 父模型没了或成环时停在默认. */
export function modelChain(models: readonly SpecModel[], id: string): SpecModel[] {
  const out: SpecModel[] = [];
  let cur = models.find((m) => m.id === id) ?? models.find((m) => m.id === SPEC_DEFAULT);
  while (cur && !out.includes(cur)) {
    out.push(cur);
    cur = cur.extends ? models.find((m) => m.id === cur!.extends) : undefined;
  }
  const root = models.find((m) => m.id === SPEC_DEFAULT);
  if (root && !out.includes(root)) out.push(root);
  return out;
}

/** 把分节文档里的一节换成 body; 节不在时原样返回. */
export function spliceSection(text: string, section: string, body: string): string {
  const parts = promptSections(text);
  if (typeof parts === "string" || !parts.some((p) => p.key === section)) return text;
  return parts.map((p) => `${p.head}\n${p.key === section ? body : p.body}`).join("\n\n");
}

export function sectionBody(text: string, section: string): string {
  const parts = promptSections(text);
  return typeof parts === "string" ? "" : (parts.find((p) => p.key === section)?.body ?? "");
}

const implText = (impl: SpecImpl, parent: string): string => impl.text ?? (impl.append ? `${parent.replace(/\n+$/, "")}\n${impl.append}` : parent);

/**
 * 一份提示词在模型链下的生效正文: 最近一份整份改写 > base (旧的整份覆盖或默认); 再从远到近叠上比整份改写更近的分节改写.
 * 每叠一步都按注册表校验, 对不上的那步跳过 (由 specStale 列出), 所以坏掉的 diff 不会弄坏整份.
 */
export function resolveSpec(chain: readonly SpecModel[], id: PromptId, base: string): string {
  const def = promptDef(id);
  if (!def) return base;
  const wholeAt = chain.findIndex((m) => m.steps[id]);
  let text = base;
  if (wholeAt >= 0) {
    const next = implText(chain[wholeAt]!.steps[id]!, base);
    if (!checkPrompt(next, def)) text = next;
  }
  const near = wholeAt < 0 ? chain.length : wholeAt;
  for (const s of def.sections ?? []) {
    const key = stepKey(id, s.key);
    for (let i = near - 1; i >= 0; i--) {
      const impl = chain[i]!.steps[key];
      if (!impl) continue;
      const next = spliceSection(text, s.key, implText(impl, sectionBody(text, s.key)));
      if (!checkPrompt(next, def)) text = next;
    }
  }
  return text;
}

/** 用户模型里失效的步: 提示词或节没了, 或代进去校验不过. */
export function specStale(saved: SpecSaved, base: (id: PromptId) => string): SpecStale[] {
  const models = allModels(saved);
  return saved.models.flatMap((m) =>
    Object.entries(m.steps).flatMap(([key, impl]) => {
      const step = specStep(key);
      if (!step) return [{ model: m.id, step: key, reason: "注册表里已经没有这一步 (提示词或节合并或改名了), 不再生效" }];
      const parent = resolveSpec(modelChain(models, m.extends ?? SPEC_DEFAULT), step.prompt, base(step.prompt));
      const next = step.section ? spliceSection(parent, step.section, implText(impl, sectionBody(parent, step.section))) : implText(impl, parent);
      const bad = checkPrompt(next, promptDef(step.prompt)!);
      return bad ? [{ model: m.id, step: key, reason: `与现在的写法对不上 (${bad}), 不生效, 用的是父模型的` }] : [];
    }),
  );
}

/** 校验一步的新正文: 代进父模型这一份再按注册表查; 通过返回 null. */
export function checkSpecStep(models: readonly SpecModel[], model: SpecModel, key: string, text: string, base: (id: PromptId) => string): string | null {
  const step = specStep(key);
  if (!step) return `没有这一步 ${key}`;
  if (!text.trim()) return "正文不能为空";
  const parent = resolveSpec(modelChain(models, model.extends ?? SPEC_DEFAULT), step.prompt, base(step.prompt));
  const next = step.section ? spliceSection(parent, step.section, text) : text;
  return checkPrompt(next, promptDef(step.prompt)!);
}

/** 新建 B 模型的形状校验 (名字, 父模型, 数量); 通过返回 null. */
export function checkSpecCreate(saved: SpecSaved, body: SpecCreate): string | null {
  const name = body.name?.trim() ?? "";
  if (!name) return "模型名不能为空";
  if (name.length > MAX_SPEC_NAME) return `模型名最多 ${MAX_SPEC_NAME} 字`;
  if (saved.models.length >= MAX_SPEC_MODELS) return `最多 ${MAX_SPEC_MODELS} 个自己的模型`;
  const parent = body.extends ?? saved.active;
  if (!allModels(saved).some((m) => m.id === parent)) return `没有父模型 ${parent}`;
  return null;
}

/** 这份提示词是哪种接法的骨架 (预览按接法拼): 新接入那份. */
export const SPEC_PREVIEW_ROUTES: readonly ConnectRoute[] = ["local", "cloud-user", "cloud-poll", "cloud-push"];
export const specRoutePrompt = (r: ConnectRoute): PromptId => CONNECT_SPECS[r].prompts.new;


// ---- 按厂商特化 (#2049, 设计 #2049 方案 C): 提示词页左边选厂商, 右边只列这个厂商会收到的提示词; 改了只对这个厂商生效 ----

/** 厂商键: `local:codex` / `cloud:hark`; 种类决定哪一边, 没写产品的归 other。 */
export type VendorKey = `${AgentFamily}:${string}`;
export const vendorKey = (family: AgentFamily, product: AgentProduct | undefined): VendorKey => `${family}:${product ?? OTHER_PRODUCT}`;
export const agentVendor = (g: { kind: AgentKind; product?: AgentProduct | undefined }): VendorKey => vendorKey(AGENT_KIND_CAPS[g.kind].family, g.product);
export function parseVendor(key: string): { family: AgentFamily; product: AgentProduct } | null {
  const [f, p] = key.split(":");
  return (f === "local" || f === "cloud") && p ? { family: f, product: p as AgentProduct } : null;
}
export const vendorName = (key: string): string => {
  const v = parseVendor(key);
  return v ? productName(kindOfFamily(v.family, "user"), v.product) || `其他${AGENT_FAMILY_LABEL[v.family]}` : key;
};
/** 页面左栏的厂商: 单独展示的产品, 加上已经绑了模型的。 */
export function vendorList(featured: AgentFeatured = FEATURED_PRODUCTS, bound: readonly string[] = []): { family: AgentFamily; keys: VendorKey[] }[] {
  return (["cloud", "local"] as const).map((family) => {
    const keys = featured[family].map((p) => vendorKey(family, p));
    for (const b of bound) if (b.startsWith(`${family}:`) && !keys.includes(b as VendorKey)) keys.push(b as VendorKey);
    return { family, keys };
  });
}

// 预设的绑定: Hark 特化只给 Hark (旧版是全局选中, 选了它所有厂商都吃; 现在只对 Hark)
export const DEFAULT_VENDORS: Readonly<Record<string, string>> = { [vendorKey("cloud", "hark")]: SPEC_HARK };

/** 这个厂商用哪个模型: 自己绑的 > 预设绑定 > 旧的全局选中; 模型没了回默认。 */
export function vendorModel(saved: SpecSaved, key: string): string {
  const id = saved.vendors?.[key] ?? DEFAULT_VENDORS[key] ?? saved.active;
  return allModels(saved).some((m) => m.id === id) ? id : SPEC_DEFAULT;
}

const PARTS = "connect-parts";
const BOT_PARTS = ["bot", "task", "setup", "listen", "keep"].map((s) => stepKey(PARTS, s));
// 云 Agent (用户触发) 收到的: 网页指引与它拼的片段, 代发的接入说明, 劝导, 交接包, 转来的 @ 与派活, 初始化与版本补发, 两份指南
const CLOUD_STEPS: readonly SpecStepKey[] = [CONNECT_SPECS["cloud-user"].prompts.new, ...BOT_PARTS, "agent-connect-deliver", "agent-connect-nudge", "agent-handoff", "agent-mention-forward", "agent-dispatch", "agent-init", "agent-init-delta", "agent-kb-guide", "agent-hark-guide"];
// 映射了工作区的 Agent 都收的一段 (接入说明, 网页指引, 初始化): 按厂商取, 也就列在厂商下
const WS_STEPS: readonly SpecStepKey[] = ["agent-workspaces", "agent-workspace-line"];
// 给不给「与 Hark 交流的指南」由适配器定 (Hark 类不给, #1167): 收不到的不列, 不按厂商名写分支
const getsGuide = (product: string): boolean => agentAdapterOf(product as AgentProduct).guide(() => "1") !== "";
/** 这个厂商会收到的步: 本地按产品的接入语 (通用骨架带片段, 专用写法只嵌任务段), 云按用户触发的一套; 只列注册表里还在的。 */
export function vendorSteps(key: string): SpecStepKey[] {
  const v = parseVendor(key);
  if (!v) return [];
  const own = CTX_PRODUCT_PROMPT[v.product as CtxProduct] ?? CTX_PRODUCT_PROMPT.other;
  const cloud = [...CLOUD_STEPS.filter((k) => k !== "agent-hark-guide" || getsGuide(v.product)), "agent-setup-hxoa"];
  const keys = v.family === "cloud" ? cloud : own === CONNECT_SPECS.local.prompts.new ? [own, ...BOT_PARTS, "agent-kb-guide"] : [own, stepKey(PARTS, "task"), "agent-kb-guide"];
  return [...keys, ...WS_STEPS].filter((k) => !!specStep(k));
}

/** 这个厂商的模型链上改过的步 (默认模型之外), 与它是哪个模型改的。 */
export function vendorChanged(saved: SpecSaved, key: string): { step: SpecStepKey; from: string }[] {
  const chain = modelChain(allModels(saved), vendorModel(saved, key)).filter((m) => m.id !== SPEC_DEFAULT);
  const seen = new Set<string>();
  return chain.flatMap((m) => Object.keys(m.steps).filter((s) => !seen.has(s) && seen.add(s)).map((step) => ({ step, from: m.id })));
}

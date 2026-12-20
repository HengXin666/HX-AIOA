import { checkPrompt, connectRouteOfPrompt, promptDef, promptPreview, PROMPT_DEFS, type PromptDef, type PromptId, type PromptItem, type PromptOverride, type PromptStale } from "@hx-aioa/protocol";
import type { PromptBook } from "./book";
import { sayConnect } from "./connect";
import { PROMPT_DEFAULTS } from "./defaults";

const KV_PROMPT_OVERRIDES = "prompt_overrides";
const GONE = "注册表里已经没有这条 (提示词合并或改名了), 正文不再生效";
type Overrides = Record<string, PromptOverride>;
type Kv = Pick<DurableObjectStorage, "get" | "put">;

// 覆盖不再生效的原因: 条目没了, 或与现在的变量与分节对不上; 生效的为 null
function staleReason(id: string, o: PromptOverride): string | null {
  const def = promptDef(id);
  if (!def) return GONE;
  const bad = checkPrompt(o.text, def);
  return bad ? `与现在的写法对不上 (${bad}), 正文不再生效, 用的是默认` : null;
}

// 主账号改过的提示词: 一个 KV 键, 整张表一起读写; Hub 启动时先 load, 之后同步读。失效的覆盖原样留着, 列表里标出来
export class PromptStore implements PromptBook {
  private cache: Overrides = {};
  private bad = new Map<string, string>();

  constructor(private readonly storage: Kv) {}

  async load(): Promise<void> {
    this.use((await this.storage.get<Overrides>(KV_PROMPT_OVERRIDES)) ?? {});
  }

  private use(next: Overrides): void {
    this.cache = next;
    this.bad = new Map(Object.entries(next).flatMap(([id, o]) => {
      const reason = staleReason(id, o);
      return reason ? [[id, reason] as const] : [];
    }));
  }

  private live(id: PromptId): PromptOverride | undefined {
    return this.bad.has(id) ? undefined : this.cache[id];
  }

  text(id: PromptId): string {
    return this.live(id)?.text ?? PROMPT_DEFAULTS[id];
  }

  item(def: PromptDef): PromptItem {
    const override = this.live(def.id);
    const effective = this.text(def.id);
    return { def, default: PROMPT_DEFAULTS[def.id], ...(override ? { override } : {}), effective, preview: this.preview(def, effective) };
  }

  // 骨架 (#693) 的预览按接法拼上片段, 示例值来自注册表
  private preview(def: PromptDef, effective: string): string {
    const route = connectRouteOfPrompt(def.id);
    if (!route) return promptPreview(effective, def);
    const book: PromptBook = { text: (id) => (id === def.id ? effective : this.text(id)) };
    return sayConnect(book, def.id, route, Object.fromEntries(def.vars.map((x) => [x.name, x.sample])), { feed: true });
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
    await this.save(next);
  }

  /** 删掉覆盖 (恢复默认, 或清掉已失效的); 本来就没有返回 false。 */
  async reset(id: string): Promise<boolean> {
    if (!this.cache[id]) return false;
    const next: Overrides = { ...this.cache };
    delete next[id];
    await this.save(next);
    return true;
  }

  private async save(next: Overrides): Promise<void> {
    this.use(next);
    await this.storage.put(KV_PROMPT_OVERRIDES, next);
  }
}

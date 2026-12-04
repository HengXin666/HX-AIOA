import { promptPreview, PROMPT_DEFS, type PromptDef, type PromptId, type PromptItem, type PromptOverride } from "@hx-aioa/protocol";
import type { PromptBook } from "./book";
import { PROMPT_DEFAULTS } from "./defaults";

const KV_PROMPT_OVERRIDES = "prompt_overrides";
type Overrides = Partial<Record<PromptId, PromptOverride>>;
type Kv = Pick<DurableObjectStorage, "get" | "put">;

// 主账号改过的提示词: 一个 KV 键, 整张表一起读写; Hub 启动时先 load, 之后同步读
export class PromptStore implements PromptBook {
  private cache: Overrides = {};

  constructor(private readonly storage: Kv) {}

  async load(): Promise<void> {
    this.cache = (await this.storage.get<Overrides>(KV_PROMPT_OVERRIDES)) ?? {};
  }

  text(id: PromptId): string {
    return this.cache[id]?.text ?? PROMPT_DEFAULTS[id];
  }

  item(def: PromptDef): PromptItem {
    const override = this.cache[def.id];
    const effective = this.text(def.id);
    return { def, default: PROMPT_DEFAULTS[def.id], ...(override ? { override } : {}), effective, preview: promptPreview(effective, def) };
  }

  items(): PromptItem[] {
    return (PROMPT_DEFS as readonly PromptDef[]).map((d) => this.item(d));
  }

  /** 保存覆盖; 与默认一字不差时等于恢复默认。 */
  async set(id: PromptId, text: string, by: string, at = Date.now()): Promise<void> {
    const next: Overrides = { ...this.cache };
    if (text === PROMPT_DEFAULTS[id]) delete next[id];
    else next[id] = { text, at, by };
    await this.save(next);
  }

  /** 恢复默认; 本来就没改过返回 false。 */
  async reset(id: PromptId): Promise<boolean> {
    if (!this.cache[id]) return false;
    const next: Overrides = { ...this.cache };
    delete next[id];
    await this.save(next);
    return true;
  }

  private async save(next: Overrides): Promise<void> {
    this.cache = next;
    await this.storage.put(KV_PROMPT_OVERRIDES, next);
  }
}

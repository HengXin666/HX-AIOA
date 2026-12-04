import { PATH_PROMPT, PATH_PROMPTS, type PromptItem, type PromptList, type PromptsFrame } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { api, fill } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";

// 提示词页 (#313) 的数据: 第一次用到时拉全表, 之后按 prompts 帧逐条换; 只有主账号能拉到
class Prompts {
  readonly changed = new Emitter<void>();
  items: PromptItem[] | null = null;
  private started = false;

  start(): void {
    if (this.started) return;
    this.started = true;
    link.frames.on((f) => {
      if (f.t === "prompts") this.put((f as unknown as PromptsFrame).item);
    });
    void this.pull();
  }

  async pull(): Promise<void> {
    this.items = (await api<PromptList>(PATH_PROMPTS)).prompts;
    this.changed.emit();
  }

  private put(item: PromptItem): void {
    if (!this.items) return;
    this.items = this.items.map((x) => (x.def.id === item.def.id ? item : x));
    this.changed.emit();
  }

  async save(id: string, text: string): Promise<void> {
    this.put((await api<{ item: PromptItem }>(fill(PATH_PROMPT, id), { method: "PUT", body: JSON.stringify({ text }) })).item);
  }

  async reset(id: string): Promise<void> {
    this.put((await api<{ item: PromptItem }>(fill(PATH_PROMPT, id), { method: "DELETE" })).item);
  }
}

export const prompts = new Prompts();

export function usePrompts(): PromptItem[] | null {
  prompts.start();
  return useSyncExternalStore(
    (fn) => prompts.changed.on(fn),
    () => prompts.items,
  );
}

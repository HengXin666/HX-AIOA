import { PATH_PROMPT, PATH_PROMPT_ASSEMBLED, PATH_PROMPTS, type AssembledPrompt, type PromptItem, type PromptList, type PromptStale, type PromptsFrame } from "@hx-aioa/protocol";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, fill } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";

// 提示词页 (#313) 的数据: 第一次用到时拉全表, 之后按 prompts 帧逐条换; 只有主账号能拉到
type State = { items: PromptItem[]; stale: PromptStale[] };

class Prompts {
  readonly changed = new Emitter<void>();
  state: State | null = null;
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
    const list = await api<PromptList>(PATH_PROMPTS);
    this.state = { items: list.prompts, stale: list.stale ?? [] };
    this.changed.emit();
  }

  private put(item: PromptItem): void {
    if (!this.state) return;
    this.state = { ...this.state, items: this.state.items.map((x) => (x.def.id === item.def.id ? item : x)) };
    this.changed.emit();
  }

  async save(id: string, text: string): Promise<void> {
    this.put((await api<{ item: PromptItem }>(fill(PATH_PROMPT, id), { method: "PUT", body: JSON.stringify({ text }) })).item);
  }

  async reset(id: string): Promise<void> {
    this.put((await api<{ item: PromptItem }>(fill(PATH_PROMPT, id), { method: "DELETE" })).item);
  }

  /** 清掉一条已失效的覆盖。 */
  async drop(id: string): Promise<void> {
    await api(fill(PATH_PROMPT, id), { method: "DELETE" });
    await this.pull();
  }
}

export const prompts = new Prompts();

export function usePrompts(): State | null {
  prompts.start();
  return useSyncExternalStore(
    (fn) => prompts.changed.on(fn),
    () => prompts.state,
  );
}

// 拼好的全文的取法, 与页面地址 #/me/prompts/_full/<...> 一一对应
export type AssembleSel = { channel: string; key: string } | { plugin: string } | null;

export function assembledQuery(sel: AssembleSel): string {
  if (!sel) return "";
  const q: Record<string, string> = "plugin" in sel ? { plugin: sel.plugin } : { channel: sel.channel, key: sel.key };
  return `?${new URLSearchParams(q).toString()}`;
}

/** 拼好的全文; 提示词改了 (表变了) 重新取。 */
export function useAssembled(sel: AssembleSel): { data: AssembledPrompt | null; error: string } {
  const state = usePrompts();
  const q = assembledQuery(sel);
  const [out, setOut] = useState<{ q: string; data: AssembledPrompt | null; error: string }>({ q: "", data: null, error: "" });
  useEffect(() => {
    let live = true;
    api<AssembledPrompt>(PATH_PROMPT_ASSEMBLED + q).then(
      (data) => live && setOut({ q, data, error: "" }),
      (e: Error) => live && setOut({ q, data: null, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [q, state]);
  return out.q === q ? out : { data: null, error: "" };
}

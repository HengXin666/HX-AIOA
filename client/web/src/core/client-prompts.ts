import { PATH_CLIENT_PROMPTS, type ClientPrompts, type PromptsFrame } from "@hx-aioa/protocol";
import { useEffect, useSyncExternalStore } from "react";
import { api } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";

// 客户端替主人发给 Agent 的文字 (#313 P2): 默认任务与 issue 会话模板由服务端下发, 第一次用到时拉, 主人在提示词页改了就重拉
const MINE = new Set(["task-templates", "issue-session"]);

class ClientPromptsStore {
  readonly changed = new Emitter<void>();
  state: ClientPrompts | null = null;
  error = "";
  private pending: Promise<ClientPrompts> | null = null;
  private started = false;

  /** 拉一次; 失败时下次再拉。 */
  load(): Promise<ClientPrompts> {
    if (this.state) return Promise.resolve(this.state);
    this.watch();
    this.pending ??= api<ClientPrompts>(PATH_CLIENT_PROMPTS)
      .then((s) => {
        this.state = s;
        this.error = "";
        this.changed.emit();
        return s;
      })
      .catch((e: unknown) => {
        this.error = e instanceof Error ? e.message : String(e);
        this.changed.emit();
        throw e;
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }

  private watch(): void {
    if (this.started) return;
    this.started = true;
    link.frames.on((f) => {
      if (f.t !== "prompts" || !MINE.has((f as unknown as PromptsFrame).item.def.id)) return;
      this.state = null;
      void this.load().catch(() => undefined);
    });
  }
}

export const clientPrompts = new ClientPromptsStore();

/** 生效的客户端文字; 没拉到时 state 为 null, error 写原因。 */
export function useClientPrompts(): { state: ClientPrompts | null; error: string } {
  useEffect(() => {
    void clientPrompts.load().catch(() => undefined);
  }, []);
  const state = useSyncExternalStore(
    (fn) => clientPrompts.changed.on(fn),
    () => clientPrompts.state,
  );
  const error = useSyncExternalStore(
    (fn) => clientPrompts.changed.on(fn),
    () => clientPrompts.error,
  );
  return { state, error };
}

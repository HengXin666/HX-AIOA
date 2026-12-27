import { PATH_PROMPT_MODEL, PATH_PROMPT_MODEL_ACTIVE, PATH_PROMPT_MODEL_PREVIEW, PATH_PROMPT_MODEL_STEP, PATH_PROMPT_MODELS, PATH_PROMPT_VENDOR_STEP, type SpecModel, type SpecModelsFrame, type SpecModelsState, type SpecPreview } from "@hx-aioa/protocol";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, fill } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";
import { prompts } from "./prompts";

// 提示词特化模型 (#1780) 的数据: 下拉里的预设与我的模型, 当前选中; 改动 (自己或别的端) 收 prompt-models 帧换整份, 并重拉提示词表 (选中的一换, 每份的生效正文都可能变)
class PromptModels {
  readonly changed = new Emitter<void>();
  state: SpecModelsState | null = null;
  rev = 0;
  private started = false;

  start(): void {
    if (this.started) return;
    this.started = true;
    link.frames.on((f) => {
      if (f.t === "prompt-models") this.put((f as unknown as SpecModelsFrame).state);
    });
    void this.pull();
  }

  async pull(): Promise<void> {
    this.put(await api<SpecModelsState>(PATH_PROMPT_MODELS), false);
  }

  private put(state: SpecModelsState, refetch = true): void {
    this.state = state;
    this.rev++;
    this.changed.emit();
    if (refetch && prompts.state) void prompts.pull();
  }

  private async send(path: string, init: RequestInit): Promise<{ state: SpecModelsState; model?: SpecModel }> {
    const out = await api<{ state: SpecModelsState; model?: SpecModel }>(path, init);
    this.put(out.state);
    return out;
  }

  activate(id: string) {
    return this.send(PATH_PROMPT_MODEL_ACTIVE, { method: "PUT", body: JSON.stringify({ id }) });
  }

  async create(name: string, parent: string): Promise<SpecModel | undefined> {
    return (await this.send(PATH_PROMPT_MODELS, { method: "POST", body: JSON.stringify({ name, extends: parent }) })).model;
  }

  putStep(model: string, step: string, text: string) {
    return this.send(fill(PATH_PROMPT_MODEL_STEP, model, step), { method: "PUT", body: JSON.stringify({ text }) });
  }

  resetStep(model: string, step: string) {
    return this.send(fill(PATH_PROMPT_MODEL_STEP, model, step), { method: "DELETE" });
  }

  /** 只对这个厂商改一步 (#2049): 第一次改时服务端建它自己的模型并绑上。 */
  putVendorStep(vendor: string, step: string, text: string) {
    return this.send(fill(PATH_PROMPT_VENDOR_STEP, vendor, step), { method: "PUT", body: JSON.stringify({ text }) });
  }

  resetVendorStep(vendor: string, step: string) {
    return this.send(fill(PATH_PROMPT_VENDOR_STEP, vendor, step), { method: "DELETE" });
  }

  remove(model: string) {
    return this.send(fill(PATH_PROMPT_MODEL, model), { method: "DELETE" });
  }
}

export const promptModels = new PromptModels();

export function usePromptModels(): SpecModelsState | null {
  promptModels.start();
  return useSyncExternalStore(
    (fn) => promptModels.changed.on(fn),
    () => promptModels.state,
  );
}

/** 一个模型的预览 (按接法拼好的接入语 + 改了的步); 模型表一变重新取。 */
export function useModelPreview(id: string, step = ""): { data: SpecPreview | null; error: string } {
  const state = usePromptModels();
  const [out, setOut] = useState<{ key: string; data: SpecPreview | null; error: string }>({ key: "", data: null, error: "" });
  const key = `${id}:${step}:${promptModels.rev}`;
  useEffect(() => {
    let live = true;
    api<SpecPreview>(fill(PATH_PROMPT_MODEL_PREVIEW, id) + (step ? `?step=${encodeURIComponent(step)}` : "")).then(
      (data) => live && setOut({ key, data, error: "" }),
      (e: Error) => live && setOut({ key, data: null, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [key, id, step, state]);
  return out.key === key ? out : { data: out.data, error: "" };
}

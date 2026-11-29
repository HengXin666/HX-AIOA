import { EFFORT_ORDER, type AgentClientOption, type AgentModelOption, type AgentModelSelection, type ReasoningEffort } from "@hx/ui/agent";
import { useMemo } from "react";
import { toast } from "sonner";
import { useConn } from "../../../agentgui/hooks";
import { cachedOpts, optsState, prefetchOpts, reloadOpts, useOptsVersion } from "../../../agentgui/opts";
import { modelPicker, nameOf, pick, thoughtPicker, type Picker } from "../../../agentgui/options";
import { EMPTY_VIEW, type View } from "../../../agentgui/reduce";
import type { Instance, SessionInfo } from "../../../agentgui/types";
import { ClientIcon } from "./ClientIcon";
import { useGui } from "./ctx";
import { ModelPicker } from "./ModelPicker";
import { guiLink } from "./parts";

export const STORAGE_NEW_INSTANCE = "aioa.ag.newInstance";
// 会话里选了别的 Agent 的模型: 带着这个选择去新会话页, 不让它回到那个 Agent 的默认模型
export const STORAGE_NEW_PICK = "aioa.ag.newPick";
export const DEFAULT_MODEL = "default";
const DEFAULT_NAME = "默认模型";
const KNOWN = new Set<string>(EFFORT_ORDER);
export const isEffort = (v: string | undefined): v is ReasoningEffort => v !== undefined && KNOWN.has(v);

export type ModelOpts = { model: Picker | null; thought: Picker | null; models: AgentModelOption[] };

// Agent 公布的模型与推理强度 (ACP 配置选项, 没有再退到 models); 没公布时只有一项 "默认模型"
export function modelOpts(view: View, info?: SessionInfo): ModelOpts {
  const model = modelPicker(view, info);
  const thought = thoughtPicker(view, info);
  const efforts = thought?.choices.map((c) => c.value).filter(isEffort) ?? [];
  const models = model?.choices.length ? model.choices.map((c) => ({ id: c.value, name: c.name, description: c.description, efforts })) : [{ id: DEFAULT_MODEL, name: nameOf(model) || DEFAULT_NAME, efforts }];
  return { model, thought, models };
}

// 客户端 = Agent 实例: 有 own (会话里 Agent 刚公布的) 用 own, 否则用探针缓存过的选项;
// 还在读就显示 "正在读取", 读不到就把原因挂在这个 Agent 上 (不再假装只有一个 "默认模型")
const TXT_LOADING_MODELS = "正在读取模型…";
export function clientsOf(host: string, instances: Instance[], cur: string, own: AgentModelOption[] | null, note: (i: Instance) => string): AgentClientOption[] {
  return instances.map((i) => {
    const base = { id: i.id, name: i.name, icon: <ClientIcon of={i} />, description: note(i) };
    if (i.id === cur && own) return { ...base, models: own };
    const o = cachedOpts(host, i.id);
    if (o) return { ...base, models: modelOpts(EMPTY_VIEW, o).models };
    const st = optsState(host, i.id);
    if (st.err) return { ...base, unavailable: `读不到模型: ${st.err}`, models: [] };
    return { ...base, models: [{ id: i.model || DEFAULT_MODEL, name: st.loading ? TXT_LOADING_MODELS : i.model || DEFAULT_NAME }] };
  });
}

// 会话里的模型 · 推理强度: ModelPicker (t3code 式, 左 Agent 右模型, 跨 Agent 搜索). 换实例 = 开新会话
// open 受控: mod+shift+m 直接改状态打开 (Radix 不认 element.click())
export function ModelMenu({ view, info, sheet, open, onOpenChange }: { view: View; info?: SessionInfo; sheet?: boolean; open?: boolean; onOpenChange?: (v: boolean) => void }) {
  const { conn, sid, host } = useGui();
  const { instances } = useConn(host);
  const { model, thought, models } = useMemo(() => modelOpts(view, info), [view, info]);
  const cur = info?.instance || instances[0]?.id || info?.agent || "agent";
  const ver = useOptsVersion();

  const clients = useMemo<AgentClientOption[]>(() => {
    const list = clientsOf(host, instances, cur, models, (i) => (i.id === cur ? i.cmd : `${i.cmd} · 选它会开新会话`));
    if (!list.some((c) => c.id === cur)) list.unshift({ id: cur, name: info?.agent || "Agent", icon: <ClientIcon of={info?.agent} />, models });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host, instances, models, cur, info?.agent, ver]);

  const te = thought?.current;
  const value: AgentModelSelection = { client: cur, model: model?.choices.length ? model.current : DEFAULT_MODEL, effort: isEffort(te) ? te : undefined };
  const fail = (e: Error) => toast.error(e.message);
  const change = (v: AgentModelSelection) => {
    if (v.client !== value.client) {
      localStorage.setItem(STORAGE_NEW_INSTANCE, v.client);
      localStorage.setItem(STORAGE_NEW_PICK, JSON.stringify(v));
      location.hash = guiLink();
      return;
    }
    if (model && v.model !== value.model) void pick(conn, sid, model, v.model, info?.state).catch(fail);
    if (thought && v.effort && v.effort !== value.effort) void pick(conn, sid, thought, v.effort, info?.state).catch(fail);
  };
  return <ModelPicker host={host} clients={clients} value={value} onValueChange={change} sheet={sheet} docked open={open} onOpenChange={onOpenChange} onOpen={() => prefetchOpts(conn, host, instances.map((i) => i.id))} onRetry={(i) => void reloadOpts(conn, host, i)} />;
}

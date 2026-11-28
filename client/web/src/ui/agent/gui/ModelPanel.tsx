import { ComposerModelMenu, EFFORT_ORDER, type AgentClientOption, type AgentModelOption, type AgentModelSelection, type ReasoningEffort } from "@hx/ui/agent";
import { Bot } from "lucide-react";
import { useMemo } from "react";
import { toast } from "sonner";
import { useConn } from "../../../agentgui/hooks";
import { modelPicker, nameOf, pick, thoughtPicker } from "../../../agentgui/options";
import type { View } from "../../../agentgui/reduce";
import type { SessionInfo } from "../../../agentgui/types";
import { useGui } from "./ctx";
import { guiLink } from "./parts";

export const STORAGE_NEW_INSTANCE = "aioa.ag.newInstance";
const DEFAULT_MODEL = "default";
const DEFAULT_NAME = "默认模型";
const KNOWN = new Set<string>(EFFORT_ORDER);
const isEffort = (v: string | undefined): v is ReasoningEffort => v !== undefined && KNOWN.has(v);

// 模型 · 推理强度: HX-UI 的 ComposerModelMenu (Codex 式). 客户端 = Agent 实例 (换实例 = 开新会话), 模型与强度都来自 Agent 公布的配置
export function ModelMenu({ view, info, sheet }: { view: View; info?: SessionInfo; sheet?: boolean }) {
  const { conn, sid, host } = useGui();
  const { instances } = useConn(host);
  const model = modelPicker(view, info);
  const thought = thoughtPicker(view, info);
  const efforts = useMemo(() => thought?.choices.map((c) => c.value).filter(isEffort) ?? [], [thought]);
  const cur = info?.instance || instances[0]?.id || info?.agent || "agent";

  const clients = useMemo<AgentClientOption[]>(() => {
    const own: AgentModelOption[] = model?.choices.length
      ? model.choices.map((c) => ({ id: c.value, name: c.name, description: c.description, efforts }))
      : [{ id: DEFAULT_MODEL, name: nameOf(model) || DEFAULT_NAME, efforts }];
    const list: AgentClientOption[] = instances.map((i) => ({
      id: i.id,
      name: i.name,
      icon: <Bot />,
      description: i.id === cur ? i.cmd : `${i.cmd} · 选它会开新会话`,
      models: i.id === cur ? own : [{ id: i.model || DEFAULT_MODEL, name: i.model || DEFAULT_NAME }],
    }));
    if (!list.some((c) => c.id === cur)) list.unshift({ id: cur, name: info?.agent || "Agent", icon: <Bot />, models: own });
    return list;
  }, [instances, model, efforts, cur, info?.agent]);

  const te = thought?.current;
  const value: AgentModelSelection = { client: cur, model: model?.choices.length ? model.current : DEFAULT_MODEL, effort: isEffort(te) ? te : undefined };
  const fail = (e: Error) => toast.error(e.message);
  const change = (v: AgentModelSelection) => {
    if (v.client !== value.client) {
      localStorage.setItem(STORAGE_NEW_INSTANCE, v.client);
      location.hash = guiLink();
      return;
    }
    if (model && v.model !== value.model) void pick(conn, sid, model, v.model).catch(fail);
    if (thought && v.effort && v.effort !== value.effort) void pick(conn, sid, thought, v.effort).catch(fail);
  };
  return <ComposerModelMenu clients={clients} value={value} onValueChange={change} sheet={sheet} />;
}

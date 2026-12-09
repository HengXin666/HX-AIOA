import { Badge } from "@hx/ui/ui/badge";
import { EFFORT_ORDER, type AgentClientOption, type AgentModelOption, type AgentModelSelection, type ReasoningEffort } from "@hx/ui/agent";
import { Loader2 } from "lucide-react";
import { useMemo } from "react";
import { kitToast } from "../../kit/feedback";
import { CREATE_TIMEOUT_MS, modeZh } from "../../../agentgui/constants";
import type { HostConn } from "../../../agentgui/conn";
import { useConn } from "../../../agentgui/hooks";
import { cachedOpts, ensureOpts, optsState, prefetchOpts, reloadOpts, useOptsVersion } from "../../../agentgui/opts";
import { modelPicker, modePicker, nameOf, pick, thoughtPicker, type Picker } from "../../../agentgui/options";
import { EMPTY_VIEW, type View } from "../../../agentgui/reduce";
import { effortLevel, effortValue, safeMode } from "../../../agentgui/switch-mode";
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
const TXT_READING_MODELS = "正在读取模型…";
export function clientsOf(host: string, instances: Instance[], cur: string, own: AgentModelOption[] | null, note: (i: Instance) => string): AgentClientOption[] {
  return instances.map((i) => {
    const base = { id: i.id, name: i.name, icon: <ClientIcon of={i} />, description: note(i) };
    if (i.id === cur && own) return { ...base, models: own };
    const o = cachedOpts(host, i.id);
    if (o) return { ...base, models: modelOpts(EMPTY_VIEW, o).models };
    const st = optsState(host, i.id);
    if (st.err) return { ...base, unavailable: `读不到模型: ${st.err}`, models: [] };
    return { ...base, models: [{ id: i.model || DEFAULT_MODEL, name: st.loading ? TXT_READING_MODELS : i.model || DEFAULT_NAME }] };
  });
}

const OLD_PROBE_RE = /未知方法/;
const TXT_SWITCHING = (to: string) => `正在换到 ${to}, 换完再改; 现在发的消息会排到换完之后`;
const BUSY_STATES = new Set(["running", "waiting"]);
// 会话中途换 Agent (t3code 的 provider 交接): 探针在同一会话里起新 Agent, 下一条消息带上前面的对话
// 权限模式带过去: 同 id 或同一个中文名的模式; 都没有时取不放宽的一档 (见 switch-mode), 绝不落到新 Agent 的宽松默认
type ModeRef = { value: string; name?: string };
function carryMode(cur: ModeRef | null, o: SessionInfo | undefined): { id: string; config?: string; name: string; same: boolean } | null {
  const mp = o ? modePicker(EMPTY_VIEW, o) : null;
  if (!mp?.choices.length) return null;
  const zh = cur ? modeZh(cur.value, cur.name)?.name : undefined;
  const same = cur ? (mp.choices.find((c) => c.value === cur.value) ?? (zh ? mp.choices.find((c) => modeZh(c.value, c.name)?.name === zh) : undefined)) : undefined;
  const hit = same ?? safeMode(cur, mp.choices);
  if (!hit) return null;
  const name = modeZh(hit.value, hit.name)?.name ?? hit.name;
  return { id: hit.value, config: mp.source === "config" ? mp.id : undefined, name, same: Boolean(same) };
}

/** 换过去后的权限模式 (中文名) 与是否照搬; null = 新 Agent 没有权限模式 */
// 先拿到目标 Agent 的选项 (没缓存就等它读完): 读不到就不换, 免得不带模式落到它的宽松默认
async function switchAgent(conn: HostConn, host: string, sid: string, v: AgentModelSelection, curMode: ModeRef | null, curEffort: ReasoningEffort | undefined): Promise<{ name: string; same: boolean } | null> {
  const o = await ensureOpts(conn, host, v.client).catch((e: Error) => {
    throw new Error(`读不到目标 Agent 的权限模式, 没有换: ${e.message}`);
  });
  const thought = o ? modelOpts(EMPTY_VIEW, o).thought : null;
  const p: Record<string, unknown> = { sid, instance: v.client };
  const config: Record<string, string> = {};
  if (v.model && v.model !== DEFAULT_MODEL) p.model = v.model;
  // 强度按档位名带过去 (low / high ...), 目标没有同档时取不超过它的最近一档
  const effort = effortValue(thought, v.effort ?? curEffort);
  if (effort && thought) config[thought.id] = effort;
  const mode = carryMode(curMode, o);
  if (mode?.config) config[mode.config] = mode.id;
  else if (mode) p.mode = mode.id;
  if (Object.keys(config).length) p.config = config;
  // 换的过程里模式标签立刻显示目标模式 (探针放进 info.switching 广播给所有设备)
  if (mode) p.modeShow = { id: mode.id, name: mode.name };
  await conn.hx("session/switch", p, CREATE_TIMEOUT_MS);
  return mode && { name: mode.name, same: mode.same };
}

// 会话里的模型 · 推理强度: ModelPicker (t3code 式, 左 Agent 右模型, 跨 Agent 搜索). 换 Agent 留在这个会话里, 带上前面的对话
// open 受控: mod+shift+m 直接改状态打开 (Radix 不认 element.click())
export function ModelMenu({ view, info, sheet, open, onOpenChange }: { view: View; info?: SessionInfo; sheet?: boolean; open?: boolean; onOpenChange?: (v: boolean) => void }) {
  const { conn, sid, host } = useGui();
  const { instances } = useConn(host);
  const { model, thought, models } = useMemo(() => modelOpts(view, info), [view, info]);
  const cur = info?.instance || instances[0]?.id || info?.agent || "agent";
  const ver = useOptsVersion();

  const clients = useMemo<AgentClientOption[]>(() => {
    const list = clientsOf(host, instances, cur, models, (i) => (i.id === cur ? i.cmd : `${i.cmd} · 换过去会带上前面的对话`));
    if (!list.some((c) => c.id === cur)) list.unshift({ id: cur, name: info?.agent || "Agent", icon: <ClientIcon of={info?.agent} />, models });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host, instances, models, cur, info?.agent, ver]);

  const te = thought?.choices.find((c) => c.value === thought?.current);
  const level = te ? effortLevel(te) : undefined;
  const value: AgentModelSelection = { client: cur, model: model?.choices.length ? model.current : DEFAULT_MODEL, effort: level };
  const fail = (e: Error) => kitToast.error(e.message);
  const switching = info?.switching;
  const change = (v: AgentModelSelection) => {
    if (switching) return void kitToast.info(TXT_SWITCHING(switching.to));
    if (v.client !== value.client) {
      if (info && BUSY_STATES.has(info.state)) return void kitToast.error("这一轮还在进行, 等它结束或先打断再换 Agent");
      const name = instances.find((i) => i.id === v.client)?.name ?? v.client;
      const id = kitToast.loading(`正在换到 ${name}…`);
      const mp = modePicker(view, info);
      const curMode = mp?.current ? { value: mp.current, name: mp.choices.find((c) => c.value === mp.current)?.name } : null;
      void switchAgent(conn, host, sid, v, curMode, value.effort).then(
        (m) => kitToast.success(`已换到 ${name}, 下一条消息会带上前面的对话。${m ? `权限模式: ${m.name}${m.same ? "" : " (没有同样的模式, 取了不放宽的一档)"}` : ""}`, { id }),
        (e: Error) => {
          if (!OLD_PROBE_RE.test(e.message)) return void kitToast.error(e.message, { id });
          // 旧探针没有 session/switch: 退回开新会话
          kitToast.info("探针版本旧, 不能在会话里换 Agent, 改为开新会话", { id });
          localStorage.setItem(STORAGE_NEW_INSTANCE, v.client);
          localStorage.setItem(STORAGE_NEW_PICK, JSON.stringify(v));
          location.hash = guiLink();
        },
      );
      return;
    }
    if (model && v.model !== value.model) void pick(conn, sid, model, v.model, info?.state).catch(fail);
    if (thought && v.effort && v.effort !== value.effort) {
      const ev = effortValue(thought, v.effort);
      if (ev && ev !== thought.current) void pick(conn, sid, thought, ev, info?.state).catch(fail);
    }
  };
  // 换 Agent 要十几到几十秒: 这期间显示 "正在换 Agent" (消息照常发, 探针排到换完之后)
  if (switching)
    return (
      <Badge variant="outline" data-agent-switching="" title={TXT_SWITCHING(switching.to)}>
        <Loader2 className="animate-spin" />
        正在换 Agent
      </Badge>
    );
  return <ModelPicker host={host} clients={clients} value={value} onValueChange={change} sheet={sheet} docked open={open} onOpenChange={onOpenChange} onOpen={() => prefetchOpts(conn, host, instances.map((i) => i.id))} onRetry={(i) => void reloadOpts(conn, host, i)} />;
}

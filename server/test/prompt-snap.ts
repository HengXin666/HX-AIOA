// 提示词默认正文的快照用例: 迁到注册表前后用同一组入参渲染, 结果必须一致
import { writeFileSync } from "node:fs";
import type { ChatAgent, FeedTag } from "@hx-aioa/protocol";
import { agentGuide, agentTrigger } from "../src/agent-prompt";
import { pushTrigger, setupFor } from "../src/agent-push-prompt";
import { warnText } from "../src/agent-want";
import { promptOf } from "../src/ctx/grants-api";
import { renderTask } from "../src/plugins/store";

const BASE = "https://aioa.example.com";
const AGENT: ChatAgent = { keyId: "k", sourceId: "s", name: "羊毛助手", reads: ["c1"], created: 1 };
const TAGS: FeedTag[] = [
  { id: "deal", label: "福利", desc: "限时优惠与羊毛" },
  { id: "oss", label: "开源", desc: "开源项目与工具" },
];
const PLUGIN_PROMPT = "处理群 {{title}} ({{channel}}) 的待办, 服务在 {{base}}。";
const PLUGIN = { name: "点子待办", task: "把新想法整理成待办。" };
const SETUPS = {
  new: { title: "福利羊毛", channel: "c_demo", setup: 1, key: "k_1" },
  newTask: { title: "福利羊毛", channel: "福利羊毛", setup: 1, key: "k_1", task: "整理最新帖子", auto: true },
  again: { title: "福利羊毛", channel: "c_demo", setup: 2 },
  againTask: { title: "福利羊毛", channel: "福利羊毛", setup: 2, task: "看帖" },
  pluginNew: { title: "点子待办", channel: "点子待办", setup: 1, key: "k_1", plugin: PLUGIN },
  pluginBare: { title: "点子待办", channel: "点子待办", setup: 1, key: "k_1", plugin: { name: "点子待办" } },
  pluginAgain: { title: "点子待办", channel: "点子待办", setup: 3, plugin: PLUGIN, auto: true },
  pushNew: { title: "福利羊毛", channel: "福利羊毛", setup: 1, key: "k_1", mode: "push" as const },
  pushFeed: { title: "福利羊毛", channel: "福利羊毛", setup: 1, key: "k_1", mode: "push" as const, view: "feed" as const, task: "推送" },
  pushAgain: { title: "福利羊毛", channel: "福利羊毛", setup: 2, mode: "push" as const, view: "feed" as const },
};
const MISSING = { key: "hx-aioa@9", version: "9.0", changes: "改了什么", missing: "少了什么", until: "2026-12-31" };

export function snapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  out["guide:plain"] = agentGuide(BASE, "c1", "福利羊毛", AGENT).text;
  out["guide:reads"] = agentGuide(BASE, "c1", "福利羊毛", { ...AGENT, reads: ["c1", "c2", "c3"] }).text;
  out["guide:feed"] = agentGuide(BASE, "c1", "福利羊毛", AGENT, undefined, "feed", TAGS).text;
  out["guide:plugin"] = agentGuide(BASE, "c1", "福利羊毛", AGENT, renderTask("点子待办", PLUGIN_PROMPT, BASE, "c1", "福利羊毛")).text;
  out["guide:all"] = agentGuide(BASE, "c1", "福利羊毛", { ...AGENT, reads: ["c2"] }, "插件段", "feed", TAGS).text;
  for (const [k, o] of Object.entries(SETUPS)) out[`setup:${k}`] = setupFor(BASE, o);
  out["trigger:same"] = agentTrigger("福利羊毛", "福利羊毛");
  out["trigger:task"] = agentTrigger("群", "c1", "看帖");
  out["push-trigger:bare"] = pushTrigger("福利羊毛");
  out["push-trigger:task"] = pushTrigger("福利羊毛", "推送");
  out["task:plain"] = renderTask("点子待办", PLUGIN_PROMPT, BASE, "c1", "福利羊毛");
  out["task:gh"] = renderTask("点子待办", PLUGIN_PROMPT, BASE, "c1", "福利羊毛", true);
  out["ctx:grant"] = promptOf(BASE, "小助手", "hxc_tok");
  out["warn:new"] = warnText("羊毛助手", MISSING, false);
  out["warn:source"] = warnText("羊毛助手", { ...MISSING, source: "a/b (分支 main)" }, true);
  out["warn:remind"] = warnText("羊毛助手", MISSING, false, 3);
  return out;
}

// node --import tsx test/prompt-snap.ts 写出快照
if (process.argv[1]?.endsWith("prompt-snap.ts")) writeFileSync(new URL("./prompt-defaults.json", import.meta.url), `${JSON.stringify(snapshot(), null, 2)}\n`);

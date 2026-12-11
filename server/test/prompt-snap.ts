// 提示词默认正文的快照用例: 迁到注册表前后用同一组入参渲染, 结果必须一致; 定时内容只在接入语里, 由 setup:* 覆盖
import { writeFileSync } from "node:fs";
import { CLI_VERSION, type ChatAgent, type FeedTag } from "@hx-aioa/protocol";
import { agentGuide, setupFor } from "../src/agent-prompt";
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

// 快照不带版本号: 命令行版本换成 <cli-version>, 专属指令的内容版本号 (随安装命令变) 换成 <guide-version>, 升版本不用重生成
const guide = (...a: Parameters<typeof agentGuide>) => {
  const g = agentGuide(...a);
  return g.text.replaceAll(g.version, "<guide-version>");
};

export function snapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  out["guide:plain"] = guide(BASE, "c1", "福利羊毛", AGENT);
  out["guide:reads"] = guide(BASE, "c1", "福利羊毛", { ...AGENT, reads: ["c1", "c2", "c3"] });
  out["guide:feed"] = guide(BASE, "c1", "福利羊毛", AGENT, undefined, "feed", TAGS);
  out["guide:plugin"] = guide(BASE, "c1", "福利羊毛", AGENT, renderTask("点子待办", PLUGIN_PROMPT, BASE, "c1", "福利羊毛"));
  out["guide:all"] = guide(BASE, "c1", "福利羊毛", { ...AGENT, reads: ["c2"] }, "插件段", "feed", TAGS);
  for (const [k, o] of Object.entries(SETUPS)) out[`setup:${k}`] = setupFor(BASE, o);
  out["task:plain"] = renderTask("点子待办", PLUGIN_PROMPT, BASE, "c1", "福利羊毛");
  out["task:gh"] = renderTask("点子待办", PLUGIN_PROMPT, BASE, "c1", "福利羊毛", true);
  out["ctx:grant"] = promptOf({ base: BASE, name: "小助手", token: "hxc_tok", perms: ["read", "listen", "send"], scope: "项目 \"产品组\"", kind: "local" });
  out["warn:new"] = warnText("羊毛助手", MISSING, false);
  out["warn:source"] = warnText("羊毛助手", { ...MISSING, source: "a/b (分支 main)" }, true);
  out["warn:remind"] = warnText("羊毛助手", MISSING, false, 3);
  for (const k of Object.keys(out)) out[k] = out[k].replaceAll(CLI_VERSION, "<cli-version>");
  return out;
}

// node --import tsx test/prompt-snap.ts 写出快照
if (process.argv[1]?.endsWith("prompt-snap.ts")) writeFileSync(new URL("./prompt-defaults.json", import.meta.url), `${JSON.stringify(snapshot(), null, 2)}\n`);

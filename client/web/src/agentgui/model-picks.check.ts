// 模型选择器数据层与几处修复的自测: node --import tsx client/web/src/agentgui/model-picks.check.ts (不进应用包)
import type { AgentClientOption } from "@hx/ui/agent";
import { matchCommand } from "./keybindings";
import { FAV_TAB, matchScore, parsePickKey, pickerSections, pickerTabs, pickKey, pushRecent, RECENT_MAX, stepTab, toggleFav } from "./model-picks";
import { slashItems } from "./options";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

// 一个 Agent 下几十个模型 (用户的真实情况)
const many = Array.from({ length: 40 }, (_, i) => ({ id: `woa/model-${i}`, name: i === 7 ? "deepseek-v4.1-flash-extremely-long-model-name-for-truncation" : `模型 ${i}` }));
const clients: AgentClientOption[] = [
  { id: "claude", name: "Claude Code", models: [{ id: "opus", name: "Opus 4.5", efforts: ["low", "high"] }, { id: "sonnet", name: "Sonnet 4.5" }] },
  { id: "codex", name: "Codex", models: many },
  { id: "dsh", name: "DSH", models: [{ id: "deepseek-chat", name: "DeepSeek Chat" }] },
];

// 1. 键
const k = pickKey("codex", "woa/model-3");
ok(parsePickKey(k)?.client === "codex" && parsePickKey(k)?.model === "woa/model-3", "键能拆回 Agent 与模型 (模型 id 带 /)");
ok(parsePickKey("坏") === null, "坏键返回 null");

// 2. 搜索跨全部 Agent, 名字开头的排前面, 多词都要命中
const q = pickerSections(clients, { tab: "claude", query: "deepseek", favs: [], recents: [] });
ok(q.map((s) => s.client?.id).join() === "codex,dsh", `搜 deepseek 跨 Agent: ${q.map((s) => s.client?.id)}`);
ok(q[0]?.rows[0]?.model.id === "woa/model-7", "长名模型被搜到");
ok(pickerSections(clients, { tab: FAV_TAB, query: "模型 3", favs: [], recents: [] })[0]?.rows.every((r) => matchScore(r.client, r.model, "模型 3") > 0), "多词搜索每个词都命中");
ok(pickerSections(clients, { tab: "claude", query: "codex 模型 39", favs: [], recents: [] })[0]?.rows.some((r) => r.model.id === "woa/model-39"), "Agent 名也能参与搜索");
ok(pickerSections(clients, { tab: "claude", query: "不存在的", favs: [], recents: [] }).length === 0, "搜不到返回空");
ok(matchScore(clients[0]!, clients[0]!.models[0]!, "op") > matchScore(clients[0]!, clients[0]!.models[0]!, "4.5"), "名字开头打分高于包含");

// 3. 收藏与最近
const favs = [pickKey("codex", "woa/model-9"), pickKey("gone", "x")];
const recents = [pickKey("claude", "opus"), pickKey("codex", "woa/model-9")];
const f = pickerSections(clients, { tab: FAV_TAB, query: "", favs, recents });
ok(f.map((s) => s.id).join() === "fav,recent", "收藏与最近分两组");
ok(f[0]?.rows.length === 1 && f[0].rows[0]?.fav, "已删除的实例的收藏不显示");
ok(f[1]?.rows.map((r) => r.model.id).join() === "opus", "最近使用里去掉已收藏的");

// 4. 某个 Agent: 它的收藏 / 最近置顶, 再全部
const c = pickerSections(clients, { tab: "codex", query: "", favs, recents });
ok(c.length === 2 && c[0]?.id === "pin:codex" && c[0].rows[0]?.model.id === "woa/model-9", "Agent 页的收藏置顶");
ok(c[1]?.rows.length === 40 && c[1].title.includes("40"), "全部模型一组 (40 个)");
ok(pickerSections(clients, { tab: "nope", query: "", favs: [], recents: [] })[0]?.client?.id === "claude", "未知标签落到第一个 Agent");

// 5. 左栏与 ← → 轮换
const tabs = pickerTabs(clients, true);
ok(tabs.join() === `${FAV_TAB},claude,codex,dsh`, "有收藏时左栏第一项是收藏与最近");
ok(pickerTabs(clients, false)[0] === "claude", "没有收藏时不出现收藏页");
ok(stepTab(tabs, "dsh", 1) === FAV_TAB && stepTab(tabs, FAV_TAB, -1) === "dsh", "轮换首尾相接");

// 6. 最近使用 MRU 与收藏切换
let r: string[] = [];
for (let i = 0; i < RECENT_MAX + 3; i++) r = pushRecent(r, `a${i}`);
r = pushRecent(r, "a5");
ok(r.length === RECENT_MAX && r[0] === "a5" && new Set(r).size === r.length, "最近使用挪到最前, 不重复, 有上限");
ok(toggleFav(toggleFav([], "x"), "x").length === 0, "收藏再点一次取消");

// 7. "/" 命令只插入一个 /
const items = slashItems([{ name: "design", description: "d" }, { name: "/compact" }]);
const insert = (v: string) => `/${v} `; // HX-UI PromptInput 的插入方式
ok(items.map((i) => insert(i.value)).join("|") === "/design |/compact ", `命令插入只有一个 /: ${items.map((i) => insert(i.value))}`);
ok(items[0]?.label === "/design", "标签带 /");

// 8. 焦点在终端里: mod+k 等不认领, mod+j / mod+b 仍可用
const ev = (key: string, mods: { shift?: boolean } = {}) => ({ key, code: `Key${key.toUpperCase()}`, ctrlKey: true, metaKey: false, altKey: false, shiftKey: Boolean(mods.shift), isComposing: false }) as unknown as KeyboardEvent;
ok(matchCommand(ev("k"), { terminalFocus: true }) === null, "终端里 Ctrl+K 不打开面板");
ok(matchCommand(ev("k"), {}) === "commandPalette.toggle", "终端外 Ctrl+K 打开面板");
ok(matchCommand(ev("j"), { terminalFocus: true, inSession: true }) === "terminal.toggle", "终端里 Ctrl+J 仍收起终端");
ok(matchCommand(ev("b"), { terminalFocus: true }) === "sidebar.toggle", "终端里 Ctrl+B 仍开关左栏");
ok(matchCommand(ev("m", { shift: true }), { inSession: true }) === "modelPicker.toggle", "Ctrl+Shift+M 认成模型菜单");
ok(matchCommand(ev("m", { shift: true }), { inSession: true, terminalFocus: true }) === null, "终端里 Ctrl+Shift+M 交给终端");

console.log(`model-picks.check: ${n} 项通过`);

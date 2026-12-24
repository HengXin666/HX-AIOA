import { PATH_SHARES, TODO_PLUGIN, type PDataItem, type SpaceWithState } from "@hx-aioa/protocol";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { useEffect, useState } from "react";
import MANIFEST from "../../../../../plugins/hengxin666.todo/plugin.json";
import { todos } from "../../core/todos";
import { mockApi, mockSignIn } from "../dev/harness";
import { SpaceBoard } from "../space/SpaceBoard";

// ?mock=todo-space: 点子待办插件页 (#1160, 照 NextTodo 手机 "接下来"), 布局取清单的 space; &pvsrc=<地址> 取依赖流界面 JSON (服务端 renderFlow 出的),
// 待办行给 TodoFlowHost 认行打开详情; 截图: 手机 390 宽与电脑宽各一张
const params = new URLSearchParams(location.search);
const SRC = params.get("pvsrc");
const CH = "plugin-todo";
const NOW = Date.parse("2026-12-24T02:00:00Z");
const ROWS: [string, string, 1 | 2 | 3, string?][] = [
  ["a", "VPS临时工作区占空间与定期清理 议题#13222", 1],
  ["b", "Agent 转发做端到端加密(可开关)", 2],
  ["c", "统一 Agent 聊天组件并优化收发", 2, "开发"],
  ["d", "调研: 无感自动记账", 3, "开发"],
  ["e", "调研: 定时闹钟插件(GPS+加速度)", 3],
  ["f", "记账插件接入", 2, "开发"],
];
const items: PDataItem[] = ROWS.map(([id, title, prio, area], i) => ({
  id: `${CH}:${id}`,
  ver: 1,
  rev: i + 1,
  updated: NOW - i * 1000,
  body: { channel: CH, title, state: "open", prio, created: NOW - i * 1000, ...(area ? { area } : {}) },
}));
const space = { ...MANIFEST.space, id: "plugin-todo", origin: `plugin:${TODO_PLUGIN}`, panels: MANIFEST.space.panels.map((p) => ({ ...p, items: p.items.map((it) => ({ ...it, props: { ...it.props, plugin: TODO_PLUGIN } })) })), state: {} } as unknown as SpaceWithState;
const real = window.fetch.bind(window);

export default function TodoSpaceHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    mockApi({ id: "u1", name: "hx", display: "Heng_Xin", role: "owner", status: "active", created: 1 }, async (path, init) => {
      if (path.endsWith(PATH_SHARES)) return { in: [], out: [] };
      if (path.includes("/plugin-view/")) return init?.method === "POST" ? { toast: "已完成" } : SRC ? real(SRC) : { v: 1, nodes: [] };
      if (path.includes(`/pdata/${TODO_PLUGIN}/`)) return init?.method ? { ok: true } : { items, rev: items.length, more: false };
      if (path.includes("/spaces/")) return { values: [], series: {}, events: [] };
      return { ok: true };
    });
    void mockSignIn().then(() => todos.pull().finally(() => setReady(true)));
  }, []);
  return <TooltipProvider>{ready && <div className="h-screen">{<SpaceBoard space={space} />}</div>}</TooltipProvider>;
}

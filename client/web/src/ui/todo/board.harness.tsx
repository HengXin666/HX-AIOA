import { PATH_SHARES, TODO_PLUGIN, type PDataItem, type TodoBody } from "@hx-aioa/protocol";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { useEffect, useState } from "react";
import { mockApi, mockSignIn } from "../dev/harness";
import { TodoBoard } from "./TodoBoard";

// ?mock=board: 任务看板 (#1062) 按派活方分组的样子; 三个派活方, 各有在做与已完成, 外加主人自己记的一条; 勾选已完成的会划掉并删掉 (假服务端收下删除)
const CH = "plugin-todo";
const NOW = Date.now();
const MIN = 60_000;
type Row = Partial<TodoBody> & { id: string; title: string; lead?: string; leadId?: string };
const ROWS: Row[] = [
  { id: "b.ctx_xl.i1062", lead: "看板开发-小澪", leadId: "ctx_xl", title: "待办插件看板: 按派活方分组, 勾选清除", state: "doing", who: "安卓子 Agent", link: "https://github.com/HengXin666/HX-AIOA/issues/1062" },
  { id: "b.ctx_xl.cli", lead: "看板开发-小澪", leadId: "ctx_xl", title: "hxaioa ctx board 读写命令", state: "done", who: "小澪", link: "https://github.com/HengXin666/HX-AIOA/pull/1063" },
  { id: "b.ctx_bz.gw", lead: "网关开发-白泽", leadId: "ctx_bz", title: "网关 run.failed 映射", state: "doing", who: "Codex", link: "https://github.com/HengXin666/HX-AIOA/issues/1055" },
  { id: "b.ctx_bz.ip", lead: "网关开发-白泽", leadId: "ctx_bz", title: "换出口 IP 后等新出口再重发", state: "open", who: "Hark 2" },
  { id: "b.ctx_bz.quota", lead: "网关开发-白泽", leadId: "ctx_bz", title: "额度预警同组切换", state: "done", who: "Codex", link: "https://github.com/HengXin666/HX-AIOA/pull/1050" },
  { id: "b.ctx_ql.fix", lead: "前端-青鸾", leadId: "ctx_ql", title: "CLI 直发去掉左侧竖线", state: "done", who: "Claude", link: "https://github.com/HengXin666/HX-AIOA/pull/1060" },
  { id: "m-1", title: "周末交电费", state: "open", area: "生活" },
];

let items: PDataItem[] = ROWS.map(({ id, ...b }, i) => ({
  id: `${CH}:${id}`,
  ver: 1,
  rev: i + 1,
  updated: NOW - i * 7 * MIN,
  body: { channel: CH, prio: 2, created: NOW - (i + 1) * 30 * MIN, ...(b.state === "done" ? { doneAt: NOW - i * 5 * MIN } : {}), ...b },
}));

export default function BoardHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    mockApi({ id: "u1", name: "hx", display: "Heng_Xin", role: "owner", status: "active", created: 1 }, (path, init) => {
      if (path.endsWith(PATH_SHARES)) return { in: [], out: [] };
      if (!path.includes(`/pdata/${TODO_PLUGIN}/`)) return { ok: true };
      if (init?.method === "DELETE") {
        items = items.filter((it) => !path.endsWith(`/${encodeURIComponent(it.id)}`) && !path.endsWith(`/${it.id}`));
        return { ok: true };
      }
      if (init?.method === "PUT") return { ok: true };
      return { items, rev: items.length, more: false };
    });
    void mockSignIn().then(() => setReady(true));
  }, []);
  return <TooltipProvider>{ready && <div className="h-screen">{<TodoBoard />}</div>}</TooltipProvider>;
}

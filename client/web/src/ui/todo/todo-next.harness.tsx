import { PATH_SHARES, QUERY_SINCE, TODO_PLUGIN, type PDataItem, type TodoBody, type TodoState } from "@hx-aioa/protocol";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { useEffect, useState } from "react";
import { mockApi, mockSignIn } from "../dev/harness";
import { TodoBoard } from "./TodoBoard";

// ?mock=todo-next: 待办插件打开就画的那一页 (#1100), 默认 1000 条, 其中 700 条已完成; 截图与首屏计时共用
// &n=<条数> &done=<已完成条数> &lat=<每页延迟毫秒, 默认 120> &page=<每页条数, 默认 200>
// 首屏计时: 挂上看板时记 window.__todoT0, 第一行画出来时 (data-todo-row 或复选框) 由截图脚本读 performance.now(); window.__todoPending 是还没回的假请求数
const CH = "plugin-todo";
const NOW = Date.parse("2026-12-23T10:00:00+08:00");
const HOUR = 3_600_000;
const LEADS = ["看板开发-小澪", "网关开发-白泽", "前端-青鸾", ""];
const WHO = ["Codex", "Claude", "Hark 2", "小澪", ""];
const AREAS = ["开发", "生活", "工作", "学习"];
const TOPICS = ["待办插件「接下来」视图", "网关额度预警同组切换", "群消息 Markdown 表格", "信息流封面墙懒加载", "安卓推送保活复查", "周报整理", "交电费", "看完 Rust 异步那一章", "CLI todo set --after", "看板与 issue 打通", "设置页改成 KitRow", "截图基线重拍"];
const OPEN_STATES: TodoState[] = ["open", "open", "doing", "open", "hold"];

function rows(n: number, done: number): PDataItem[] {
  return Array.from({ length: n }, (_, i) => {
    const id = `m-${String(i).padStart(4, "0")}`;
    const finished = i >= n - done;
    // 各字段取散列的不同位, 免得同一种状态的行长得一模一样
    const h = Math.imul(i + 1, 2654435761) >>> 0;
    const pick = <T,>(xs: readonly T[], shift: number) => xs[(h >>> shift) % xs.length]!;
    const state: TodoState = finished ? "done" : pick(OPEN_STATES, 3);
    // 未完成的每 3 条有一条排在前一条后面, 每 7 条再挂一个更早的前置, 形成几条链
    const after = !finished && i > 0 && i % 3 === 0 ? [`m-${String(i - 1).padStart(4, "0")}`, ...(i % 7 === 0 && i > 5 ? [`m-${String(i - 5).padStart(4, "0")}`] : [])] : undefined;
    const body: TodoBody & { after?: string[] } = {
      channel: CH,
      title: `${pick(TOPICS, 5)} ${i + 1}`,
      state,
      prio: pick([1, 2, 2, 2, 3] as const, 7),
      created: NOW - (n - i) * HOUR,
      area: pick(AREAS, 11),
      ...((h >>> 13) % 4 === 0 ? { repo: "HengXin666/HX-AIOA", issue: 1000 + i } : {}),
      ...(pick(LEADS, 15) ? { lead: pick(LEADS, 15), ...(pick(WHO, 17) ? { who: pick(WHO, 17) } : {}) } : {}),
      ...((h >>> 19) % 5 === 0 ? { due: NOW + (((h >>> 21) % 15) - 3) * 12 * HOUR } : {}),
      ...((h >>> 23) % 9 === 0 ? { star: true } : {}),
      ...(finished ? { doneAt: NOW - (n - i) * HOUR / 2 } : {}),
      ...(after ? { after } : {}),
    };
    return { id: `${CH}:${id}`, ver: 1, rev: i + 1, updated: NOW - (n - i) * HOUR, body };
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function TodoNextHarness() {
  const q = new URLSearchParams(location.search);
  const n = Number(q.get("n") ?? 1000);
  const done = Number(q.get("done") ?? 700);
  const lat = Number(q.get("lat") ?? 120);
  const page = Number(q.get("page") ?? 200);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const items = rows(n, done);
    mockApi({ id: "u1", name: "hx", display: "Heng_Xin", role: "owner", status: "active", created: 1 }, async (path, init, url) => {
      if (path.endsWith(PATH_SHARES)) return { in: [], out: [] };
      if (!path.includes(`/pdata/${TODO_PLUGIN}/`)) return { ok: true };
      if (init?.method === "PUT" || init?.method === "DELETE") return { ok: true };
      const w = window as unknown as { __todoPending: number };
      w.__todoPending = (w.__todoPending ?? 0) + 1;
      await sleep(lat);
      w.__todoPending--;
      const since = Number(url.searchParams.get(QUERY_SINCE) ?? 0);
      const rest = items.filter((it) => it.rev > since);
      const chunk = rest.slice(0, page);
      return { items: chunk, rev: chunk.length ? chunk[chunk.length - 1]!.rev : since, more: rest.length > page };
    });
    void mockSignIn().then(() => {
      (window as unknown as { __todoT0: number }).__todoT0 = performance.now();
      setReady(true);
    });
  }, [n, done, lat, page]);
  return <TooltipProvider>{ready && <div className="h-screen">{<TodoBoard />}</div>}</TooltipProvider>;
}

import { useMemo, useState } from "react";
import { KitBlock } from "../kit";
import { BOT_BOARD_TITLE, BoardIcon, BotBoard, useBoardView, ViewSwitch, type BotRow } from "./BotBoard";
import { BotList } from "./BotList";
import { BotChart } from "./BotChart";
import type { WaitItem } from "./BotWait";
import { bjMidnight } from "./bot-timeline";

// ?mock=botboard#tok=<base64url 的 OverviewTokenReply>: 不登录看 Agent 看板, 用给的只读总览令牌真连 hxoad (#1115 截图实测), 生产包里剔除
// ?mock=botboard&fake=1&view=list: 一览 (#2215), 行取自 2026-12-28 03:00 北京时间 hxoad 与 GitHub 的真实在途会话 (#2215 图例同一批)
// ?mock=botboard&fake=1: 假数据看 #2181 的 等我确认轨 / 并发数字与深色层 / 明细卡的账 (截图自检, 不连任何主机)
const H = 3_600_000;
const M = 60_000;
const iso = (t: number) => new Date(t).toISOString();

function fakeRows(now: number): BotRow[] {
  const z = bjMidnight(now);
  const seg = (a: number, b: number): [string, string] => [iso(z + a), iso(z + b)];
  const day = (segs: [string, string][], ms: number) => ({ day: "today", ms, segs });
  return [
    { id: "a", label: "前端开发-衡汀", state: "working", sessions: 2, attention: 1, running: true, last: iso(now), today: day([seg(9 * H, 10 * H + 10 * M), seg(9 * H + 40 * M, 11 * H), seg(11 * H + 20 * M, now - z)], 4 * H) },
    { id: "b", label: "服务端开发-小尾", state: "working", sessions: 3, attention: 0, running: true, last: iso(now), today: day([seg(8 * H, 9 * H), seg(13 * H, now - z), seg(13 * H + 30 * M, now - z - 20 * M), seg(14 * H, now - z - 10 * M)], 3 * H) },
    { id: "c", label: "安卓开发-22", state: "idle", sessions: 0, attention: 0, running: false, last: iso(z + 12 * H), today: day([seg(10 * H, 12 * H)], 2 * H) },
    { id: "d", label: "导出防覆盖4", state: "quiet", sessions: 0, attention: 0, running: false, last: iso(z - 3 * H), today: day([], 0) },
  ];
}


/** #2215 图例同一批真实在途会话: 分钟数都相对北京 0 点, now = 03:00 */
function realRows(z: number): BotRow[] {
  const at = (m: number) => iso(z + m * M);
  const r = (label: string, branch: string, title: string, state: BotRow["state"], done: number, of: number, stepTitle: string, stepMin: number, blocked: string | undefined, pr: BotRow["pr"], attention: number, segs: [number, number][], last: number): BotRow => ({
    id: label, label, branch, issue_title: title, state, sessions: 1, step: `${done}/${of}`, step_title: stepTitle, step_since: at(180 - stepMin), blocked, pr, attention, running: state === "working", last: at(last),
    today: { day: "today", ms: segs.reduce((n, [a, b]) => n + (b - a) * M, 0), segs: segs.map(([a, b]) => [at(a), at(Math.min(b, 180))] as [string, string]) },
  });
  return [
    r("agent-02f8c4", "hxoa/agent-02f8c4-02dd3cff-i2152", "ctx cf 跨天峰值写日期", "idle", 2, 3, "PR 门禁绿合入发版", 183, "你叫停: 同议题已有人开工, 待命", { n: 2157, ci: "conflict" }, 0, [[25,30]], 30),
    r("agent-d45baa", "hxoa/agent-d45baa-a8c6db0f-i2142", "renewed 自动重接落库审计", "idle", 5, 6, "线上摆真实 renewed", 159, "要调度派一次换议题复用才有数据", { n: 2147, ci: "merged" }, 0, [[10,15],[20,25]], 25),
    r("bgm-", "hxoa/bgm-93a77888-i2204", "番剧插件 UI 对齐点头图例", "idle", 6, 7, "安卓海报件跟上", 21, "CI 红 4 项: assoc-gate · 更新说明 · check", { n: 2205, ci: "red", text: "CI 红 4" }, 0, [[55,60],[135,160]], 160),
    r("agent-bda26a", "hxoa/agent-bda26a-ecb236b3-i2189", "回合卡三处标记溯源", "idle", 2, 4, "按定版实装两端", 75, "等你选 ①②③", undefined, 0, [[95,110]], 110),
    r("2-9693b8", "hxoa/2-9693b8-38c1c93e-i2197", "外接登录与游标分文件", "idle", 4, 5, "PR 合入发版并实测", 25, "listen 实测缺令牌, 等你许可", { n: 2199, ci: "merged" }, 0, [[115,125],[130,140],[145,160]], 160),
    r("6", "hxoa/6-aa4f7af5-i2120", "回合卡跳到 Agent 真对话", "working", 3, 5, "看对话定位到这一回合", 4, undefined, { n: 2212, ci: "red", text: "check 红" }, 0, [[175,185]], 180),
    r("3-c6d2c7", "hxoa/3-c6d2c7-8a0d1d7c-i2210", "议题已结待办存量补跟", "working", 2, 4, "开 PR 合入部署", 5, undefined, { n: 2211, ci: "run", text: "CI 跑 10 项" }, 0, [[40,45],[165,185]], 180),
    r("agent-312ec8", "hxoa/agent-312ec8-i2209", "取消重开按原范围重颁", "working", 1, 4, "重开保留原范围", 10, undefined, undefined, 0, [[155,160],[165,175]], 177),
    r("cf-3", "hxoa/cf-3-b641b6e5-i2207", "hook 会话地址存同机房边缘", "working", 3, 4, "摆部署后整小时数字", 11, undefined, { n: 2208, ci: "merged" }, 0, [[85,90],[160,170]], 177),
    r("agent-7", "hxoa/xiaotu-ctx2", "共享上下文导出 skill 包", "working", 4, 6, "开 PR 合入部署", 53, undefined, { n: 2206, ci: "red", text: "check 红" }, 0, [[110,115],[125,135],[145,150],[160,165],[170,175]], 177),
    r("2-3", "hxoa/2-3-a39af717-i2190", "安卓 GIF 动图头像", "working", 3, 4, "合入部署并线上实测", 55, undefined, { n: 2201, ci: "merged" }, 0, [[0,5],[110,130],[145,155],[175,185]], 180),
    r("看板优化续", "hxoa/agent-5b2f2c-4cd85cd4-i2215", "Agent 看板成品图例", "working", 1, 4, "画成品图例亮暗两版", 2, undefined, undefined, 0, [[175,185]], 180),
    r("cf-4-2", "hxoa/cf-4-2-2356194a-i2198", "ctx/stream 重连认源并停掉", "idle", 4, 5, "合入部署摆前后数字", 27, undefined, { n: 2202, ci: "merged" }, 0, [[120,155]], 153),
    r("agent-fd5efa", "hxoa/agent-fd5efa-eb000f99-i2181", "Agent 看板 v1.5.6 四点", "idle", 4, 5, "截图自检与 PR", 105, undefined, { n: 2185, ci: "merged" }, 0, [[55,70],[75,90]], 75),
  ];
}

function Real() {
  const z = useMemo(() => bjMidnight(Date.now()), []);
  const now = z + 3 * H;
  const [view, setView] = useBoardView();
  const [ignored, setIgnored] = useState<string[]>([]);
  const all: WaitItem[] = [
    { id: "w1", title: "#2189 回合卡附近三处标记 · 定 ①②③", who: "agent-bda26a", ask: "等你选项", from: now - 75 * M, href: "#" },
    { id: "w2", title: "#2197 外接登录游标分文件 · 实测要 listen 令牌", who: "2-9693b8", ask: "等你许可", from: now - 25 * M, href: "#" },
    { id: "w3", title: "#2119 头像库 · 自定义头像包图例", who: "agent-7ede40", ask: "等你定版", from: now - 336 * M, href: "#" },
    { id: "w4", title: "#2215 Agent 看板一览 (本 PR)", who: "看板优化续", ask: "等你定版", from: now - 2 * M, href: "#" },
  ];
  const fold: BotRow[] = Array.from({ length: 89 }, (_, i) => ({ id: `f${i}`, label: `agent-${(0x1000 + i * 37).toString(16)}`, state: "quiet", sessions: 0, attention: 0, running: false, last: iso(now - 40 * M), today: { day: "today", ms: 0 } }));
  const rows = [...realRows(z), ...fold];
  const wait = { items: all.filter((w) => !ignored.includes(w.id)), ignored: ignored.length, onIgnore: (id: string) => setIgnored([...ignored, id]), onRestore: () => setIgnored([]) };
  return (
    <KitBlock title={BOT_BOARD_TITLE} icon={<BoardIcon />} count={14} hint="忙着 7 个 · 并发 7 路 · 北京时间" action={<ViewSwitch view={view} onChange={setView} />}>
      {view === "list" ? <BotList rows={rows} now={now} wait={wait} /> : <BotChart rows={realRows(z)} now={now} todayOf={() => "—"} wait={wait} />}
    </KitBlock>
  );
}

function Fake() {
  const now = useMemo(() => bjMidnight(Date.now()) + 15 * H + 36 * M, []);
  const [ignored, setIgnored] = useState<string[]>(["w3"]);
  const all: WaitItem[] = [
    { id: "w1", title: "衡汀: 合入 #2181 前确认截图", from: now - 2 * H, href: "#" },
    { id: "w2", title: "小尾: 要删旧表吗", from: now - 70 * M, href: "#" },
    { id: "w3", title: "工作区同步: 冲突待处理", from: now - 30 * M },
  ];
  const rows = fakeRows(now);
  return (
    <KitBlock title={BOT_BOARD_TITLE} icon={<BoardIcon />} count={rows.length} hint="忙着 2 个 · 并发 5 路 · 北京时间">
      <BotChart
        rows={rows}
        now={now}
        todayOf={() => "3 小时 10 分"}
        wait={{ items: all.filter((w) => !ignored.includes(w.id)), ignored: ignored.length, onIgnore: (id) => setIgnored([...ignored, id]), onRestore: () => setIgnored([]) }}
      />
    </KitBlock>
  );
}

export default function BotBoardHarness() {
  const q = new URLSearchParams(location.search);
  const fake = q.has("fake");
  const real = q.get("view") === "list";
  useMemo(() => {
    const m = /tok=([^&]+)/.exec(location.hash);
    if (m?.[1]) localStorage.setItem("hx.overview.token", atob(m[1].replace(/-/g, "+").replace(/_/g, "/")));
  }, []);
  return (
    <div className="min-h-screen bg-sem-background p-6">
      <div className={`mx-auto ${real ? "max-w-[90rem]" : "max-w-4xl"}`}>{real ? <Real /> : fake ? <Fake /> : <BotBoard />}</div>
    </div>
  );
}

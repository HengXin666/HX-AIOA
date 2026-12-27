import { useMemo, useState } from "react";
import { KitBlock } from "../kit";
import { BOT_BOARD_TITLE, BoardIcon, BotBoard, type BotRow } from "./BotBoard";
import { BotChart } from "./BotChart";
import type { WaitItem } from "./BotWait";
import { bjMidnight } from "./bot-timeline";

// ?mock=botboard#tok=<base64url 的 OverviewTokenReply>: 不登录看 Agent 看板, 用给的只读总览令牌真连 hxoad (#1115 截图实测), 生产包里剔除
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
  const fake = new URLSearchParams(location.search).has("fake");
  useMemo(() => {
    const m = /tok=([^&]+)/.exec(location.hash);
    if (m?.[1]) localStorage.setItem("hx.overview.token", atob(m[1].replace(/-/g, "+").replace(/_/g, "/")));
  }, []);
  return (
    <div className="min-h-screen bg-sem-background p-6">
      <div className="mx-auto max-w-4xl">{fake ? <Fake /> : <BotBoard />}</div>
    </div>
  );
}

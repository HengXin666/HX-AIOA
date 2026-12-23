import { applyDiff, routeOrder, sseParse } from "./direct-source";
import { bjDayStart, dur, todayMs, type BotRow } from "../ui/overview/BotBoard";

// #1115 P4/P5: SSE 切帧, diff 合并, 路线顺序, 今日累计本地走
const same = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
const got: [string, string][] = [];
const rest = sseParse(": ping\n\nevent: snap\ndata: {\"rows\":[]}\n\nevent: diff\ndata: {\"ro", (e, d) => got.push([e, d]));
same(got, [["snap", '{"rows":[]}']], "ping 不出事件, 整帧出, 半截留着");
same(rest, 'event: diff\ndata: {"ro', "半截原样留到下一块");
same(applyDiff([{ id: "a", v: 1 }, { id: "b", v: 1 }], [{ id: "b", v: 2 }, { id: "c", v: 1 }], ["a"]), [{ id: "b", v: 2 }, { id: "c", v: 1 }], "变的换, 新的加, gone 删");
const hosts = [{ conn: "vps", name: "vps", base: "https://a" }, { conn: "arch", name: "hx-arch", base: "https://b" }];
same(routeOrder(hosts, "arch").map((h) => h.conn), ["arch", "vps"], "上次成功的先试");
same(routeOrder(hosts, null).map((h) => h.conn), ["vps", "arch"], "没有上次就按令牌顺序 (vps 在前)");
const t = Date.parse("2026-12-24T02:00:00Z"); // 北京 10:00
same(new Date(bjDayStart(t)).toISOString(), "2026-12-23T16:00:00.000Z", "北京时间 0 点");
const row = (running: boolean): BotRow => ({ id: "x", label: "青蘅", state: "working", sessions: 1, attention: 0, running, last: "", today: { day: "2026-12-24", ms: 600_000, segs: [["2026-12-24T01:50:00Z", "2026-12-24T02:00:00Z"]] } });
same(todayMs(row(true), t + 60_000), 660_000, "命令在跑: 本地每秒往上走");
same(todayMs(row(false), t + 60_000), 600_000, "没在跑: 不动");
same(dur(3_900_000), "1 小时 5 分", "时长写法");
console.log("direct-source.check: 通过");

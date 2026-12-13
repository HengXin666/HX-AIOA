// 消息搜索自测: node --import tsx client/web/src/core/msg-search.check.ts (不进应用包)
import { SEARCH_LIMIT, searchMessages, snippet } from "./msg-search";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const ev = (seq: number, title: string, extra: Record<string, unknown> = {}) => ({ seq, ts: seq * 1000, kind: "event", source: { name: "林" }, data: { title, ...((extra.data as object) ?? {}) }, ...extra });
const room = { channel: "1105", items: [ev(1, "构建慢了一分钟"), ev(2, "缓存键改成按 lockfile 算"), ev(3, "", { data: { title: "", file: { name: "Build-258.log" } } }), ev(4, "构建 #259 通过", { deleted: { mode: "recall" } })] };
const other = { channel: "1106", items: [ev(5, "周五构建发版")] };

ok(searchMessages([room], "构").length === 0, "一个字不找");
ok(searchMessages([room], "  ").length === 0, "空白不找");
const hits = searchMessages([room, other], "构建");
ok(hits.map((h) => h.seq).join() === "5,1", "两个会话都找, 新的在前, 撤回的不算");
ok(hits[0]!.channel === "1106" && hits[0]!.from === "林", "命中带会话与发送者");
ok(searchMessages([room], "BUILD")[0]?.snippet === "Build-258.log", "附件名也找, 不分大小写, 没正文时摘要是文件名");
ok(searchMessages([room], "lockfile")[0]?.snippet === "缓存键改成按 lockfile 算", "短正文原样");
const long = "开头".repeat(20) + "关键字" + "结尾".repeat(40);
const s = snippet(long, "关键字");
ok(s.startsWith("…") && s.includes("关键字") && s.endsWith("…"), "长正文截命中附近一段, 两头加省略号");
const many = { channel: "x", items: Array.from({ length: 50 }, (_, i) => ev(i + 1, `构建 ${i}`)) };
ok(searchMessages([many], "构建").length === SEARCH_LIMIT, "最多 SEARCH_LIMIT 条");
ok(searchMessages([many], "构建", 5).length === 5, "可以给更小的上限");
const multi = { channel: "y", items: [ev(1, "第一段", { data: { title: "第一段", summary: "第一段\n\n第二段" } })] };
ok(searchMessages([multi], "第二段")[0]?.text === "第一段\n\n第二段", "多行消息正文首段不重复 (#676)");

console.log(`消息搜索自测通过 ${n} 项`);

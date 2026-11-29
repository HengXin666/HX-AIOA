// 文件模糊搜索排序与全文结果分组自测: node --import tsx client/web/src/agentgui/search.check.ts (不进应用包)
import { groupMatches, matchIndices, rankFiles, scoreFile, scoreMatch } from "./search";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const FILES = ["client/web/src/ui/agent/gui/RightPane.tsx", "client/web/src/ui/agent/gui/Composer.tsx", "tools/probe-agent-api.mjs", "README.md", "docs/readme-zh.md", "client/web/src/agentgui/reduce.ts", "client/web/src/agentgui/reduce.check.ts"];

ok(scoreMatch("readme.md", "readme.md") === 0, "完全相同得 0 分");
ok((scoreMatch("readme.md", "read") ?? 1e9) < (scoreMatch("x-readme.md", "read") ?? 0), "开头匹配排在词边界前");
ok((scoreMatch("x-readme.md", "read") ?? 1e9) < (scoreMatch("xreadme.md", "read") ?? 0), "词边界排在包含前");
ok((scoreMatch("xreadme.md", "read") ?? 1e9) < (scoreMatch("rxexaxd.md", "read") ?? 0), "包含排在子序列前");
ok(scoreMatch("rightpane.tsx", "zz") === null, "不中返回 null");
ok(rankFiles(FILES, "rp", 5)[0] === "client/web/src/ui/agent/gui/RightPane.tsx", "子序列 rp 命中 RightPane");
ok(rankFiles(FILES, "readme", 5)[0] === "README.md", "文件名开头 + 路径短的在前");
ok(rankFiles(FILES, "reduce", 5).join() === "client/web/src/agentgui/reduce.ts,client/web/src/agentgui/reduce.check.ts", "同档按长度");
ok(rankFiles(FILES, "agentgui/red", 5).length === 2, "带 / 时按整条路径");
ok((scoreFile("tools/probe-agent-api.mjs", "tools") ?? 0) >= 5000, "文件名不中再比路径, 低一档");
ok(rankFiles(FILES, "@README", 5)[0] === "README.md", "去掉开头的 @");
ok(rankFiles(FILES, "", 3).length === 3, "空查询按原序截断");
ok(matchIndices("RightPane.tsx", "pane").join() === "5,6,7,8", "连续高亮");
ok(matchIndices("RightPane.tsx", "rp").join() === "0,5", "子序列高亮");
const g = groupMatches([
  { path: "a.ts", line: 1, col: 1, text: "x" },
  { path: "b.ts", line: 2, col: 1, text: "x" },
  { path: "a.ts", line: 9, col: 3, text: "x" },
]);
ok(g.length === 2 && g[0]?.path === "a.ts" && g[0].items.length === 2, "按文件分组, 保留顺序");
console.log(`文件搜索自测通过 ${n} 项`);

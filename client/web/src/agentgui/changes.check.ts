// 改动面板数据自测: node --import tsx client/web/src/agentgui/changes.check.ts (不进应用包)
import { changeTree, patchFiles, prDraft, relPath, totals, treeDirs, turnFiles, turnsWithChanges } from "./changes";
import type { Tool, Turn } from "./reduce";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const PATCH = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 1..2 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -10,3 +10,3 @@ fn",
  " keep",
  "--- old dashes",
  "+++ new pluses",
  " tail",
  "diff --git a/src/b/c.ts b/src/b/c.ts",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/src/b/c.ts",
  "@@ -0,0 +1,2 @@",
  "+one",
  "+two",
  "diff --git a/gone.txt b/gone.txt",
  "deleted file mode 100644",
  "@@ -1 +0,0 @@",
  "-bye",
  "diff --git a/old.md b/new.md",
  "similarity index 90%",
  "rename from old.md",
  "rename to new.md",
  "diff --git a/img.png b/img.png",
  "Binary files a/img.png and b/img.png differ",
  "",
].join("\n");

// 1. 切文件, 状态, 行号; 块内以 --- / +++ 开头的是增删行不是文件头
const files = patchFiles(PATCH);
ok(files.length === 5, "五个文件");
const a = files[0]!;
ok(a.path === "src/a.ts" && a.status === "M" && a.add === 1 && a.del === 1, "块内 --- / +++ 算增删");
ok(a.rows[2]?.kind === "del" && a.rows[2].oldNo === 11 && a.rows[3]?.kind === "add" && a.rows[3].newNo === 11, "行号从块头算");
ok(files[1]?.status === "A" && files[1].add === 2, "新增文件");
ok(files[2]?.status === "D" && files[2].del === 1, "删除文件");
ok(files[3]?.status === "R" && files[3].from === "old.md" && files[3].path === "new.md", "改名");
ok(files[4]?.binary === true, "二进制");
ok(totals(files).add === 3 && totals(files).del === 2, "合计");

// 2. 文件树: 目录在前, 单子目录合并, 计数
const tree = changeTree(files);
ok(tree[0]?.kind === "dir" && tree[0].name === "src" && tree[0].files === 2 && tree[0].add === 3, "src 目录两文件 +3");
const src = tree[0]?.kind === "dir" ? tree[0] : null;
ok(src?.children[0]?.kind === "dir" && src.children[0].name === "b" && src.children[1]?.kind === "file", "子目录在文件前");
const deep = changeTree(patchFiles("diff --git a/x/y/z/f.ts b/x/y/z/f.ts\n@@ -1 +1 @@\n-a\n+b\n"));
ok(deep[0]?.kind === "dir" && deep[0].name === "x/y/z" && deep[0].children[0]?.kind === "file", "只有一个子目录的链并成一行");
ok(treeDirs(tree).includes("src/b") && treeDirs(tree).includes("src"), "全部目录路径");

// 3. 某一轮的改动 (工具调用带的 diff)
const tool = (id: string, kind: string, content: Tool["content"], loc: string[] = []) => ({ t: "tool" as const, key: id, tool: { id, kind, title: id, status: "completed", content, locations: loc.map((path) => ({ path })) } });
const turn: Turn = {
  key: "t1",
  seq: 1,
  user: [{ type: "text", text: "改一下上传\n第二行" }],
  running: false,
  items: [
    tool("e1", "edit", [{ type: "diff", path: "/w/p/src/a.ts", oldText: "a\nb\nc", newText: "a\nB\nc" }]),
    tool("e2", "edit", [{ type: "diff", path: "/w/p/src/a.ts", oldText: "x", newText: "y\nz" }]),
    tool("e3", "edit", [{ type: "diff", path: "/w/p/new.ts", oldText: null, newText: "hi" }]),
    tool("d1", "delete", [], ["/w/p/old.ts"]),
    tool("r1", "read", [], ["/w/p/readme.md"]),
  ],
};
const tf = turnFiles(turn, "/w/p");
ok(tf.length === 3, "三个文件 (读不算)");
ok(tf[0]?.path === "src/a.ts" && tf[0].add === 3 && tf[0].del === 2 && tf[0].rows.some((r) => r.kind === "hunk"), "同一文件两次编辑合在一起, 中间有分隔");
ok(tf[1]?.status === "A" && tf[2]?.status === "D" && tf[2].path === "old.ts", "新建与删除");
ok(relPath("/w/p/x", "/w/p/") === "x" && relPath("/other/x", "/w/p") === "/other/x", "相对路径");
const empty: Turn = { key: "t0", seq: 0, user: null, running: false, items: [] };
const picks = turnsWithChanges([empty, turn], "/w/p");
ok(picks.length === 1 && picks[0]?.n === 2 && picks[0].label === "改一下上传" && picks[0].files === 3, "只列有改动的轮, 第 2 轮, 标签取首行");

// 4. 长上下文只留改动附近
const long = Array.from({ length: 30 }, (_, i) => `l${i}`).join("\n");
const lf = turnFiles({ ...turn, items: [tool("e9", "edit", [{ type: "diff", path: "/w/p/l.ts", oldText: long, newText: long.replace("l15", "L15") }])] }, "/w/p")[0]!;
ok(lf.rows.filter((r) => r.kind === "ctx").length === 6 && lf.rows[0]?.kind === "hunk", "上下各 3 行, 其余折起");

// 5. PR 预填
ok(prDraft([{ sha: "abc", subject: "加 b" }], "会话").title === "加 b", "一个提交用提交标题");
const two = prDraft([{ sha: "1", subject: "x" }, { sha: "2", subject: "y" }], "上传进度");
ok(two.title === "上传进度" && two.body.includes("- x (1)") && two.body.includes("- y (2)"), "多个提交用会话标题, 说明列提交");
ok(prDraft([], "").title === "" && prDraft([], "").body === "", "没有提交时空");

console.log(`changes.check: ${n} 项通过`);

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { CR_DIFF_FILE_MAX_LINES, CR_DIFF_NOTE_BINARY, CR_DIFF_NOTE_NO_EOL, crAnchorKey, parseUnifiedDiff, renderNumberedDiff, type CrAnchor } from "@hx-aioa/protocol";

// 代码评审行号 diff (#2273 S2): 新增, 修改, 删除, 改名, 二进制, 无换行结尾, 多块, 超大文件; 真 PR 快照在 protocol/fixtures/codereview-diff (UPDATE_FIXTURES=1 重写)
const FX = new URL("../../protocol/fixtures/codereview-diff/", import.meta.url);
const render = (diff: string) => renderNumberedDiff(parseUnifiedDiff(diff));
const anchorAt = (anchors: CrAnchor[], path: string, side: CrAnchor["side"], line: number) => anchors.find((a) => crAnchorKey(a.path, a.side, a.line) === crAnchorKey(path, side, line));

const MODIFIED = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -10,4 +10,5 @@ function retry() {
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 return a;
@@ -800,2 +801,2 @@ class X {
 keep();
-old();
+fresh();
`;

test("修改: 每行带新文件行号, 删除行只有点, 文件头与块头写清范围", () => {
  const r = render(MODIFIED);
  assert.equal(
    r.text,
    [
      "Modifying src/a.ts (+3 -2)",
      "@@ 新 10-14 · 旧 10-13 @@ function retry() {",
      "  10 | const a = 1;",
      ".... - const b = 2;",
      "  11 + const b = 3;",
      "  12 + const c = 4;",
      "  13 | return a;",
      "@@ 新 801-802 · 旧 800-801 @@ class X {",
      " 801 | keep();",
      ".... - old();",
      " 802 + fresh();",
    ].join("\n"),
  );
  assert.deepEqual(r.files, [{ path: "src/a.ts", status: "modified", added: 3, removed: 2, shown: "full" }]);
});

test("锚点表: 新增与上下文挂 RIGHT 新行号, 删除挂 LEFT 旧行号, 记着所在块", () => {
  const { anchors } = render(MODIFIED);
  assert.equal(anchors.length, 8);
  assert.deepEqual(anchorAt(anchors, "src/a.ts", "LEFT", 11), { path: "src/a.ts", side: "LEFT", line: 11, kind: "del", hunk: 0, text: "const b = 2;" });
  assert.deepEqual(anchorAt(anchors, "src/a.ts", "RIGHT", 802), { path: "src/a.ts", side: "RIGHT", line: 802, kind: "add", hunk: 1, text: "fresh();" });
  assert.equal(anchorAt(anchors, "src/a.ts", "RIGHT", 13)?.kind, "ctx");
  assert.equal(anchorAt(anchors, "src/a.ts", "RIGHT", 15), undefined);
  assert.equal(anchorAt(anchors, "src/a.ts", "LEFT", 801)?.text, "old();");
  assert.equal(anchorAt(anchors, "src/a.ts", "LEFT", 12), undefined);
});

test("新增与删除文件: 新增全是 RIGHT, 删除全是 LEFT 且用旧路径", () => {
  const r = render(`diff --git a/new.md b/new.md
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/new.md
@@ -0,0 +1,2 @@
+# 标题
+正文
diff --git a/gone.ts b/gone.ts
deleted file mode 100644
index 4444444..0000000
--- a/gone.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-export const x = 1;
-export const y = 2;
`);
  assert.equal(r.text, ["Adding new.md (+2 -0)", "@@ 新 1-2 @@", "   1 + # 标题", "   2 + 正文", "", "Deleting gone.ts (+0 -2)", "@@ 旧 1-2 @@", ".... - export const x = 1;", ".... - export const y = 2;"].join("\n"));
  assert.deepEqual(
    r.anchors.map((a) => [a.path, a.side, a.line]),
    [
      ["new.md", "RIGHT", 1],
      ["new.md", "RIGHT", 2],
      ["gone.ts", "LEFT", 1],
      ["gone.ts", "LEFT", 2],
    ],
  );
});

test("改名: 纯改名只有文件头没有锚点, 带改动的锚在新路径", () => {
  const r = render(`diff --git a/old/name.ts b/new/name.ts
similarity index 100%
rename from old/name.ts
rename to new/name.ts
diff --git a/lib/x.ts b/lib/y.ts
similarity index 80%
rename from lib/x.ts
rename to lib/y.ts
index 5555555..6666666 100644
--- a/lib/x.ts
+++ b/lib/y.ts
@@ -1,2 +1,2 @@
-export const v = 1;
+export const v = 2;
 export const w = 0;
`);
  assert.equal(r.text.split("\n")[0], "Renaming old/name.ts → new/name.ts");
  assert.equal(r.text.split("\n")[2], "Renaming lib/x.ts → lib/y.ts (+1 -1)");
  assert.deepEqual(r.files[0], { path: "new/name.ts", prev: "old/name.ts", status: "renamed", added: 0, removed: 0, shown: "full" });
  assert.ok(r.anchors.every((a) => a.path === "lib/y.ts"));
  assert.equal(anchorAt(r.anchors, "lib/y.ts", "LEFT", 1)?.text, "export const v = 1;");
});

test("二进制: 只写一行说明, 不出锚点", () => {
  const r = render(`diff --git a/img/logo.png b/img/logo.png
new file mode 100644
index 0000000..7777777
Binary files /dev/null and b/img/logo.png differ
`);
  assert.equal(r.text, `Adding img/logo.png\n${CR_DIFF_NOTE_BINARY}`);
  assert.deepEqual(r.files, [{ path: "img/logo.png", status: "added", added: 0, removed: 0, shown: "binary" }]);
  assert.deepEqual(r.anchors, []);
});

test("文件末尾无换行: 标在对应行后面, 不算一行, 也不打乱行号", () => {
  const r = render(`diff --git a/f.txt b/f.txt
index 8888888..9999999 100644
--- a/f.txt
+++ b/f.txt
@@ -1,2 +1,2 @@
 a
-b
\\ No newline at end of file
+b
`);
  assert.equal(r.text, ["Modifying f.txt (+1 -1)", "@@ 新 1-2 · 旧 1-2 @@", "   1 | a", ".... - b", `       ${CR_DIFF_NOTE_NO_EOL}`, "   2 + b"].join("\n"));
  assert.equal(r.anchors.length, 3);
  assert.equal(anchorAt(r.anchors, "f.txt", "RIGHT", 2)?.text, "b");
});

test("超大文件: 写一行中文说明代替逐行内容, 不出锚点, 其他文件照常", () => {
  const n = CR_DIFF_FILE_MAX_LINES + 1;
  const body = Array.from({ length: n }, (_, i) => `+line ${i}`).join("\n");
  const r = render(`diff --git a/big.json b/big.json
new file mode 100644
--- /dev/null
+++ b/big.json
@@ -0,0 +1,${n} @@
${body}
${MODIFIED}`);
  const lines = r.text.split("\n");
  assert.equal(lines[0], `Adding big.json (+${n} -0)`);
  assert.match(lines[1]!, new RegExp(`${n} 行`));
  assert.equal(lines[2], "");
  assert.equal(r.files[0]?.shown, "summarized");
  assert.ok(r.anchors.every((a) => a.path === "src/a.ts"));
  assert.equal(r.anchors.length, 8);
});

test("带空格和转义的中文路径照样认出来", () => {
  const r = render(`diff --git "a/docs/\\350\\256\\276\\350\\256\\241 v2.md" "b/docs/\\350\\256\\276\\350\\256\\241 v2.md"
index 1..2 100644
--- "a/docs/\\350\\256\\276\\350\\256\\241 v2.md"
+++ "b/docs/\\350\\256\\276\\350\\256\\241 v2.md"
@@ -1 +1 @@
-旧
+新
`);
  assert.equal(r.files[0]?.path, "docs/设计 v2.md");
});

for (const n of [2103, 2108, 2114]) {
  test(`真 PR #${n} 快照: 渲染稳定, 行数与原 diff 的增删行一致, 每个锚点都在文本里`, () => {
    const raw = readFileSync(new URL(`pr-${n}.diff`, FX), "utf8");
    const r = render(raw);
    const snap = new URL(`pr-${n}.numbered.txt`, FX);
    if (process.env.UPDATE_FIXTURES === "1") writeFileSync(snap, `${r.text}\n`);
    assert.equal(`${r.text}\n`, readFileSync(snap, "utf8"));
    const rawLines = raw.split("\n");
    assert.equal(r.files.reduce((s, f) => s + f.added, 0), rawLines.filter((l) => l.startsWith("+") && !l.startsWith("+++ ")).length);
    assert.equal(r.files.reduce((s, f) => s + f.removed, 0), rawLines.filter((l) => l.startsWith("-") && !l.startsWith("--- ")).length);
    assert.equal(r.files.length, rawLines.filter((l) => l.startsWith("diff --git ")).length);
    const text = new Set(r.text.split("\n"));
    for (const a of r.anchors) {
      const mark = a.kind === "add" ? "+" : a.kind === "ctx" ? "|" : "-";
      const num = a.side === "LEFT" ? "...." : String(a.line).padStart(4);
      assert.ok(text.has(`${num} ${mark} ${a.text}`), `${a.path} ${a.side} ${a.line}`);
    }
  });
}

// dev 模拟探针的改动范围与 PR 信息 (只在 ?agmock 下加载): git/changes, git/prinfo; 建过 PR 后 prinfo 带上它
import type { AgGitChanges, AgGitPrInfo } from "@hx-aioa/protocol";

const PR_URL = "https://github.com/HengXin666/HX-AIOA/pull/999";
const BASE = "origin/main";
let made = false;

const NET = [
  "diff --git a/client/android/Net.kt b/client/android/Net.kt",
  "--- a/client/android/Net.kt",
  "+++ b/client/android/Net.kt",
  "@@ -10,3 +10,4 @@ fun upload()",
  " val body = file.asRequestBody(type)",
  "-client.newCall(req).execute()",
  "+val counted = CountingBody(body) { onProgress(it) }",
  "+client.newCall(req.withBody(counted)).execute()",
  " return ok",
];
const SERVICE = [
  "diff --git a/client/android/TransferService.kt b/client/android/TransferService.kt",
  "--- a/client/android/TransferService.kt",
  "+++ b/client/android/TransferService.kt",
  "@@ -22,4 +22,6 @@ class TransferService : Service() {",
  "   override fun onStartCommand(i: Intent?, f: Int, id: Int): Int {",
  "-    startForeground(ID, note())",
  "+    // 切后台也继续传",
  "+    startForeground(ID, note(), FOREGROUND_SERVICE_TYPE_DATA_SYNC)",
  "+    uploads.resume()",
  "     return START_STICKY",
];
const COUNTING = ["diff --git a/client/android/CountingBody.kt b/client/android/CountingBody.kt", "new file mode 100644", "--- /dev/null", "+++ b/client/android/CountingBody.kt", "@@ -0,0 +1,4 @@", "+class CountingBody(", "+  private val inner: RequestBody,", "+  private val onProgress: (Long) -> Unit,", "+) : RequestBody()"];
// 本分支已提交的部分: 文档与测试
const DOC = ["diff --git a/docs/upload.md b/docs/upload.md", "--- a/docs/upload.md", "+++ b/docs/upload.md", "@@ -1,2 +1,3 @@", " # 上传", "-整文件一次传完。", "+分块上传, 带实时进度。", "+切到后台由前台服务继续。"];
const TEST = ["diff --git a/client/android/test/CountingBodyTest.kt b/client/android/test/CountingBodyTest.kt", "new file mode 100644", "--- /dev/null", "+++ b/client/android/test/CountingBodyTest.kt", "@@ -0,0 +1,2 @@", "+@Test fun counts() {", "+}"];
// 只差空白的改动: 忽略空白时不出现
const SPACE = ["diff --git a/README.md b/README.md", "--- a/README.md", "+++ b/README.md", "@@ -3,1 +3,1 @@", "-个人用的随处可用对话入口。", "+个人用的随处可用对话入口。  "];

export function mockChanges(p: Record<string, unknown>): AgGitChanges {
  const branch = p.scope === "branch";
  const parts = [NET, SERVICE, COUNTING, ...(p.ignoreWhitespace ? [] : [SPACE]), ...(branch ? [DOC, TEST] : [])];
  return { diff: parts.map((x) => x.join("\n")).join("\n"), scope: branch ? "branch" : "unstaged", ...(branch ? { base: BASE } : {}) };
}

export function mockPrInfo(): AgGitPrInfo {
  return {
    branch: "oa_3",
    base: BASE,
    commits: [
      { sha: "3f9c2a1", subject: "上传文档写分块与后台" },
      { sha: "8b41d07", subject: "加 CountingBody 测试" },
    ],
    gh: true,
    pr: made ? { number: 999, url: PR_URL, state: "OPEN", title: "安卓头像上传加实时进度", draft: false, base: "main" } : null,
  };
}

/** 模拟 gh pr create: 之后 prinfo 带上这个 PR */
export function mockPrMade(): { url: string; existing: boolean } {
  const existing = made;
  made = true;
  return { url: PR_URL, existing };
}

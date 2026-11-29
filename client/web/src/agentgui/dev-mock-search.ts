// dev 模拟探针的 fs/files 与 fs/search: 一份假文件列表, 在假文件内容里按查询做简单搜索
import type { AgSearchMatch, AgSearchResult } from "./search";

const FILES = [
  "README.md",
  "AGENTS.md",
  "package.json",
  "client/android/AvatarUploads.kt",
  "client/android/CountingBody.kt",
  "client/android/Net.kt",
  "client/android/TransferService.kt",
  "client/web/src/agentgui/conn.ts",
  "client/web/src/agentgui/reduce.ts",
  "client/web/src/agentgui/search.ts",
  "client/web/src/ui/agent/gui/Composer.tsx",
  "client/web/src/ui/agent/gui/RightPane.tsx",
  "client/web/src/ui/agent/gui/Session.tsx",
  "docs/design/agent-gui-t3code-features.md",
  "protocol/src/v1/agent-gui.ts",
  "tools/probe-agent-api.mjs",
  "tools/probe-agent-search.mjs",
];

const BODY: Record<string, string> = {
  "client/android/Net.kt": ["package hx.aioa", "", "object Net {", "  fun upload(file: File, type: MediaType, onProgress: (Long) -> Unit): Boolean {", "    val body = file.asRequestBody(type)", "    val counted = CountingBody(body) { onProgress(it) }", "    client.newCall(req.withBody(counted)).execute()", "    return ok", "  }", "}"].join("\n"),
  "client/android/CountingBody.kt": ["package hx.aioa", "", "// 计数请求体: 写出时回调已发字节数", "class CountingBody(private val body: RequestBody, private val onProgress: (Long) -> Unit) : RequestBody() {", "  override fun contentType() = body.contentType()", "  override fun contentLength() = body.contentLength()", "}"].join("\n"),
  "client/android/AvatarUploads.kt": Array.from({ length: 140 }, (_, i) => (i === 119 ? "    val body = file.asRequestBody(type) // 上传头像" : `  // 第 ${i + 1} 行`)).join("\n"),
  "client/android/TransferService.kt": ["package hx.aioa", "", "// 前台服务: 切到后台也继续上传", "class TransferService : Service() {", "  fun onProgress(sent: Long) = notify(sent)", "}"].join("\n"),
};

export function mockFiles(): { files: string[]; truncated: boolean; source: string } {
  return { files: FILES, truncated: false, source: "git" };
}

// 有假内容的文件返回它, 其余交给原来的 fs/read 模拟
export function mockRead(path: unknown): { text: string; truncated: boolean } | undefined {
  const t = BODY[String(path)];
  return t === undefined ? undefined : { text: t, truncated: false };
}

export function mockSearch(p: Record<string, unknown>): AgSearchResult {
  const q = String(p.q ?? "");
  if (!q.trim()) throw new Error("搜索内容不能为空");
  let re: RegExp;
  try {
    re = new RegExp(p.regex === true ? q : q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), p.case === true ? "" : "i");
  } catch (e) {
    throw new Error(`正则写法有误: ${(e as Error).message}`);
  }
  const matches: AgSearchMatch[] = [];
  for (const [path, body] of Object.entries(BODY))
    body.split("\n").forEach((text, i) => {
      const m = re.exec(text);
      if (m) matches.push({ path, line: i + 1, col: m.index + 1, text });
    });
  return { matches, truncated: false, engine: "rg" };
}

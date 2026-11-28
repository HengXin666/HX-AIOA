// dev 模拟探针的 git 写操作与终端 (只在 ?agmock 下加载): 终端回显输入, 回车后假装执行
const enc = new TextEncoder();
const b64 = (s: string) => btoa(String.fromCharCode(...enc.encode(s)));
const PROMPT = "\x1b[32mhx@mock-pc\x1b[0m:\x1b[34m~/code/HX-AIOA\x1b[0m$ ";
const BRANCHES = [
  { name: "oa_3", current: true, remote: false, upstream: "origin/oa_3", at: 1 },
  { name: "main", current: false, remote: false, upstream: "origin/main", at: 0 },
  { name: "origin/main", current: false, remote: true, at: 0 },
];
const opt = (id: string, category: string, currentValue: string, values: [string, string][]) => ({ id, name: id, category, type: "select", currentValue, options: values.map(([value, name]) => ({ value, name })) });
// 与真 Agent session/new 回包同形 (configOptions: 模型, 推理强度, 权限模式)
const MOCK_OPTS = {
  configOptions: [
    opt("model", "model", "gpt-5.5", [["gpt-5.5", "GPT-5.5"], ["gpt-5.5-mini", "GPT-5.5 mini"], ["o5", "o5"]]),
    opt("reasoning_effort", "thought_level", "high", [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["xhigh", "Xhigh"]]),
    opt("mode", "mode", "workspace-write", [["read-only", "只读"], ["workspace-write", "工作区可写"], ["agent-full-access", "完全访问"]]),
  ],
  at: 0,
};
const lines = new Map<string, string>();
let n = 0;

function reply(cmd: string): string {
  if (cmd === "git status") return "位于分支 oa_3\n您的分支领先 'origin/oa_3' 共 1 个提交。\n";
  if (cmd === "pwd") return "/home/hx/code/HX-AIOA\n";
  if (cmd.startsWith("echo ")) return `${cmd.slice(5)}\n`;
  return cmd ? `${cmd.split(" ")[0]}: 模拟终端只认 git status / pwd / echo\n` : "";
}

/** 处理 git / 终端的 hx; 不是这类方法返回 undefined; 出错抛异常 */
export function mockShell(m: string, p: Record<string, unknown>, emit: (f: unknown) => void): unknown {
  const term = (tid: string, s: string) => emit({ t: "term", tid, d: b64(s) });
  switch (m) {
    case "agent/options":
      return MOCK_OPTS;
    case "dirs/list": {
      const path = String(p.path ?? "~").replace(/^~/, "/home/hx") || "/home/hx";
      return { path, home: "/home/hx", parent: path === "/" ? undefined : path.replace(/\/[^/]+$/, "") || "/", dirs: ["code", "docs", "notes", ".config"], git: path.endsWith("HX-AIOA") };
    }
    case "git/branches":
      return { current: "oa_3", branches: BRANCHES };
    case "git/checkout":
      return { current: String(p.branch), branches: BRANCHES };
    case "git/commit":
      if (!String(p.message ?? "").trim()) throw new Error("提交说明不能为空");
      return { sha: "3fd2a91c0b7e4d5f6a8b9c0d1e2f3a4b5c6d7e8f", subject: String(p.message).split("\n")[0] };
    case "git/push":
      return { branch: "oa_3", upstream: "origin/oa_3", log: "" };
    case "git/pull":
      return { log: "Already up to date." };
    case "git/pr":
      return { url: "https://github.com/HengXin666/HX-AIOA/pull/999", existing: false };
    case "editor/open":
      return { editor: "code" };
    case "term/open": {
      const tid = `t${++n}`;
      lines.set(tid, "");
      setTimeout(() => term(tid, `模拟终端 (${String(p.cols)}x${String(p.rows)})\r\n${PROMPT}`), 50);
      return { tid };
    }
    case "term/write": {
      const tid = String(p.tid);
      const s = new TextDecoder().decode(Uint8Array.from(atob(String(p.d)), (c) => c.charCodeAt(0)));
      for (const ch of s) {
        if (ch === "\r") {
          const out = reply((lines.get(tid) ?? "").trim());
          lines.set(tid, "");
          term(tid, `\r\n${out.replace(/\n/g, "\r\n")}${PROMPT}`);
        } else if (ch === "\x7f") {
          lines.set(tid, (lines.get(tid) ?? "").slice(0, -1));
          term(tid, "\b \b");
        } else {
          lines.set(tid, (lines.get(tid) ?? "") + ch);
          term(tid, ch);
        }
      }
      return {};
    }
    case "term/resize":
      return {};
    case "term/close":
      lines.delete(String(p.tid));
      return {};
  }
  return undefined;
}

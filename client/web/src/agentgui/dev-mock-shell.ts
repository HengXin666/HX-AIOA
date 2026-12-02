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

// 敲进来的字节: 回显, 回车后假装执行
function typed(tid: string, d: string, out: (s: string) => void): void {
  const s = new TextDecoder().decode(Uint8Array.from(atob(d), (c) => c.charCodeAt(0)));
  for (const ch of s) {
    if (ch === "\r") {
      const r = reply((lines.get(tid) ?? "").trim());
      lines.set(tid, "");
      out(`\r\n${r.replace(/\n/g, "\r\n")}${PROMPT}`);
    } else if (ch === "\x7f") {
      lines.set(tid, (lines.get(tid) ?? "").slice(0, -1));
      out("\b \b");
    } else {
      lines.set(tid, (lines.get(tid) ?? "") + ch);
      out(ch);
    }
  }
}

// 新协议 term_frame (同真探针 probe-agent-term.mjs): 输出带序号进缓冲, 脱离后凭凭证接回并补发
const bufs = new Map<string, { text: string; resume: string; prev?: string; on: boolean }>();
// 终端用 canvas 画, 页面里读不到字: 浏览器测试从这里读模拟终端的全部输出
(globalThis as { __agMockTerm?: () => string }).__agMockTerm = () => [...bufs.values()].map((b) => b.text).join("\n");

export function mockTermFrame(f: Record<string, unknown>, emit: (f: unknown) => void): void {
  const sid = String(f.sid);
  const send = (x: Record<string, unknown>) => emit({ t: "term_frame", f: { sid, ...x } });
  const b = bufs.get(sid);
  const out = (s: string) => {
    const t = bufs.get(sid);
    if (!t) return;
    const seq = enc.encode(t.text).length;
    t.text += s;
    if (t.on) send({ t: "term", d: b64(s), seq });
  };
  switch (f.t) {
    case "term_open":
      bufs.set(sid, { text: "", resume: `r${++n}`, on: true });
      lines.set(sid, "");
      send({ t: "term_ready", resume: bufs.get(sid)!.resume, from: 0 });
      return void setTimeout(() => out(`模拟终端 (${String(f.cols)}x${String(f.rows)}, 断线可接回)\r\n${PROMPT}`), 50);
    case "term_attach": {
      // 同真探针: 也认上一张 (接回的回包可能丢了)
      if (!b || (b.resume !== f.resume && b.prev !== f.resume)) return send({ t: "term_close", reason: "会话已结束或凭证无效" });
      if (b.resume === f.resume) b.prev = b.resume;
      b.resume = `r${++n}`;
      b.on = true;
      const all = enc.encode(b.text);
      const from = Math.min(Number(f.from) || 0, all.length);
      send({ t: "term_ready", resume: b.resume, from });
      if (from < all.length) send({ t: "term", d: btoa(String.fromCharCode(...all.subarray(from))), seq: from });
      return;
    }
    case "term":
      return b?.on ? typed(sid, String(f.d), out) : undefined;
    case "term_detach":
      if (b) b.on = false;
      return;
    case "term_close":
      bufs.delete(sid);
      lines.delete(sid);
  }
}

// 与 dev-mock.ts 的 CWD 同一个目录, worktree 会话才归到同一个项目
const MOCK_REPO = "~/code/HX-AIOA";
const MOCK_PKG = ["dev", "build", "test", "typecheck"].map((n) => ({ name: n, cmd: `npm run ${n}` }));
let mockScripts: unknown[] = [];
/** 模拟 worktree 模式建会话: cwd 换到 worktree 目录, 新分支 aioa/<sid> */
export function mockWorktree(sid: string, w: Record<string, unknown>) {
  const branch = String(w.branch || `aioa/${sid}`);
  const path = `/home/hx/.hx-aioa/agent/worktrees/HX-AIOA-1a2b3c/${branch.replace(/\//g, "-")}`;
  return { cwd: path, branch, worktree: { path, branch, base: String(w.base || "oa_3"), repo: MOCK_REPO } };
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
    case "worktree/bases":
      if (!/HX-AIOA/.test(String(p.cwd ?? ""))) throw new Error("这个目录不在 git 仓库里, 不能开 worktree");
      return { repo: MOCK_REPO, current: "oa_3", branches: BRANCHES };
    case "worktree/remove":
      return { removed: true };
    // worktree 清理: 一个可清, 一个有改动
    case "worktree/sweep":
      return { list: [{ sid: "wt1", title: "加个开关", branch: "aioa/s16", base: "origin/main", clean: true, reason: "", ...(p.now ? { removed: true } : {}) }, { sid: "wt2", title: "改登录页", branch: "aioa/s17", base: "origin/main", clean: false, reason: "有没提交的改动" }] };
    // 预览: 两个假端口, 凭证固定
    case "preview/ports":
      return { ports: [5173, 3000, 8080] };
    case "preview/open":
      return { token: "mocktoken", path: `/pv/mock-${String(p.port)}/` };
    // 主机负载: ?agload 时模拟吃紧 (左栏出提醒)
    case "host/load":
      return /[?&]agload\b/.test(location.search) ? { cpu: 0.97, load1: 15.6, cpus: 16, mem: 0.95, memTotal: 32 << 30 } : { cpu: 0.2, load1: 1.1, cpus: 16, mem: 0.5, memTotal: 32 << 30 };
    // 项目脚本: 存在模拟里 (刷新就没了)
    case "scripts/save":
      mockScripts = (p.scripts as typeof mockScripts) ?? [];
      return { project: MOCK_REPO, scripts: mockScripts, pkg: MOCK_PKG };
    case "scripts/list":
      return { project: MOCK_REPO, scripts: mockScripts, pkg: MOCK_PKG };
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
    case "term/write":
      typed(String(p.tid), String(p.d), (s) => term(String(p.tid), s));
      return {};
    case "term/resize":
      return {};
    case "term/close":
      lines.delete(String(p.tid));
      return {};
  }
  return undefined;
}

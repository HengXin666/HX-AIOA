// 模拟 PR (右栏 PR 页): 三个 PR, 详情带检查 / 评审 / 文件; 合并 / 评审 / 签出只改内存
type MockPr = { number: number; title: string; author: string; head: string; base: string; state: string; draft: boolean; updated: number; url: string; review: string; checks: { pass: number; fail: number; pending: number; skip: number }; adds: number; dels: number };
const URL = "https://github.com/HengXin666/HX-AIOA/pull/";
const now = Date.now();
const MIN = 60_000;
const prs: MockPr[] = [
  { number: 212, title: "feat(agent-gui): 安卓头像上传进度", author: "oa_3", head: "oa_3", base: "main", state: "OPEN", draft: false, updated: now - 12 * MIN, url: `${URL}212`, review: "REVIEW_REQUIRED", checks: { pass: 4, fail: 0, pending: 1, skip: 0 }, adds: 123, dels: 7 },
  { number: 209, title: "fix(probe): Windows 终端编码", author: "oa_4", head: "oa_4", base: "main", state: "OPEN", draft: true, updated: now - 90 * MIN, url: `${URL}209`, review: "", checks: { pass: 2, fail: 1, pending: 0, skip: 1 }, adds: 40, dels: 12 },
  { number: 201, title: "docs: 探针兼容性流水线", author: "hx", head: "docs-compat", base: "main", state: "MERGED", draft: false, updated: now - 26 * 60 * MIN, url: `${URL}201`, review: "APPROVED", checks: { pass: 5, fail: 0, pending: 0, skip: 0 }, adds: 60, dels: 2 },
];
const find = (n: unknown) => {
  const pr = prs.find((x) => x.number === Number(n));
  if (!pr) throw new Error("没有这个 PR");
  return pr;
};
const runs = (pr: MockPr) => [
  ...Array.from({ length: pr.checks.pass }, (_, i) => ({ name: `ci / test-${i + 1}`, state: "SUCCESS", url: `${pr.url}/checks` })),
  ...Array.from({ length: pr.checks.fail }, () => ({ name: "android / build", state: "FAILURE", url: `${pr.url}/checks` })),
  ...Array.from({ length: pr.checks.pending }, () => ({ name: "deploy / preview", state: "IN_PROGRESS", url: "" })),
  ...Array.from({ length: pr.checks.skip }, () => ({ name: "release", state: "SKIPPED", url: "" })),
];
const reviews: Record<number, { author: string; state: string; body: string; at: number }[]> = { 212: [], 209: [], 201: [{ author: "hx", state: "APPROVED", body: "可以", at: now - 27 * 60 * MIN }] };

export function mockPr(m: string, p: Record<string, unknown>): unknown {
  switch (m) {
    case "pr/list": {
      const st = String(p.state ?? "open").toUpperCase();
      const q = String(p.search ?? "").toLowerCase();
      return { list: prs.filter((x) => (st === "ALL" || x.state === st) && (!q || `${x.title} ${x.author} ${x.head}`.toLowerCase().includes(q))) };
    }
    case "pr/view": {
      const pr = find(p.number);
      return { ...pr, body: "## 改了什么\n- 计数请求体\n- 前台服务\n\n## 怎么测\n跑单测", mergeable: "MERGEABLE", mergeState: "CLEAN", runs: runs(pr), reviews: reviews[pr.number] ?? [], comments: [{ author: "oa_5", body: "Net.kt 那里要不要加超时?", at: now - 30 * MIN }], files: [{ path: "client/android/Net.kt", add: 18, del: 2 }, { path: "client/android/CountingBody.kt", add: 64, del: 0 }], commits: 3 };
    }
    case "pr/merge":
      find(p.number).state = "MERGED";
      return { log: "merged" };
    case "pr/ready":
      find(p.number).draft = false;
      return {};
    case "pr/review": {
      const pr = find(p.number);
      const state = { approve: "APPROVED", comment: "COMMENTED", request_changes: "CHANGES_REQUESTED" }[String(p.event)] ?? "COMMENTED";
      (reviews[pr.number] ??= []).push({ author: "hx", state, body: String(p.body ?? ""), at: Date.now() });
      if (state !== "COMMENTED") pr.review = state;
      return {};
    }
    case "pr/checkout":
      return { current: find(p.number).head, branches: [] };
    default:
      return undefined;
  }
}

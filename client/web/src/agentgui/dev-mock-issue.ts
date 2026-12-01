// 模拟 Issue (Issue 页): 六个 issue, 标签带颜色, 详情带评论; 改状态 / 标签 / 指派 / 评论 / 新建只改内存
import type { IssueComment, IssueLabel, IssueRow } from "./issue";

const URL = "https://github.com/HengXin666/HX-AIOA/issues/";
const now = Date.now();
const MIN = 60_000;
const HOUR = 60 * MIN;
const LABELS: IssueLabel[] = [
  { name: "bug", color: "d73a4a", desc: "出错了" },
  { name: "enhancement", color: "a2eeef", desc: "新功能或改进" },
  { name: "agent-gui", color: "7057ff", desc: "Agent 工作台" },
  { name: "android", color: "3ddc84", desc: "安卓端" },
  { name: "probe", color: "fbca04", desc: "主机探针" },
  { name: "docs", color: "0075ca", desc: "文档" },
];
const PEOPLE = ["hx", "oa_3", "oa_4", "oa_5"];
const lb = (...n: string[]) => LABELS.filter((l) => n.includes(l.name));
const row = (number: number, title: string, author: string, labels: IssueLabel[], ago: number, extra: Partial<IssueRow> = {}): IssueRow => ({ number, title, author, open: true, reason: "", labels, assignees: [], comments: 0, updated: now - ago, created: now - ago - 3 * HOUR, url: `${URL}${number}`, ...extra });
const issues: IssueRow[] = [
  row(221, "Agent GUI: Issue 页与工作流页, 对标 t3code", "hx", lb("agent-gui", "enhancement"), 8 * MIN, { assignees: ["oa_3"], comments: 1 }),
  row(219, "组件库: 应用内一页看全 AIOA Kit 元素", "hx", lb("enhancement", "docs"), 5 * HOUR),
  row(214, "安卓: 切后台后头像上传中断", "oa_5", lb("bug", "android"), 26 * HOUR, { comments: 3, assignees: ["oa_5", "hx"] }),
  row(208, "探针: Windows 终端中文乱码", "oa_4", lb("bug", "probe"), 2 * 24 * HOUR, { open: false, reason: "completed", comments: 2 }),
  row(203, "设置页加一个 \"减少动态效果\" 开关", "hx", lb("enhancement"), 4 * 24 * HOUR, { open: false, reason: "not_planned" }),
  row(199, "文档: 探针安装命令校验 sha256", "oa_3", lb("docs", "probe"), 6 * 24 * HOUR, { assignees: ["oa_3"] }),
];
const bodies: Record<number, string> = {
  221: "## 背景\n功能表第 7, 8 行一直是未做。\n\n## 要做\n- [x] Issue 页\n- [ ] 工作流页\n\n```ts\nissueHx(cwd, \"issue/list\", { state: \"open\" })\n```",
  214: "切到后台 30 秒左右上传就停了, 回到前台也不续传。\n\n复现: 选一张 8 MB 的图, 立刻锁屏。",
};
const threads: Record<number, IssueComment[]> = {
  221: [{ author: "oa_3", body: "先做 Issue 页, 工作流随后。", at: now - 8 * MIN }],
  214: [
    { author: "hx", body: "前台服务没起来?", at: now - 25 * HOUR },
    { author: "oa_5", body: "是, Android 14 要声明 `dataSync` 类型。", at: now - 24 * HOUR },
  ],
};
const find = (n: unknown) => {
  const i = issues.find((x) => x.number === Number(n));
  if (!i) throw new Error("没有这个 issue");
  return i;
};
const touch = (i: IssueRow) => void (i.updated = Date.now());
const ME = "hx";

export function mockIssue(m: string, p: Record<string, unknown>): unknown {
  switch (m) {
    case "issue/repo":
      return { repo: "HengXin666/HX-AIOA", url: "https://github.com/HengXin666/HX-AIOA", enabled: true };
    case "issue/list": {
      const st = String(p.state ?? "open");
      const labels = (p.labels as string[] | undefined) ?? [];
      const q = String(p.search ?? "").toLowerCase();
      const inv = String(p.involve ?? "all");
      const mine = (i: IssueRow) => (inv === "assigned" ? i.assignees.includes(ME) : inv === "authored" ? i.author === ME : inv === "mentioned" ? (threads[i.number] ?? []).some((c) => c.body.includes(`@${ME}`)) : true);
      const key = p.sort === "created" ? "created" : "updated";
      const list = issues
        .filter((i) => (st === "all" || i.open === (st === "open")) && labels.every((l) => i.labels.some((x) => x.name === l)) && mine(i) && (!q || `${i.title} ${i.author}`.toLowerCase().includes(q)))
        .sort((a, b) => b[key] - a[key]);
      return { list };
    }
    case "issue/view": {
      const i = find(p.number);
      return { ...i, body: bodies[i.number] ?? "", milestone: i.number > 210 ? "v2" : "", thread: threads[i.number] ?? [] };
    }
    case "issue/comment": {
      const i = find(p.number);
      (threads[i.number] ??= []).push({ author: ME, body: String(p.body ?? ""), at: Date.now() });
      i.comments++;
      touch(i);
      return {};
    }
    case "issue/state": {
      const i = find(p.number);
      i.open = Boolean(p.open);
      i.reason = i.open ? "" : p.reason === "not_planned" ? "not_planned" : "completed";
      touch(i);
      return {};
    }
    case "issue/edit": {
      const i = find(p.number);
      if (typeof p.title === "string" && p.title.trim()) i.title = p.title.trim();
      const add = (p.addLabels as string[] | undefined) ?? [];
      const rm = (p.removeLabels as string[] | undefined) ?? [];
      i.labels = [...i.labels.filter((l) => !rm.includes(l.name)), ...lb(...add).filter((l) => !i.labels.some((x) => x.name === l.name))];
      const addA = (p.addAssignees as string[] | undefined) ?? [];
      const rmA = (p.removeAssignees as string[] | undefined) ?? [];
      i.assignees = [...i.assignees.filter((a) => !rmA.includes(a)), ...addA.filter((a) => !i.assignees.includes(a))];
      touch(i);
      return {};
    }
    case "issue/create": {
      const number = Math.max(...issues.map((i) => i.number)) + 1;
      issues.unshift(row(number, String(p.title ?? ""), ME, [], 0));
      bodies[number] = String(p.body ?? "");
      return { url: `${URL}${number}`, number };
    }
    case "issue/labels":
      return { labels: LABELS };
    case "issue/people":
      return { people: PEOPLE };
    default:
      return undefined;
  }
}

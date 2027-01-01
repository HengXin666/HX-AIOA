import type { GithubActivityItem, GithubActivityKind, GithubActivityStats } from "@hx-aioa/protocol";
import { s } from "../adapters/types";
import { GITHUB_WEB } from "../constants";
import { type Obj, num, obj } from "./map";

const KEEP_MS = 30 * 24 * 3600_000;
type Row = { body: string };
// 部分索引的条件, 查询要原样同一条件才能用上它
const PUSH_ONLY = "json_extract(body, '$.kind') = 'push'";

const tsOf = (raw: unknown) => Date.parse(s(raw)) || 0;

const ACTIONS: Record<string, string> = { opened: "打开", closed: "关闭", merged: "合并", reopened: "重新打开", created: "创建", published: "发布", edited: "编辑" };
const verb = (a: string) => ACTIONS[a] ?? a;
const join = (...parts: string[]) => parts.filter(Boolean).join(" ");

// GitHub 用户事件 → 一行动态; 2025 年起事件载荷精简 (推送不带提交, PR 不带标题), 缺的字段用分支与编号补
export function activityOf(e: Obj): GithubActivityItem | null {
  const id = s(e.id);
  const repo = s(obj(e.repo).name);
  if (!id || !repo) return null;
  const p = obj(e.payload);
  const repoUrl = `${GITHUB_WEB}/${repo}`;
  const base = { id, ts: tsOf(e.created_at), repo };
  const item = (kind: GithubActivityKind, title: string, url = repoUrl, extra: Partial<GithubActivityItem> = {}): GithubActivityItem => ({ ...base, kind, title, url, ...extra });
  const pr = obj(p.pull_request);
  const issue = obj(p.issue);
  const prNo = num(p.number) ?? num(pr.number);
  const prUrl = s(pr.html_url) || (prNo ? `${repoUrl}/pull/${prNo}` : repoUrl);
  const prRefs = s(obj(pr.head).ref) && s(obj(pr.base).ref) ? `(${s(obj(pr.head).ref)} → ${s(obj(pr.base).ref)})` : "";
  switch (s(e.type)) {
    case "PushEvent": {
      const branch = s(p.ref).replace(/^refs\/heads\//, "");
      const commits = num(p.size) ?? (Array.isArray(p.commits) ? p.commits.length : undefined);
      const head = s(p.head);
      const before = s(p.before);
      const last = obj(Array.isArray(p.commits) ? p.commits.at(-1) : undefined);
      const msg = s(last.message).split("\n")[0] ?? "";
      const title = `推送到 ${branch}${commits ? ` (${commits} 个提交)` : ""}${msg ? `: ${msg}` : ""}`;
      const url = before && head ? `${repoUrl}/compare/${before.slice(0, 12)}...${head.slice(0, 12)}` : head ? `${repoUrl}/commit/${head}` : repoUrl;
      return item("push", title, url, commits ? { commits } : {});
    }
    case "PullRequestEvent": {
      const action = s(p.action) === "closed" && pr.merged === true ? "merged" : s(p.action);
      return item("pr", join(verb(action), `PR #${prNo ?? ""}`, s(pr.title) || prRefs), prUrl, action ? { action } : {});
    }
    case "PullRequestReviewEvent":
      return item("review", join("评审", `PR #${prNo ?? ""}`, s(pr.title)), s(obj(p.review).html_url) || prUrl);
    case "PullRequestReviewCommentEvent":
    case "IssueCommentEvent":
    case "CommitCommentEvent": {
      const c = obj(p.comment);
      const target = num(issue.number) ?? prNo;
      return item("comment", join("评论", target ? `#${target}` : "", s(issue.title) || s(pr.title)), s(c.html_url) || repoUrl);
    }
    case "IssuesEvent": {
      const n = num(issue.number) ?? num(p.number);
      const action = s(p.action);
      return item("issue", join(verb(action), `Issue #${n ?? ""}`, s(issue.title)), s(issue.html_url) || (n ? `${repoUrl}/issues/${n}` : repoUrl), action ? { action } : {});
    }
    case "CreateEvent":
      return item("create", join("创建", s(p.ref_type), s(p.ref)), repoUrl);
    case "DeleteEvent":
      return item("delete", join("删除", s(p.ref_type), s(p.ref)), repoUrl);
    case "ReleaseEvent": {
      const r = obj(p.release);
      return item("release", `发布 ${s(r.tag_name) || s(r.name)}`, s(r.html_url) || repoUrl);
    }
    case "WatchEvent":
      return item("star", "加星", repoUrl);
    case "ForkEvent":
      return item("fork", "Fork", s(obj(p.forkee).html_url) || repoUrl);
    default:
      return item("other", s(e.type).replace(/Event$/, ""), repoUrl);
  }
}

export function statsOf(items: GithubActivityItem[]): GithubActivityStats {
  const repos = new Set<string>();
  const st: GithubActivityStats = { pushes: 0, commits: 0, prs: 0, issues: 0, comments: 0, repos: 0 };
  for (const i of items) {
    repos.add(i.repo);
    if (i.kind === "push") {
      st.pushes += 1;
      st.commits += i.commits ?? 0;
    } else if (i.kind === "pr" || i.kind === "review") st.prs += 1;
    else if (i.kind === "issue") st.issues += 1;
    else if (i.kind === "comment") st.comments += 1;
  }
  st.repos = repos.size;
  return st;
}


/** 动态表与索引; sfx 是账号后缀 (#200, 主人为空)。 */
export function activitySchema(sql: SqlStorage, sfx = ""): void {
  const t = `gh_activity${sfx}`;
  sql.exec(`CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, body TEXT NOT NULL)`);
  sql.exec(`CREATE INDEX IF NOT EXISTS gh_activity_ts${sfx} ON ${t} (ts)`);
  // 只含推送的部分索引 (#1574): 热力图只要推送, 按 ts 扫会把窗口内全部动态读一遍
  sql.exec(`CREATE INDEX IF NOT EXISTS gh_activity_push${sfx} ON ${t} (ts) WHERE ${PUSH_ONLY}`);
}

// 一行一个事件, 按 id 去重, 内容没变的不重写
export class ActivityStore {
  // sfx: 账号后缀 (#200, 主人为空)
  // 表由 githubSchema 在 Hub 的 init (或账号第一次用 GitHub 时) 建好 (#1751), 构造不碰表结构
  constructor(
    private readonly sql: SqlStorage,
    private readonly sfx = "",
  ) {}

  /**
   * 一次拉到的动态: 一条语句读回这批 id 已存的内容, 只写新增和变了的 (#1388); 早于保留期的不插 (插了也会被删)。
   * 过期删除不在这里做, 归每天的 cron (prune)。返回写了几条。
   */
  add(items: GithubActivityItem[], now = Date.now()): number {
    const keep = items.filter((i) => i.ts >= now - KEEP_MS);
    if (!keep.length) return 0;
    const t = this.tb("gh_activity");
    const ids = JSON.stringify(keep.map((i) => i.id));
    const old = new Map(this.sql.exec<{ id: string; body: string }>(`SELECT id, body FROM ${t} WHERE id IN (SELECT value FROM json_each(?))`, ids).toArray().map((r) => [r.id, r.body]));
    let n = 0;
    for (const i of keep) {
      const body = JSON.stringify(i);
      if (old.get(i.id) === body) continue;
      // 改过的旧动态挪到最大 rowid 之后 (#1544): 热力图按 rowid 水位只重扫有新动态的那几天; 新的照旧插 (rowid 本来就是最大加一)
      if (old.has(i.id)) this.sql.exec(`UPDATE ${t} SET ts = ?, body = ?, rowid = (SELECT MAX(rowid) FROM ${t}) + 1 WHERE id = ?`, i.ts, body, i.id);
      else this.sql.exec(`INSERT INTO ${t} (id, ts, body) VALUES (?, ?, ?)`, i.id, i.ts, body);
      old.set(i.id, body);
      n += 1;
    }
    return n;
  }

  /** 全表最大 rowid (1 行读); 表空为 0。 */
  top(): number {
    return this.sql.exec<{ top: number | null }>(`SELECT MAX(rowid) AS top FROM ${this.tb("gh_activity")}`).one().top ?? 0;
  }

  /**
   * rowid 水位之后新写或改过的行里最早的 ts, 没有为 null; 只读这些行 (#1544)。
   * NOT INDEXED (#2598): 不加时 SQLite 对 MIN(ts) 走 gh_activity_ts 覆盖索引, 从最老的 ts 往上逐行判 rowid, 新行 ts 都在后面, 等于扫全表 (线上每天 9.6k 行); 加了仍按 rowid 范围查。
   */
  since(rid: number): number | null {
    return this.sql.exec<{ ts: number | null }>(`SELECT MIN(ts) AS ts FROM ${this.tb("gh_activity")} NOT INDEXED WHERE rowid > ?`, rid).one().ts;
  }

  /** 每天的 cron: 删掉超过保留期的动态, 返回删了几条。 */
  prune(now = Date.now()): number {
    return this.sql.exec(`DELETE FROM ${this.tb("gh_activity")} WHERE ts < ?`, now - KEEP_MS).rowsWritten;
  }

  private tb(name: string): string {
    return name + this.sfx;
  }

  clear(): number {
    return this.sql.exec(`DELETE FROM ${this.tb("gh_activity")}`).rowsWritten;
  }

  /** since 之后的推送 (热力图用), 不截条数。 */
  pushes(since: number, until = Number.MAX_SAFE_INTEGER): GithubActivityItem[] {
    return this.sql.exec<Row>(`SELECT body FROM ${this.tb("gh_activity")} INDEXED BY ${this.tb("gh_activity_push")} WHERE ts >= ? AND ts < ? AND ${PUSH_ONLY}`, since, until).toArray().map((r) => JSON.parse(r.body) as GithubActivityItem);
  }

  range(since: number, until: number): GithubActivityItem[] {
    return this.sql
      .exec<Row>(`SELECT body FROM ${this.tb("gh_activity")} WHERE ts >= ? AND ts < ? ORDER BY ts DESC LIMIT 500`, since, until)
      .toArray()
      .map((r) => JSON.parse(r.body) as GithubActivityItem);
  }
}

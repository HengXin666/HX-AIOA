import type {
  GithubCi,
  GithubIssue,
  GithubPr,
  GithubPush,
  GithubRepoDetail,
  GithubRepoSummary,
  GithubRun,
  GithubTimelineItem,
} from "@hx-aioa/protocol";
import { GITHUB_KEEP, GITHUB_WEB, KV_GITHUB_REPO_IDX } from "../constants";
import { activitySchema } from "./activity";
import type { Kv } from "./ns";

// 仓库行只存 webhook / 同步得到的元信息, openPrs 与 ci 读取时由子表算出
export type RepoMeta = {
  repo: string;
  url: string;
  description?: string;
  stars: number;
  openIssues: number;
  defaultBranch?: string;
  lastPush?: GithubPush;
  // 各分支最近一次推送, 最近的在前; 跟 lastPush 同一行写, 不加写入
  branches?: GithubPush[];
  fork?: boolean;
  parent?: string;
  updatedAt: number;
};

const PR = "gh_pr";
const ISSUE = "gh_issue";

type BodyRow = { body: string };
type Item = { number: number };
// 关注仓库目录 (一条 KV): 小写仓库名 → 原名与同步时间, 定时同步靠它列仓库与排先后, 不整表读 gh_repo
export type RepoIdx = Record<string, { repo: string; at: number }>;
// 同一仓库的同步时间变化不到这么久不落库 (内存照记): 轮转顺序容得下这点误差
const IDX_GAP_MS = 30 * 60_000;

export const repoKey = (repo: string) => repo.toLowerCase();

export function emptyMeta(repo: string, now: number): RepoMeta {
  return { repo, url: `${GITHUB_WEB}/${repo}`, stars: 0, openIssues: 0, updatedAt: now };
}

const RUN_TRIM_SLACK = 10;

export const GH_TABLES = ["gh_repo", PR, ISSUE, "gh_run", "gh_tl"];

/**
 * 一个账号的全部 GitHub 表与索引 (#1751): Hub 的 init 给主人与建过表的账号跑, 新账号第一次用 GitHub 时跑; 都是 IF NOT EXISTS,
 * 跑过的由 SchemaVer 跳过。新加索引只加在这里, 第一次建在唤醒的 init 里, 不落到请求上。
 */
export function githubSchema(sql: SqlStorage, sfx = ""): void {
  const tb = (n: string) => n + sfx;
  sql.exec(`CREATE TABLE IF NOT EXISTS ${tb("gh_repo")} (k TEXT PRIMARY KEY, body TEXT NOT NULL)`);
  sql.exec(`CREATE TABLE IF NOT EXISTS ${tb(PR)} (k TEXT NOT NULL, num INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (k, num))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS ${tb(ISSUE)} (k TEXT NOT NULL, num INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (k, num))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS ${tb("gh_run")} (k TEXT NOT NULL, rid TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (k, rid))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS ${tb("gh_tl")} (id INTEGER PRIMARY KEY AUTOINCREMENT, k TEXT NOT NULL, ts INTEGER NOT NULL, body TEXT NOT NULL)`);
  sql.exec(`CREATE INDEX IF NOT EXISTS ${tb("gh_tl_k")} ON ${tb("gh_tl")} (k, ts)`);
  // 按仓库取最新的 run 走索引, 不必读完这个仓库的全部 run 再排序
  sql.exec(`CREATE INDEX IF NOT EXISTS ${tb("gh_run_k_at")} ON ${tb("gh_run")} (k, at)`);
  activitySchema(sql, sfx);
}

// 写入少: 仓库按行覆盖, PR / Issue 按 number upsert 且内容不变时不写, runs 与 timeline 各留最近 30 条
// 表按账号分开 (#200): 主人用原来的表名 (旧数据原地归主人, 不搬), 其余账号的表名带账号后缀 (见 ns.ts)
export class GithubStore {
  private idx: RepoIdx | null = null;
  private saved: RepoIdx = {};
  private loading: Promise<RepoIdx> | null = null;
  // 目录还没读进来时 saveMeta 先记这里, 读进来后补上
  private readonly pending = new Map<string, RepoIdx[string]>();
  // batch 期间: 嵌套层数与有没有要落的目录 (#1388)
  private held = 0;
  private dirty = false;

  // 表由 githubSchema 建 (#1751), 构造不碰表结构
  constructor(
    private readonly sql: SqlStorage,
    private readonly kv: Kv,
    private readonly sfx = "",
  ) {}

  /** 停用并清除数据时用: 清空全部 GitHub 表与目录, 返回删掉的行数。 */
  clear(): number {
    this.idx = {};
    this.saved = {};
    this.loading = Promise.resolve(this.idx);
    this.pending.clear();
    void this.kv.delete(KV_GITHUB_REPO_IDX).catch((e: unknown) => console.error("删关注仓库目录失败:", e));
    return GH_TABLES.reduce((n, t) => n + this.sql.exec(`DELETE FROM ${this.tb(t)}`).rowsWritten, 0);
  }

  /** 关注仓库目录, 按小写名排好; 第一次 (目录键还没有) 从 gh_repo 建一次。 */
  async repoIndex(): Promise<RepoIdx[string][]> {
    const idx = await (this.loading ??= this.loadIdx().catch((e: unknown) => {
      this.loading = null;
      throw e;
    }));
    return Object.keys(idx).sort().map((k) => idx[k]!);
  }

  private async loadIdx(): Promise<RepoIdx> {
    let v = await this.kv.get<RepoIdx>(KV_GITHUB_REPO_IDX);
    let fresh = false;
    if (!v) {
      v = {};
      for (const m of this.metas()) v[repoKey(m.repo)] = { repo: m.repo, at: m.updatedAt };
      fresh = Object.keys(v).length > 0;
    }
    this.idx = v;
    this.saved = { ...v };
    if (fresh) this.persist();
    for (const [k, e] of this.pending) this.note(k, e);
    this.pending.clear();
    return v;
  }

  private note(k: string, e: RepoIdx[string]): void {
    if (!this.idx) return void this.pending.set(k, e);
    this.idx[k] = e;
    const s = this.saved[k];
    if (!s || s.repo !== e.repo || Math.abs(e.at - s.at) >= IDX_GAP_MS) {
      if (this.held > 0) this.dirty = true;
      else this.persist();
    }
  }

  /** 一轮同步里改了几个仓库也只写一次目录 (#1388): fn 期间要落的目录攒着, 结束时写一次。 */
  async batch<T>(fn: () => Promise<T>): Promise<T> {
    this.held += 1;
    try {
      return await fn();
    } finally {
      this.held -= 1;
      if (!this.held && this.dirty) {
        this.dirty = false;
        this.persist();
      }
    }
  }

  private persist(): void {
    const v = { ...this.idx };
    this.saved = v;
    void this.kv.put(KV_GITHUB_REPO_IDX, v).catch((e: unknown) => console.error("写关注仓库目录失败:", e));
  }

  private tb(name: string): string {
    return name + this.sfx;
  }

  meta(repo: string): RepoMeta | null {
    const row = this.sql.exec<BodyRow>(`SELECT body FROM ${this.tb("gh_repo")} WHERE k = ?`, repoKey(repo)).toArray()[0];
    return row ? (JSON.parse(row.body) as RepoMeta) : null;
  }

  metas(): RepoMeta[] {
    return this.sql.exec<BodyRow>(`SELECT body FROM ${this.tb("gh_repo")} ORDER BY k`).toArray().map((r) => JSON.parse(r.body) as RepoMeta);
  }

  // 原地更新只算一行写入 (INSERT OR REPLACE 是先删后插, 算两行)
  saveMeta(meta: RepoMeta): void {
    this.sql.exec(`INSERT INTO ${this.tb("gh_repo")} (k, body) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET body = excluded.body`, repoKey(meta.repo), JSON.stringify(meta));
    this.note(repoKey(meta.repo), { repo: meta.repo, at: meta.updatedAt });
  }

  private items<T>(table: string, repo: string): T[] {
    return this.sql.exec<BodyRow>(`SELECT body FROM ${this.tb(table)} WHERE k = ? ORDER BY num DESC`, repoKey(repo)).toArray().map((r) => JSON.parse(r.body) as T);
  }

  private has(table: string, repo: string, num: number): boolean {
    return this.sql.exec(`SELECT 1 FROM ${this.tb(table)} WHERE k = ? AND num = ?`, repoKey(repo), num).toArray().length > 0;
  }

  private upsert(table: string, repo: string, item: Item): void {
    const body = JSON.stringify(item);
    const old = this.sql.exec<BodyRow>(`SELECT body FROM ${this.tb(table)} WHERE k = ? AND num = ?`, repoKey(repo), item.number).toArray()[0];
    if (old?.body !== body) this.write(table, repo, item.number, body);
  }

  private write(table: string, repo: string, num: number, body: string): void {
    this.sql.exec(`INSERT INTO ${this.tb(table)} (k, num, body) VALUES (?, ?, ?) ON CONFLICT (k, num) DO UPDATE SET body = excluded.body`, repoKey(repo), num, body);
  }

  private remove(table: string, repo: string, num: number): void {
    this.sql.exec(`DELETE FROM ${this.tb(table)} WHERE k = ? AND num = ?`, repoKey(repo), num);
  }

  // 同步时整体替换: 这个仓库的行读一次在内存里比, 只写变化的行, 删除已不再开放的
  private replace(table: string, repo: string, items: Item[]): void {
    const keep = new Set(items.map((i) => i.number));
    const old = new Map(this.sql.exec<{ num: number; body: string }>(`SELECT num, body FROM ${this.tb(table)} WHERE k = ?`, repoKey(repo)).toArray().map((r) => [r.num, r.body]));
    for (const n of old.keys()) if (!keep.has(n)) this.remove(table, repo, n);
    for (const i of items) {
      const body = JSON.stringify(i);
      if (old.get(i.number) === body) continue;
      this.write(table, repo, i.number, body);
      old.set(i.number, body);
    }
  }

  prs = (repo: string) => this.items<GithubPr>(PR, repo);
  hasPr = (repo: string, n: number) => this.has(PR, repo, n);
  putPr = (repo: string, pr: GithubPr) => this.upsert(PR, repo, pr);
  deletePr = (repo: string, n: number) => this.remove(PR, repo, n);
  replacePrs = (repo: string, prs: GithubPr[]) => this.replace(PR, repo, prs);

  issues = (repo: string) => this.items<GithubIssue>(ISSUE, repo);
  hasIssue = (repo: string, n: number) => this.has(ISSUE, repo, n);
  putIssue = (repo: string, issue: GithubIssue) => this.upsert(ISSUE, repo, issue);
  deleteIssue = (repo: string, n: number) => this.remove(ISSUE, repo, n);
  replaceIssues = (repo: string, issues: GithubIssue[]) => this.replace(ISSUE, repo, issues);

  prCount(repo: string): number {
    return this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${this.tb("gh_pr")} WHERE k = ?`, repoKey(repo)).one().n;
  }

  putRun(repo: string, rid: string, run: GithubRun): void {
    this.replaceRuns(repo, [[rid, run]]);
  }

  /** 同步拿到的一批 CI: 一条语句读回这批 rid 已存的内容, 只写变了的; 插了新 rid 且超过 GITHUB_KEEP 才删最旧的。 */
  replaceRuns(repo: string, runs: [string, GithubRun][]): void {
    if (!runs.length) return;
    const t = this.tb("gh_run");
    const k = repoKey(repo);
    const rids = JSON.stringify(runs.map(([rid]) => rid));
    const old = new Map(this.sql.exec<{ rid: string; body: string }>(`SELECT rid, body FROM ${t} WHERE k = ? AND rid IN (SELECT value FROM json_each(?))`, k, rids).toArray().map((r) => [r.rid, r.body]));
    let added = false;
    for (const [rid, run] of runs) {
      const body = JSON.stringify(run);
      if (old.get(rid) === body) continue;
      added ||= !old.has(rid);
      this.sql.exec(`INSERT INTO ${t} (k, rid, at, body) VALUES (?, ?, ?, ?) ON CONFLICT (k, rid) DO UPDATE SET at = excluded.at, body = excluded.body`, k, rid, run.at, body);
      old.set(rid, body);
    }
    // 超过上限再多 RUN_TRIM_SLACK 条才截回上限 (#1388): 截断要读整仓库的 run, 攒一批再截, 删的总行数不变
    if (!added || this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t} WHERE k = ?`, k).one().n <= GITHUB_KEEP + RUN_TRIM_SLACK) return;
    this.sql.exec(`DELETE FROM ${t} WHERE k = ? AND rid NOT IN (SELECT rid FROM ${t} WHERE k = ? ORDER BY at DESC LIMIT ?)`, k, k, GITHUB_KEEP);
  }

  runs(repo: string, limit = GITHUB_KEEP): GithubRun[] {
    return this.sql.exec<BodyRow>(`SELECT body FROM ${this.tb("gh_run")} WHERE k = ? ORDER BY at DESC LIMIT ?`, repoKey(repo), limit).toArray().map((r) => JSON.parse(r.body) as GithubRun);
  }

  latestRun(repo: string): GithubRun | undefined {
    return this.runs(repo, 1)[0];
  }

  addTimeline(repo: string, item: GithubTimelineItem): void {
    this.sql.exec(`INSERT INTO ${this.tb("gh_tl")} (k, ts, body) VALUES (?, ?, ?)`, repoKey(repo), item.ts, JSON.stringify(item));
    this.sql.exec(`DELETE FROM ${this.tb("gh_tl")} WHERE k = ? AND id NOT IN (SELECT id FROM ${this.tb("gh_tl")} WHERE k = ? ORDER BY ts DESC, id DESC LIMIT ?)`, repoKey(repo), repoKey(repo), GITHUB_KEEP);
  }

  timeline(repo: string): GithubTimelineItem[] {
    return this.sql.exec<BodyRow>(`SELECT body FROM ${this.tb("gh_tl")} WHERE k = ? ORDER BY ts DESC, id DESC LIMIT ?`, repoKey(repo), GITHUB_KEEP).toArray().map((r) => JSON.parse(r.body) as GithubTimelineItem);
  }

  summary(meta: RepoMeta): GithubRepoSummary {
    const { lastPush, description, defaultBranch, branches: _b, fork, parent, ...rest } = meta;
    const out: GithubRepoSummary = { ...rest, openPrs: this.prCount(meta.repo) };
    if (fork) out.fork = true;
    if (fork && parent) out.parent = parent;
    if (description) out.description = description;
    if (defaultBranch) out.defaultBranch = defaultBranch;
    if (lastPush) out.lastPush = lastPush;
    const run = this.latestRun(meta.repo);
    if (run) out.ci = { ...run } satisfies GithubCi;
    return out;
  }

  detail(meta: RepoMeta): GithubRepoDetail {
    const r = meta.repo;
    const runs = this.runs(r);
    const out: GithubRepoDetail = { repo: this.summary(meta), prs: this.prs(r), issues: this.issues(r), runs, timeline: this.timeline(r) };
    // 分支的 CI 从已存的 runs 现算, 不另存
    if (meta.branches?.length) {
      out.branches = meta.branches.map((b) => {
        const run = runs.find((x) => x.branch === b.branch);
        return run ? { ...b, ci: run.status } : b;
      });
    }
    return out;
  }
}

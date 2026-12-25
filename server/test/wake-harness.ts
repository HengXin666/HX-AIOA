// 唤醒量具 (#1401): 在真 workerd 的 DO SQLite 上量 Hub 每次唤醒 init 入口读写多少行 (cursor.rowsRead 是 CF 计费同一口径)。
// 每次 "唤醒" = 新起一个 miniflare 指向同一份持久目录, Hub 重新构造; 只读 init 计数, 不经过任何别的入口。
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { MAIL_CHANNEL } from "@hx-aioa/protocol";
import type { SqlMeterRow } from "../src/sql-meter";

const HERE = dirname(fileURLToPath(import.meta.url));
let bundled: Promise<string> | null = null;

/** 打一次包, 整个进程共用。 */
function bundle(): Promise<string> {
  bundled ??= (async () => {
    const out = join(mkdtempSync(join(tmpdir(), "wake-")), "entry.mjs");
    await build({ entryPoints: [join(HERE, "wake-entry.ts")], bundle: true, format: "esm", platform: "browser", conditions: ["workerd", "worker", "browser"], external: ["cloudflare:*", "node:*"], outfile: out, logLevel: "error" });
    return out;
  })();
  return bundled;
}

export type Wake = { read: number; written: number; rows: SqlMeterRow[] };
export type MailProbe = { id: string; hub: SqlMeterRow[]; d1: { sql: string; read: number; written: number }[] };

/** 一份持久的 DO 库; hub 为空是主 Hub, 否则按名字是另一个实例 (如子号 Hub)。 */
export class WakeLab {
  readonly dir = mkdtempSync(join(tmpdir(), "wake-db-"));
  // 当前部署的版本 id (env.CF_VERSION_METADATA.id); deploy() 模拟换一次部署
  private version = "v1";

  deploy(version: string): void {
    this.version = version;
  }

  // 绑上 R2 (FILES) 与 D1 (TEMP_MAIL_DB): 量邮件写入用 (#1408); 默认不绑, 与线上没配的部署一样
  bind = false;

  private async with<T>(fn: (mf: Miniflare) => Promise<T>): Promise<T> {
    const mf = new Miniflare({
      // 只给内容不给路径: 包在临时目录, 给路径时 workerd 会拒绝跳出模块根目录
      modules: [{ type: "ESModule", path: "entry.mjs", contents: readFileSync(await bundle(), "utf8") }],
      compatibilityDate: "2024-11-01",
      compatibilityFlags: ["nodejs_compat"],
      durableObjects: { HUB: { className: "ProbeHub", useSQLite: true }, HXOA_WATCH: { className: "HxoaWatcher", useSQLite: true } },
      durableObjectsPersist: this.dir,
      cachePersist: false,
      bindings: { TOKEN_SECRET: "wake-lab", AUTH_TOKEN: "wake-lab", CF_VERSION_METADATA: { id: this.version } },
      ...(this.bind ? { r2Buckets: ["FILES"], d1Databases: ["TEMP_MAIL_DB", "WORKFLOW_DB"], r2Persist: join(this.dir, "r2"), d1Persist: join(this.dir, "d1") } : {}),
    });
    try {
      return await fn(mf);
    } finally {
      await mf.dispose();
    }
  }

  private async call(mf: Miniflare, path: string, q: Record<string, string>): Promise<unknown> {
    const res = await mf.dispatchFetch(`http://lab${path}?${new URLSearchParams(q)}`);
    if (!res.ok) throw new Error(`${path} ${res.status}: ${await res.text()}`);
    return res.json();
  }

  /** 唤醒一次, 返回这次 init 入口的读写。 */
  async wake(hub = ""): Promise<Wake> {
    const rows = (await this.with((mf) => this.call(mf, "/", { hub }))) as SqlMeterRow[];
    return { read: rows.reduce((n, r) => n + r.r, 0), written: rows.reduce((n, r) => n + r.w, 0), rows };
  }

  /** 唤醒一次后不经缓存直接执行几条 SQL (模拟旧版本留下的库或手工改库); 这次唤醒的 init 不算。 */
  async raw(qs: string[], hub = ""): Promise<unknown[]> {
    return this.with(async (mf) => {
      const out: unknown[] = [];
      for (const q of qs) out.push(await this.call(mf, "/raw", { q, hub }));
      return out;
    });
  }

  /** 同一次唤醒里依次收几封信, 每封返回 Hub 与 D1 的读写。 */
  async mails(inputs: unknown[], hub = ""): Promise<MailProbe[]> {
    return this.with(async (mf) => {
      const out: MailProbe[] = [];
      for (const input of inputs) out.push((await this.call(mf, "/mail", { input: JSON.stringify(input), hub })) as MailProbe);
      return out;
    });
  }

  /** 同一次唤醒里以主人身份依次调几个真接口, 返回各自的状态码与回包。 */
  async api(reqs: { method?: string; path: string; body?: unknown }[], hub = ""): Promise<{ status: number; body: unknown }[]> {
    return this.with(async (mf) => {
      const out: { status: number; body: unknown }[] = [];
      for (const r of reqs) {
        const sep = r.path.includes("?") ? "&" : "?";
        const res = await mf.dispatchFetch(`http://lab${r.path}${sep}hub=${hub}`, { method: r.method ?? "GET", ...(r.body === undefined ? {} : { body: JSON.stringify(r.body) }) });
        const text = await res.text();
        let body: unknown = text;
        try {
          body = JSON.parse(text);
        } catch {
          // 不是 JSON 就原样
        }
        out.push({ status: res.status, body });
      }
      return out;
    });
  }

  async seed(k: number, ev: number, mail: number, hub = ""): Promise<Record<string, string>> {
    return (await this.with((mf) => this.call(mf, "/seed", { k: `${k}`, ev: `${ev}`, mail: `${mail}`, grp: MAIL_CHANNEL, hub }))) as Record<string, string>;
  }

  close(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/** 读了行的语句, 按读行倒序, 一行一条 "读/写 x次数 语句"。 */
export function readers(w: Wake, width = 110): string[] {
  return w.rows.filter((r) => r.r || r.w).sort((a, b) => b.r - a.r).map((r) => `${r.r}/${r.w} x${r.n} ${r.stmt.slice(0, width)}`);
}

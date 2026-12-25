import { PROBE_VERSION, type HostCard, type ProbeUpdateFrame } from "@hx-aioa/protocol";
import { PROBE_AUTO_RETRY_MS } from "./constants";
import { sendFrame } from "./sockets";
import { stable } from "./schema-ver";

// 探针自动更新: 主人按主机开 (存库); 开着的探针上线 (或刚打开开关) 时版本比 PROBE_VERSION 旧就发 probe_update
// 服务端发新版 = 部署后探针都会重连, 重连时就会更新; 更新本身走 #184 #206 的远程更新 (先自检, 不过就留旧版)
// 同一台隔 PROBE_AUTO_RETRY_MS 才再试: 新版自检不过时探针会以旧版重连, 不能每次上线都重发
const UPDATE: ProbeUpdateFrame = { t: "probe_update" };

export class ProbeAuto {
  private readonly on = new Set<string>();
  private readonly tried = new Map<string, number>();

  constructor(
    private readonly sql: SqlStorage,
    private readonly now: () => number = Date.now,
  ) {
    sql.exec("CREATE TABLE IF NOT EXISTS probe_auto (subject TEXT PRIMARY KEY)");
    for (const r of stable<{ subject: string }>(sql, "probe_auto", "SELECT subject FROM probe_auto")) this.on.add(r.subject);
  }

  has(subject: string): boolean {
    return this.on.has(subject);
  }

  set(subject: string, on: boolean): void {
    this.tried.delete(subject);
    if (on) {
      this.on.add(subject);
      this.sql.exec("INSERT OR IGNORE INTO probe_auto (subject) VALUES (?)", subject);
    } else this.drop(subject);
  }

  drop(subject: string): void {
    this.on.delete(subject);
    this.tried.delete(subject);
    this.sql.exec("DELETE FROM probe_auto WHERE subject = ?", subject);
  }

  // 卡片带上开关, Web 端显示
  mark(card: HostCard): HostCard {
    return this.on.has(card.subject) ? { ...card, auto: true } : card;
  }

  // 该不该给这台发更新: 开着, 认远程更新 (有 pv), 版本旧, 且这段时间没试过
  due(subject: string, pv: number | undefined): boolean {
    if (!this.on.has(subject) || pv === undefined || pv >= PROBE_VERSION) return false;
    const t = this.tried.get(subject);
    if (t !== undefined && this.now() - t < PROBE_AUTO_RETRY_MS) return false;
    this.tried.set(subject, this.now());
    return true;
  }

  // 到点就发, 返回发了没有
  kick(ws: WebSocket, subject: string, pv: number | undefined): boolean {
    if (!this.due(subject, pv)) return false;
    sendFrame(ws, UPDATE);
    console.log(`探针自动更新: ${subject} v${pv} -> v${PROBE_VERSION}`);
    return true;
  }
}

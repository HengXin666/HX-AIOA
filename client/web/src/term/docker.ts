import type { DkAction, DkComposeFile, DkContainer, DkFrame, DkInspect, DkResFrame } from "@hx-aioa/protocol";
import { link } from "../core/link";
import { b64ToBytes } from "./codec";
import { FS_REQ_TIMEOUT_MS } from "./constants";
import { newId } from "./fs";
import type { TermSession } from "./session";

type Pending = { ok: (r: DkResFrame) => void; no: (e: Error) => void; timer: number };
export type DkList = { available: boolean; err?: string; containers: DkContainer[] };
// 日志跟随: onData 收字节, onEnd 收结束原因; 返回取消函数
export type LogFollow = { stop: () => void };

// 一个会话 (Docker 页的 kind=dk 会话) 上的 Docker 操作 (#206): 请求 / 回包按 id 配对, 日志按 id 流式交给订阅者
export class DkClient {
  private pending = new Map<string, Pending>();
  private streams = new Map<string, { data: (b: Uint8Array) => void; end: (why: string) => void }>();

  constructor(readonly session: TermSession) {}

  onFrame(f: DkFrame): void {
    if (f.t === "dk_res") {
      const p = this.pending.get(f.id);
      if (!p) return;
      this.pending.delete(f.id);
      clearTimeout(p.timer);
      if (f.err && f.available !== false) p.no(new Error(f.err));
      else p.ok(f);
    } else if (f.t === "dk_log") this.streams.get(f.id)?.data(b64ToBytes(f.d));
    else if (f.t === "dk_end") {
      this.streams.get(f.id)?.end(f.reason ?? "日志结束");
      this.streams.delete(f.id);
    }
  }

  // 断线: 进行中的请求失败, 日志结束 (重连后由页面重新打开)
  failAll(why: string): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.no(new Error(why));
      this.pending.delete(id);
    }
    for (const s of this.streams.values()) s.end(why);
    this.streams.clear();
  }

  private send(body: Record<string, unknown>): boolean {
    return link.write({ ...body, sid: this.session.sid });
  }

  private req(body: Record<string, unknown>, id = newId()): Promise<DkResFrame> {
    return new Promise((ok, no) => {
      if (!this.session.live) return no(new Error("终端未连接"));
      const timer = window.setTimeout(() => (this.pending.delete(id), no(new Error("主机没有响应"))), FS_REQ_TIMEOUT_MS);
      this.pending.set(id, { ok, no, timer });
      if (!this.send({ ...body, id })) (clearTimeout(timer), this.pending.delete(id), no(new Error("终端未连接")));
    });
  }

  async list(): Promise<DkList> {
    const r = await this.req({ t: "dk_list" });
    return { available: r.available !== false, err: r.err, containers: r.containers ?? [] };
  }

  async action(cid: string, action: DkAction): Promise<void> {
    await this.req({ t: "dk_action", cid, action });
  }

  async inspect(cid: string): Promise<DkInspect> {
    const r = await this.req({ t: "dk_inspect", cid });
    return r.inspect ?? { env: [], networks: [] };
  }

  async compose(project: string): Promise<DkComposeFile[]> {
    return (await this.req({ t: "dk_compose", project })).files ?? [];
  }

  async logs(cid: string, tail: number, onData: (b: Uint8Array) => void, onEnd: (why: string) => void): Promise<LogFollow> {
    const id = newId();
    this.streams.set(id, { data: onData, end: onEnd });
    try {
      await this.req({ t: "dk_logs", cid, tail }, id);
    } catch (e) {
      this.streams.delete(id);
      throw e;
    }
    return {
      stop: () => {
        if (!this.streams.delete(id)) return;
        this.send({ t: "dk_cancel", id });
      },
    };
  }
}

// 界面文案与判断 (#206): 安卓 ui/docker/DkModel.kt 同名同值
export const RUNNING = "running";
export const ACTION_TEXT: Record<DkAction, string> = { start: "启动", stop: "停止", restart: "重启" };
const STATE_TEXT: Record<string, string> = { running: "运行中", exited: "已停止", paused: "已暂停", restarting: "重启中", created: "已创建", dead: "已失效", removing: "删除中" };
export const stateText = (state: string) => STATE_TEXT[state] ?? state;
export const NO_PROJECT_TEXT = "独立容器";
export const STATE_TONE: Record<string, "success" | "warning" | "danger" | "muted"> = { running: "success", restarting: "warning", paused: "warning", dead: "danger" };
export const stateTone = (state: string) => STATE_TONE[state] ?? "muted";

// 按 compose 项目分组: 有项目的按名字排在前, 独立容器一组在最后; 组里按服务名
export type DkGroup = { project: string; workdir?: string; files: string[]; running: number; list: DkContainer[] };
export function groupByProject(cs: DkContainer[]): DkGroup[] {
  const m = new Map<string, DkGroup>();
  for (const c of cs) {
    const key = c.project ?? "";
    const g = m.get(key) ?? { project: key, files: [], running: 0, list: [] };
    g.list.push(c);
    if (c.state === RUNNING) g.running += 1;
    g.workdir ??= c.workdir;
    for (const f of c.configFiles ?? []) if (!g.files.includes(f)) g.files.push(f);
    m.set(key, g);
  }
  const name = (c: DkContainer) => c.service ?? c.name;
  for (const g of m.values()) g.list.sort((a, b) => name(a).localeCompare(name(b)));
  return [...m.values()].sort((a, b) => (!a.project ? 1 : !b.project ? -1 : a.project.localeCompare(b.project)));
}
export const STOP_HINT = "容器里正在跑的进程会被结束; 设了重启策略的容器停止后可能会被 Docker 拉起。";

// 0.0.0.0:8080 → 80/tcp 写成 "8080 → 80/tcp"; 只在容器里的端口写成 "80/tcp"
export const portText = (p: DkContainer["ports"][number]) => (p.pub ? `${p.ip && p.ip !== "0.0.0.0" && p.ip !== "::" ? `${p.ip}:` : ""}${p.pub} → ${p.priv}/${p.type}` : `${p.priv}/${p.type}`);

// 进入容器: 有 bash 用 bash, 没有退回 sh (终端页的 exec 路由收容器名后发这一条)
export const execCommand = (name: string) => `docker exec -it ${name} sh -c 'command -v bash >/dev/null && exec bash || exec sh'\r`;

import type { DkAction, DkContainer, DkFrame, DkResFrame } from "@hx-aioa/protocol";
import { link } from "../core/link";
import { b64ToBytes } from "./codec";
import { FS_REQ_TIMEOUT_MS } from "./constants";
import { newId } from "./fs";
import type { TermSession } from "./session";

type Pending = { ok: (r: DkResFrame) => void; no: (e: Error) => void; timer: number };
export type DkList = { available: boolean; err?: string; containers: DkContainer[] };
// 日志跟随: onData 收字节, onEnd 收结束原因; 返回取消函数
export type LogFollow = { stop: () => void };

// 一个终端会话上的 Docker 操作 (#206): 请求 / 回包按 id 配对, 日志按 id 流式交给订阅者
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

// 进入容器: 有 bash 用 bash, 没有退回 sh
export const execCommand = (name: string) => `docker exec -it ${name} sh -c 'command -v bash >/dev/null && exec bash || exec sh'\r`;

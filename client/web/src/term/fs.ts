import type { FsEntry, FsFrame, FsResFrame } from "@hx-aioa/protocol";
import { link } from "../core/link";
import { FS_REQ_TIMEOUT_MS } from "./constants";
import type { TermSession } from "./session";

type Pending = { ok: (r: FsResFrame) => void; no: (e: Error) => void; timer: number };
// 对联合类型逐个去字段 (普通 Omit 会把联合压成公共字段)
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type FsOut = DistOmit<FsFrame, "sid">;
type Body = DistOmit<Extract<FsFrame, { t: "fs_list" | "fs_stat" | "fs_read" | "fs_write" | "fs_mkdir" | "fs_rename" | "fs_rm" | "fs_done" }>, "sid" | "id">;
export type Listing = { path: string; home: string; entries: FsEntry[]; more: boolean };

let n = 0;
export const newId = () => `f${Date.now().toString(36)}${(n++).toString(36)}`;

// 一个终端会话上的文件操作: 请求 / 回包按 id 配对, 传输的数据帧交给登记了该 id 的处理函数
export class FsClient {
  private pending = new Map<string, Pending>();
  private streams = new Map<string, (f: FsFrame) => void>();

  constructor(readonly session: TermSession) {}

  onFrame(f: FsFrame): void {
    if (f.t === "fs_res") {
      const p = this.pending.get(f.id);
      if (p) {
        this.pending.delete(f.id);
        clearTimeout(p.timer);
        if (f.err) p.no(new Error(f.err));
        else p.ok(f);
        return;
      }
    }
    this.streams.get(f.id)?.(f);
  }

  // 断线: 进行中的请求立刻失败, 由调用方 (树刷新, 传输) 自己决定重试
  failAll(why: string): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.no(new Error(why));
      this.pending.delete(id);
    }
  }

  send(f: FsOut): boolean {
    return link.write({ ...f, sid: this.session.sid });
  }

  req(body: Body, id = newId(), timeout = FS_REQ_TIMEOUT_MS): Promise<FsResFrame> {
    return new Promise((ok, no) => {
      if (!this.session.live) return no(new Error("终端未连接"));
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        no(new Error("主机没有响应"));
      }, timeout);
      this.pending.set(id, { ok, no, timer });
      if (!this.send({ ...body, id } as FsOut)) {
        clearTimeout(timer);
        this.pending.delete(id);
        no(new Error("终端未连接"));
      }
    });
  }

  stream(id: string, fn: ((f: FsFrame) => void) | null): void {
    if (fn) this.streams.set(id, fn);
    else this.streams.delete(id);
  }

  async list(path?: string): Promise<Listing> {
    const r = await this.req(path ? { t: "fs_list", path } : { t: "fs_list" });
    return { path: r.path ?? path ?? "", home: r.home ?? "", entries: r.entries ?? [], more: r.more === true };
  }

  mkdir = (path: string) => this.req({ t: "fs_mkdir", path });
  rename = (path: string, to: string) => this.req({ t: "fs_rename", path, to });
  rm = (path: string) => this.req({ t: "fs_rm", path });
  stat = (path: string) => this.req({ t: "fs_stat", path });
}

// 路径拼接只按 "/" (探针在 Windows 上 path.resolve 也认 "/")
export const joinPath = (dir: string, name: string) => (dir.endsWith("/") || dir.endsWith("\\") ? `${dir}${name}` : `${dir}/${name}`);
export const parentOf = (p: string) => {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i <= 0 ? p.slice(0, i + 1) || "/" : p.slice(0, i);
};
export const baseName = (p: string) => p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);

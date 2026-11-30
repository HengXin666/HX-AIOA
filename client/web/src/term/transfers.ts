import { FS_CHUNK, FS_PART_SUFFIX, FS_WINDOW, type FsFrame } from "@hx-aioa/protocol";
import { Emitter } from "../core/emitter";
import { b64ToBytes, bytesToB64 } from "./codec";
import { SPEED_WINDOW_MS } from "./constants";
import { baseName, joinPath, newId, parentOf, type FsClient } from "./fs";

export type TransferStatus = "queued" | "running" | "waiting" | "done" | "error";
export type Transfer = { id: string; kind: "up" | "down"; name: string; path: string; size: number; done: number; status: TransferStatus; speed: number; error?: string };
// 同时跑几个传输, 其余排队
const PARALLEL = 2;
const CANCELLED = "已取消";

class Cancelled extends Error {}

// 等一个条件: 每次 poke 都检查一次, 满足就放行
class Gate {
  private waiters: (() => void)[] = [];
  poke(): void {
    for (const w of this.waiters.splice(0)) w();
  }
  next(): Promise<void> {
    return new Promise((r) => this.waiters.push(r));
  }
}

abstract class Job {
  readonly t: Transfer;
  protected gate = new Gate();
  protected cancelled = false;
  protected req = "";
  private samples: { at: number; done: number }[] = [];
  private offLive: () => void;

  constructor(
    protected readonly fs: FsClient,
    kind: "up" | "down",
    name: string,
    path: string,
    size: number,
    protected readonly onChange: () => void,
  ) {
    this.t = { id: newId(), kind, name, path, size, done: 0, status: "queued", speed: 0 };
    this.offLive = fs.session.changed.on(() => this.gate.poke());
  }

  protected progress(done: number): void {
    const now = Date.now();
    this.t.done = done;
    this.samples.push({ at: now, done });
    while (this.samples.length > 2 && now - this.samples[0]!.at > SPEED_WINDOW_MS) this.samples.shift();
    const first = this.samples[0]!;
    this.t.speed = now > first.at ? ((done - first.done) * 1000) / (now - first.at) : 0;
    this.onChange();
  }

  protected set(status: TransferStatus, error?: string): void {
    this.t.status = status;
    this.t.error = error;
    if (status !== "running") this.t.speed = 0;
    this.onChange();
  }

  protected async live(): Promise<void> {
    while (!this.fs.session.live) {
      if (this.cancelled) throw new Cancelled();
      if (this.fs.session.status === "closed") throw new Error("终端已关闭");
      this.set("waiting");
      await this.gate.next();
    }
    this.set("running");
  }

  cancel(): void {
    if (this.cancelled || this.t.status === "done") return;
    this.cancelled = true;
    if (this.req) this.fs.send({ t: "fs_cancel", id: this.req, reason: CANCELLED });
    this.gate.poke();
  }

  async run(): Promise<void> {
    try {
      // 每次断线后用新的请求 id 续传
      for (;;) {
        await this.live();
        try {
          if (await this.attempt()) break;
        } catch (e) {
          // 请求途中断线: 等接回后续传; 其余错误 (权限, 磁盘满, 取消) 才算失败
          if (e instanceof Cancelled || this.fs.session.live || this.fs.session.status === "closed") throw e;
        }
      }
      this.set("done");
    } catch (e) {
      this.set("error", e instanceof Cancelled ? CANCELLED : (e as Error).message);
    } finally {
      if (this.req) this.fs.stream(this.req, null);
      this.offLive();
    }
  }

  // 一次尝试: true 完成, false 断线待续传, 抛错即失败
  protected abstract attempt(): Promise<boolean>;

  // 等到 done() 为真, 或会话断开 (返回 false), 或取消 / 对方取消 (抛错)
  protected async until(done: () => boolean, failed: () => string): Promise<boolean> {
    for (;;) {
      if (this.cancelled) throw new Cancelled();
      const why = failed();
      if (why) throw new Error(why);
      if (done()) return true;
      if (!this.fs.session.live) return false;
      await this.gate.next();
    }
  }
}

class Upload extends Job {
  private first = true;
  constructor(fs: FsClient, private readonly file: Blob, name: string, path: string, onChange: () => void) {
    super(fs, "up", name, path, file.size, onChange);
  }

  // 失败或取消后不会再续传: 等会话在线时删掉主机上的 .hxpart, 不留残留 (取消时探针已删的话这里只是空跑)
  override async run(): Promise<void> {
    await super.run();
    if (this.t.status === "error") await this.dropPart();
  }

  private async dropPart(): Promise<void> {
    const part = joinPath(parentOf(this.t.path), `.${baseName(this.t.path)}${FS_PART_SUFFIX}`);
    const s = this.fs.session;
    if (!s.live) {
      await new Promise<void>((ok) => {
        const off = s.changed.on(() => (s.live || s.status === "closed") && (off(), ok()));
      });
    }
    if (s.live) await this.fs.rm(part).catch(() => undefined);
  }

  protected async attempt(): Promise<boolean> {
    const id = newId();
    if (this.req) this.fs.stream(this.req, null);
    this.req = id;
    let acked = 0;
    let sent = 0;
    let err = "";
    let reading = false;
    const pump = () => {
      if (reading || err || this.cancelled || !this.fs.session.live) return;
      if (sent >= this.t.size || sent - acked >= FS_CHUNK * FS_WINDOW) return;
      reading = true;
      const off = sent;
      const end = Math.min(off + FS_CHUNK, this.t.size);
      sent = end;
      void this.file
        .slice(off, end)
        .arrayBuffer()
        .then((buf) => {
          reading = false;
          if (!this.fs.send({ t: "fs_data", id, off, d: bytesToB64(new Uint8Array(buf)) })) return;
          pump();
        });
    };
    this.fs.stream(id, (f: FsFrame) => {
      if (f.t === "fs_ack") acked = Math.max(acked, f.off);
      else if (f.t === "fs_cancel") err = f.reason ?? "对方取消";
      this.progress(acked);
      this.gate.poke();
      pump();
    });
    const res = await this.fs.req({ t: "fs_write", path: this.t.path, size: this.t.size, ...(this.first ? { fresh: true as const } : {}) }, id);
    this.first = false;
    acked = sent = res.off ?? 0;
    this.progress(acked);
    pump();
    if (!(await this.until(() => acked >= this.t.size, () => err))) return false;
    await this.fs.req({ t: "fs_done" }, id);
    return true;
  }
}

class Download extends Job {
  private parts: Uint8Array[] = [];
  constructor(fs: FsClient, path: string, name: string, private readonly tar: boolean, onChange: () => void) {
    super(fs, "down", name, path, -1, onChange);
  }

  protected async attempt(): Promise<boolean> {
    const id = newId();
    if (this.req) this.fs.stream(this.req, null);
    this.req = id;
    // 打包流不能续传, 断了从头来
    if (this.tar) this.parts = [];
    let got = this.parts.reduce((s, p) => s + p.length, 0);
    let finished = false;
    let err = "";
    this.fs.stream(id, (f: FsFrame) => {
      if (f.t === "fs_data" && f.off === got) {
        const b = b64ToBytes(f.d);
        this.parts.push(b);
        got += b.length;
        this.fs.send({ t: "fs_ack", id, off: got });
        this.progress(got);
      } else if (f.t === "fs_done") finished = true;
      else if (f.t === "fs_cancel") err = f.reason ?? "对方取消";
      this.gate.poke();
    });
    const res = await this.fs.req({ t: "fs_read", path: this.t.path, ...(this.tar ? { tar: true as const } : { off: got }) }, id);
    if (res.name) this.t.name = res.name;
    this.t.size = res.size ?? -1;
    this.progress(got);
    if (!(await this.until(() => finished, () => err))) return false;
    save(new Blob(this.parts as BlobPart[]), this.t.name);
    this.parts = [];
    return true;
  }
}

function save(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// 全局传输列表 (底部的传输面板); 同时跑 PARALLEL 个
class Transfers {
  readonly changed = new Emitter<void>();
  private jobs: Job[] = [];
  private snap: Transfer[] = [];

  snapshot = (): Transfer[] => this.snap;

  upload(fs: FsClient, file: Blob, name: string, path: string): void {
    this.add(new Upload(fs, file, name, path, () => this.touch()));
  }

  download(fs: FsClient, path: string, name: string, tar = false): void {
    this.add(new Download(fs, path, name, tar, () => this.touch()));
  }

  cancel(id: string): void {
    this.jobs.find((j) => j.t.id === id)?.cancel();
    this.touch();
  }

  remove(id: string): void {
    this.jobs = this.jobs.filter((j) => j.t.id !== id || (j.t.status !== "done" && j.t.status !== "error"));
    this.touch();
  }

  clearDone(): void {
    this.jobs = this.jobs.filter((j) => j.t.status !== "done" && j.t.status !== "error");
    this.touch();
  }

  private add(j: Job): void {
    this.jobs.push(j);
    this.touch();
    this.kick();
  }

  private kick(): void {
    const running = this.jobs.filter((j) => j.t.status === "running" || j.t.status === "waiting").length;
    const next = this.jobs.filter((j) => j.t.status === "queued").slice(0, Math.max(0, PARALLEL - running));
    for (const j of next) void j.run().finally(() => this.kick());
  }

  private touch(): void {
    this.snap = this.jobs.map((j) => ({ ...j.t }));
    this.changed.emit();
  }
}

export const transfers = new Transfers();

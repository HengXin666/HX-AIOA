import type { FileCreated, FileRef, SendFrame } from "@hx-aioa/protocol";
import { link } from "../../core/link";

// ?chatmock 的附件假服务端 (#416): 登记给一个假上传地址, 假 XHR 按文件名演示 正常 / 卡在中途 (slow) / 失败 (fail);
// 连接的 send 直接回 sent 与回显, 让传完的图片和文件卡变成真消息
const UP = "/mock-up/";
const STEP_MS = 120;
const files = new Map<string, FileRef>();
let n = 0;

export function mockFileCreate(body: { name: string; size: number; mime?: string }): FileCreated {
  const file: FileRef = { id: `fu${++n}`, name: body.name, size: body.size, mime: body.mime ?? "application/octet-stream" };
  files.set(file.id, file);
  return { file, upload: UP + file.id, expires: Date.now() + 3600_000 };
}

class FakeXhr extends EventTarget {
  status = 0;
  responseText = "";
  upload = { onprogress: null as ((e: { loaded: number }) => void) | null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private url = "";
  private timer?: ReturnType<typeof setInterval>;
  open(_m: string, url: string) {
    this.url = url;
  }
  setRequestHeader() {}
  getResponseHeader() {
    return null;
  }
  abort() {
    clearInterval(this.timer);
    this.onabort?.();
  }
  send(body: Blob) {
    const name = files.get(this.url.slice(UP.length))?.name ?? "";
    const stop = name.includes("slow") ? 0.42 : name.includes("fail") ? 0.6 : 1;
    let done = 0;
    this.timer = setInterval(() => {
      done = Math.min(body.size * stop, done + body.size / 8);
      this.upload.onprogress?.({ loaded: done });
      if (done < body.size * stop) return;
      clearInterval(this.timer);
      if (stop === 1) {
        this.status = 200;
        this.onload?.();
      } else if (stop < 0.5) return;
      else {
        this.status = 503;
        this.responseText = JSON.stringify({ error: "存储后端暂时不可用" });
        this.onload?.();
      }
    }, STEP_MS);
  }
}

export function installUploadMock(echo: (frame: Omit<SendFrame, "t">, file: FileRef | undefined) => unknown): void {
  window.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
  const real = link.write.bind(link);
  link.write = (frame) => {
    const f = frame as SendFrame;
    if (f.t !== "send") return real(frame);
    setTimeout(() => {
      link.frames.emit({ t: "sent", cid: f.cid });
      link.frames.emit({ t: "ev", ev: echo(f, f.file ? files.get(f.file) : undefined) });
    }, 300);
    return true;
  };
}

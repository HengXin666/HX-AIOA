import type { FileRef } from "@hx-aioa/protocol";
import { FileStore } from "../src/files/store";

// #691: R2 只实现 get; 行登记后按 size 造字节, keep=false 表示对象不在 (读不到); 从 ctx-bridge.test.ts 挪出, 那边已到行数棘轮上限
export function fakeFiles(t: { sql: SqlStorage; core: object }, room: string, by: string) {
  const objs = new Map<string, Uint8Array>();
  const files = new FileStore(t.sql, { get: async (id: string) => (objs.has(id) ? { arrayBuffer: async () => objs.get(id)!.buffer } : null) } as never, undefined);
  Object.assign(t.core, { files });
  const put = (name: string, mime: string, size: number, keep = true): FileRef => {
    const f = files.create(room, name, size, mime, by);
    if (keep) objs.set(f.id, new Uint8Array(size).fill(65));
    files.done(f.id, size);
    return files.ref(f.id)!;
  };
  return { files, put };
}

import { joinPath, type FsClient } from "./fs";
import { transfers } from "./transfers";

// 拖进来或选中的文件: rel 是相对放置目录的路径 (用 "/" 分隔), 文件夹里的空目录也要建
export type Picked = { files: { file: File; rel: string }[]; dirs: string[] };

type Entry = { isFile: boolean; isDirectory: boolean; name: string; fullPath: string };
type FileEntry = Entry & { file: (ok: (f: File) => void, no: (e: unknown) => void) => void };
type DirEntry = Entry & { createReader: () => { readEntries: (ok: (es: Entry[]) => void, no: (e: unknown) => void) => void } };

const fileOf = (e: FileEntry) => new Promise<File>((ok, no) => e.file(ok, no));
async function readAll(d: DirEntry): Promise<Entry[]> {
  const reader = d.createReader();
  const out: Entry[] = [];
  // readEntries 一次最多给 100 个, 要读到空为止
  for (;;) {
    const batch = await new Promise<Entry[]>((ok, no) => reader.readEntries(ok, no));
    if (!batch.length) return out;
    out.push(...batch);
  }
}

async function walk(e: Entry, prefix: string, into: Picked): Promise<void> {
  const rel = prefix ? `${prefix}/${e.name}` : e.name;
  if (e.isFile) into.files.push({ file: await fileOf(e as FileEntry), rel });
  else if (e.isDirectory) {
    into.dirs.push(rel);
    for (const c of await readAll(e as DirEntry)) await walk(c, rel, into);
  }
}

// 拖放: 支持文件夹 (webkitGetAsEntry); 不支持时退回平铺的文件
export async function pickedFromDrop(dt: DataTransfer): Promise<Picked> {
  const out: Picked = { files: [], dirs: [] };
  const entries = [...dt.items].map((i) => (i.kind === "file" ? (i.webkitGetAsEntry?.() as Entry | null) : null)).filter((e): e is Entry => !!e);
  if (!entries.length) {
    for (const f of dt.files) out.files.push({ file: f, rel: f.name });
    return out;
  }
  for (const e of entries) await walk(e, "", out);
  return out;
}

// 文件选择框 (含 webkitdirectory 选的文件夹)
export function pickedFromInput(list: FileList): Picked {
  const out: Picked = { files: [], dirs: [] };
  for (const f of list) {
    const rel = f.webkitRelativePath || f.name;
    out.files.push({ file: f, rel });
    const parts = rel.split("/").slice(0, -1);
    for (let i = 1; i <= parts.length; i++) out.dirs.push(parts.slice(0, i).join("/"));
  }
  out.dirs = [...new Set(out.dirs)];
  return out;
}

// 顶层名字 (判断会不会覆盖同名)
export const topNames = (p: Picked) => [...new Set([...p.files.map((f) => f.rel.split("/")[0]!), ...p.dirs.map((d) => d.split("/")[0]!)])];

// 先按层级建目录 (已存在不算错), 再把文件逐个排进传输列表
export async function uploadPicked(fs: FsClient, dir: string, p: Picked): Promise<void> {
  const dirs = [...new Set(p.dirs)].sort((a, b) => a.split("/").length - b.split("/").length);
  for (const d of dirs) await fs.mkdir(joinPath(dir, d)).catch((e: Error) => (e.message === "已存在" ? undefined : Promise.reject(e)));
  for (const f of p.files) transfers.upload(fs, f.file, f.rel.split("/").pop() ?? f.file.name, joinPath(dir, f.rel));
}

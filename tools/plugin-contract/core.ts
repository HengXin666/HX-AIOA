// 契约扫描共用的类型与读文件层: 自测用内存里的改坏副本覆盖磁盘文件, 不动仓库
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export const REPO = join(import.meta.dirname, "..", "..");

export type Level = "error" | "warn" | "info";
export type Finding = { plugin: string; edge: string; level: Level; where: string; key: string; detail: string };
export type Findings = { add: (f: Omit<Finding, "key"> & { subject: string }) => void; list: Finding[] };

export const findings = (): Findings => {
  const list: Finding[] = [];
  return { list, add: ({ subject, ...f }) => list.push({ ...f, key: `${f.plugin} ${f.edge} ${subject}` }) };
};

export type Src = { read: (rel: string) => string; files: (dir: string, exts: RegExp) => string[]; overrides: ReadonlyMap<string, string> };

const SKIP = new Set(["node_modules", "build", "dist", ".gradle"]);

function walk(dir: string, exts: RegExp, acc: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    if (SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, acc);
    else if (exts.test(e.name)) acc.push(relative(REPO, p));
  }
  return acc;
}

export function source(overrides: ReadonlyMap<string, string> = new Map()): Src {
  const cache = new Map<string, string>();
  const listed = new Map<string, string[]>();
  return {
    overrides,
    read: (rel) => overrides.get(rel) ?? cache.get(rel) ?? cache.set(rel, readFileSync(join(REPO, rel), "utf8")).get(rel)!,
    files: (dir, exts) => listed.get(dir + exts) ?? listed.set(dir + exts, walk(join(REPO, dir), exts)).get(dir + exts)!,
  };
}

export const exists = (rel: string) => {
  try {
    return statSync(join(REPO, rel)).isFile();
  } catch {
    return false;
  }
};

export const lineOf = (src: Src, file: string, needle: string) => {
  if (!exists(file)) return file;
  const i = src.read(file).split("\n").findIndex((l) => l.includes(needle));
  return i < 0 ? file : `${file}:${i + 1}`;
};

const shortOf = (id: string) => id.split(".").pop()!;

// 插件代码所在目录: todo 插在 server/src/plugins 里, 其余是 server/src/<短名>/
export const pluginDirs = (ids: string[]) => {
  const own = (id: string) => (shortOf(id) === "todo" ? (f: string) => /^server\/src\/plugins\/(todo[-s]|api-todos)/.test(f) : (f: string) => f.startsWith(`server/src/${shortOf(id)}/`));
  const tests = ids.map((id) => [id, own(id)] as const);
  return (file: string) => tests.find(([, t]) => t(file))?.[0];
};

export const manifestFile = (id: string) => [`plugins/${id}/plugin.json`, `server/src/${shortOf(id)}/manifest.json`].find(exists) ?? "?";

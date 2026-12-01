// 私有源服务端插件 (#207): 构建时把私有源里带服务端代码的插件挂进部署, 生成登记表; 生成物不进仓库
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export const PRIVATE_ENV = "AIOA_PRIVATE_PLUGINS";
export const PRIVATE_ROOT = "private";
const SERVER = "server";
export const MOUNT = join(SERVER, "src", PRIVATE_ROOT);
export const REGISTRY_GEN = join(MOUNT, "registry.ts");
export const PROTOCOL_GEN = join("protocol", "src", "v1", "plugin-l2a-private.ts");
export const ENTRY = join(SERVER, "plugin.ts");
export const TEST_DIR = join(SERVER, "test");
const MANIFEST = "plugin.json";
const ID_RE = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const HEAD = "// 由 tools/private-plugins.ts 生成 (#207), 不要手改, 不进仓库";

export type Tenancy = { audience: string; data: string; members?: string };
export type Found = { id: string; dir: string; tenancy: Tenancy };

const isDir = (p: string) => existsSync(p) && statSync(p).isDirectory();

/** 私有源仓库的根目录: 环境变量给了就用它 (逗号分隔, 相对仓库根), 否则是 private/ 下的每个目录。 */
export function sourcesOf(root: string, env = process.env[PRIVATE_ENV]): string[] {
  if (env?.trim()) return env.split(",").map((s) => s.trim()).filter(Boolean).map((s) => resolve(root, s));
  const base = join(root, PRIVATE_ROOT);
  return isDir(base) ? readdirSync(base).sort().map((n) => join(base, n)).filter(isDir) : [];
}

/** 找出带服务端代码的插件; 没写 "server": true 或没有 server/ 目录的 (只有清单, 代码在主仓, 如 hxoa) 跳过。 */
export function discover(sources: string[]): { found: Found[]; errors: string[] } {
  const found: Found[] = [];
  const errors: string[] = [];
  for (const src of sources) {
    if (!isDir(src)) {
      errors.push(`私有源目录不存在: ${basename(src)}`);
      continue;
    }
    for (const name of readdirSync(src).sort()) {
      const dir = join(src, name);
      if (!existsSync(join(dir, MANIFEST))) continue;
      let m: { id?: unknown; server?: unknown; tenancy?: unknown };
      try {
        m = JSON.parse(readFileSync(join(dir, MANIFEST), "utf8"));
      } catch (e) {
        errors.push(`${name}: ${MANIFEST} 不是合法 JSON (${(e as Error).message})`);
        continue;
      }
      if (m.server !== true || !isDir(join(dir, SERVER))) continue;
      const id = String(m.id ?? "");
      if (id !== name) errors.push(`${name}: 目录名与 id ${id} 不一致`);
      else if (!ID_RE.test(id)) errors.push(`${id}: id 要写成 <作者>.<名字>`);
      else if (found.some((f) => f.id === id)) errors.push(`${id}: 多个私有源里重复`);
      else if (!existsSync(join(dir, ENTRY))) errors.push(`${id}: 有 ${SERVER}/ 目录, 但没有入口 ${ENTRY}`);
      else if (!isTenancy(m.tenancy)) errors.push(`${id}: 清单要写 tenancy`);
      else found.push({ id, dir, tenancy: m.tenancy });
    }
  }
  return { found, errors };
}

function isTenancy(v: unknown): v is Tenancy {
  const t = v as Partial<Tenancy> | null;
  return !!t && typeof t.audience === "string" && typeof t.data === "string";
}

export function renderProtocol(found: Found[]): string {
  const ids = found.map((f) => JSON.stringify(f.id)).join(", ");
  const ten = found.map((f) => `  ${JSON.stringify(f.id)}: ${JSON.stringify(f.tenancy)},`).join("\n");
  return `${HEAD}\nexport const PRIVATE_L2A = [${ids}] as const;\nexport const PRIVATE_L2A_TENANCY = {${ten ? `\n${ten}\n` : ""}} as const;\n`;
}

export function renderRegistry(found: Found[]): string {
  const imports = found.map((f, i) => `import p${i} from "./${f.id}/server/plugin";\n`).join("");
  const rows = found.map((f, i) => `  ${JSON.stringify(f.id)}: p${i},`).join("\n");
  return `${HEAD}\n${imports}export const PRIVATE_SERVER_PLUGINS = {${rows ? `\n${rows}\n` : ""}} as const;\n`;
}

/** 重新挂载: 清空 server/src/private, 每个插件只拷清单与 server/ (介绍, 提示词不进部署包)。 */
export function mount(root: string, found: Found[]): void {
  const out = join(root, MOUNT);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const f of found) {
    mkdirSync(join(out, f.id), { recursive: true });
    cpSync(join(f.dir, MANIFEST), join(out, f.id, MANIFEST));
    cpSync(join(f.dir, SERVER), join(out, f.id, SERVER), { recursive: true });
  }
  writeFileSync(join(root, REGISTRY_GEN), renderRegistry(found));
  writeFileSync(join(root, PROTOCOL_GEN), renderProtocol(found));
}

/** 声明了界面 (contributes.views) 却没有单测用 expectView 校验的插件 (#214): 手搓写法要在单测里就报出来。 */
export function viewTestGaps(found: Found[]): string[] {
  const gaps: string[] = [];
  for (const f of found) {
    const m = JSON.parse(readFileSync(join(f.dir, MANIFEST), "utf8")) as { contributes?: { views?: unknown[] } };
    if (!m.contributes?.views?.length) continue;
    const dir = join(f.dir, TEST_DIR);
    const used = isDir(dir) && readdirSync(dir).some((n) => n.endsWith(".test.ts") && /^[^/]*\bexpectView\(/m.test(readFileSync(join(dir, n), "utf8")));
    if (!used) gaps.push(`${f.id}: 声明了 contributes.views, 单测要用 "@hx-aioa/server/testing" 的 expectView 校验每个界面 (见 docs/api/plugin-ui.md)`);
  }
  return gaps;
}

/** 挂载后的私有插件单测文件 (相对 server/)。 */
export function testsOf(root: string): string[] {
  const out = join(root, MOUNT);
  if (!isDir(out)) return [];
  const files: string[] = [];
  for (const id of readdirSync(out).sort()) {
    const dir = join(out, id, TEST_DIR);
    if (!isDir(dir)) continue;
    for (const f of readdirSync(dir).sort()) if (f.endsWith(".test.ts")) files.push(join("src", PRIVATE_ROOT, id, TEST_DIR, f));
  }
  return files;
}

import {
  LOCAL_SOURCE,
  MAX_IMPORTS,
  MAX_PLUGIN_TEXT,
  OFFICIAL_SOURCE,
  checkManifest,
  newerVersion,
  parsePluginLink,
  type PluginImportInput,
  type PluginImportResult,
} from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { importMeta, type ImportRow } from "./import-store";
import { entryBad, fetchText } from "./market";

type Read = { raw: unknown; prompt: string; readme: string; link?: string };

const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);
const conflict = (text: string) => new ApiFail(409, CODE_CONFLICT, text);
// 清单里的文件名只能是插件目录内的相对路径
const FILE_RE = /^(?!.*\.\.)[\w.-]+(\/[\w.-]+)*$/;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw bad("清单不是合法的 JSON");
  }
}

function body(v: unknown, name: string): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string" || v.length > MAX_PLUGIN_TEXT) throw bad(`${name} 是不超过 ${MAX_PLUGIN_TEXT} 字的文本`);
  return v;
}

/** 从链接读: plugin.json, 再按清单里的文件名读同目录的提示词与介绍 (介绍没有就空)。 */
async function readLink(link: string, allowLocal: boolean): Promise<Read> {
  const p = parsePluginLink(link, allowLocal);
  if (typeof p === "string") throw bad(p);
  const raw = parseJson(await fetchText(p.manifest, MAX_PLUGIN_TEXT));
  const m = (typeof raw === "object" && raw !== null ? raw : {}) as { prompt?: unknown; readme?: unknown };
  const file = async (name: unknown, optional: boolean): Promise<string> => {
    if (typeof name !== "string" || !name) return "";
    if (!FILE_RE.test(name)) throw bad(`清单里的文件名 ${name} 不是插件目录内的相对路径`);
    return fetchText(`${p.base}/${name}`, MAX_PLUGIN_TEXT).catch((e) => {
      if (optional && e instanceof ApiFail && e.status === 404) return "";
      throw e;
    });
  };
  return { raw, prompt: await file(m.prompt, false), readme: await file(m.readme, true), link: link.trim() };
}

async function readInput(input: PluginImportInput, allowLocal: boolean): Promise<Read> {
  if (typeof input.link === "string" && input.link.trim()) return readLink(input.link, allowLocal);
  if (input.manifest === undefined || input.manifest === "") throw bad("需要 link (插件目录链接) 或 manifest (plugin.json 内容)");
  const raw = typeof input.manifest === "string" ? parseJson(input.manifest) : input.manifest;
  return { raw, prompt: body(input.prompt, "prompt"), readme: body(input.readme, "readme") };
}

/**
 * 导入或更新一个插件 (#118): 与第三方源同一套约束 (带命名空间的 id, 不用官方命名空间, 不带服务端代码),
 * 不占别的源与开发插件的 id; 同 id 再导入就是更新, 版本号必须更大。放行照常由管理员在详情里做。
 */
export async function importPlugin(core: Core, by: string, input: PluginImportInput): Promise<PluginImportResult> {
  const read = await readInput(input, core.market.localDev());
  const r = checkManifest(read.raw);
  if (r.errors.length || !r.manifest) throw bad(`plugin.json 有误: ${r.errors.join("; ")}`);
  const m = r.manifest;
  const why = entryBad(m.id, {});
  if (why) throw bad(`${m.id}: ${why}`);
  if (m.server) throw bad("导入的插件不能带服务端代码, 服务端代码只能合进仓库随部署发布");
  if (m.agent && !read.prompt.trim()) throw bad("这个插件带 Agent, 要一起给提示词 (清单 prompt 指向的文件)");
  const old = core.market.imports.get(m.id);
  if (old && !newerVersion(m.version, old.version)) throw conflict(`已导入 ${m.id} ${old.version}, 更新要用更大的版本号`);
  if (!old && core.market.imports.list().length >= MAX_IMPORTS) throw bad(`最多导入 ${MAX_IMPORTS} 个插件`);
  const allow = core.kernel.get(m.id)?.meta;
  if (allow?.dev) throw conflict(`${m.id} 被一个开发插件占用`);
  if (allow && (allow.source ?? OFFICIAL_SOURCE) !== LOCAL_SOURCE) throw conflict(`${m.id} 已从别的市场源放行, 先撤销再导入`);
  // 市场连不上时不拦: 合并时本地源排最后, 撞名会被跳过并标在源上
  const taken = (await core.market.index().catch(() => [])).find((p) => p.id === m.id && p.source !== LOCAL_SOURCE);
  if (taken) throw conflict(`市场源 ${taken.sourceName ?? "官方"} 里已有 ${m.id}, 换一个 id`);
  const row: ImportRow = { id: m.id, name: m.name, version: m.version, at: Date.now(), by, ...(read.link ? { link: read.link } : {}), manifest: JSON.stringify(read.raw), prompt: read.prompt, readme: read.readme };
  core.market.imports.put(row);
  core.market.importChanged(m.id);
  return { plugin: importMeta(row), ...(old ? { previous: old.version } : {}) };
}

/** 移除导入的插件: 已放行的保留放行时的快照, 照样能撤能卸 (同移除市场源)。 */
export function dropImport(core: Core, id: string): boolean {
  const ok = core.market.imports.drop(id);
  if (ok) core.market.importChanged(id);
  return ok;
}

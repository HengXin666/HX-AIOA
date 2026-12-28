// 插件前后端契约扫描 (#2272): 清单 actions / commands / mounts / widgets / settings, 界面按钮的 call 与后端路由, act 分支, def.actions / views 对不上就失败
//   pnpm run check:contract                    自测 + 核对 (= --self-test --check, 一个进程共用一份 TS 程序)
//   node --import tsx tools/check-plugin-contract.ts [--verbose]   核对; --verbose 连提示 (启发式) 与已豁免的一起列
//   node --import tsx tools/check-plugin-contract.ts --self-test   只跑改坏夹具 (tools/plugin-contract/cases.ts), 每例都要报出
// 已知的警告与错误写进 tools/plugin-contract-ratchet.json 的 waivers, 每条一行中文理由; 只减不增, 不再出现的条目也算失败, 要删掉
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkAct } from "./plugin-contract/act.ts";
import ts from "typescript";
import { program, scanCalls, type CallFacts } from "./plugin-contract/calls.ts";
import { CASES } from "./plugin-contract/cases.ts";
import { type Finding, findings, manifestFile, pluginDirs, REPO, source, type Src } from "./plugin-contract/core.ts";
import { checkLimits } from "./plugin-contract/limits.ts";
import { checkManifest, checkSettings, type PluginDef } from "./plugin-contract/manifest.ts";
import * as proto from "../protocol/src/index.ts";
import { ROUTES } from "../server/src/api.ts";
import { SERVER_PLUGINS as REGISTRY } from "../server/src/plugins/registry.ts";

const RATCHET = "tools/plugin-contract-ratchet.json";
const SERVER_PLUGINS = REGISTRY as unknown as Record<string, PluginDef>;
const pluginOf = pluginDirs(Object.keys(SERVER_PLUGINS));
const HAN = /\p{Script=Han}/u;

// 自测改了清单时, 用内存里改坏的清单替掉 def.manifest; 路由, act, def.actions 都来自代码, 不受影响
const pluginsFor = (src: Src) =>
  Object.fromEntries(Object.entries(SERVER_PLUGINS).map(([id, def]) => {
    const text = src.overrides.get(manifestFile(id));
    return [id, text === undefined ? def : { ...def, manifest: JSON.parse(text) }];
  }));

function clientHasFor(src: Src) {
  const files = [...src.files("client/web/src", /\.tsx?$/), ...src.files("client/android", /\.kt$/)].filter((f) => !/\.(test|check|spec)\./.test(f));
  return (s: string, side: "web" | "android") => files.some((f) => f.startsWith(side === "web" ? "client/web" : "client/android") && src.read(f).includes(`"${s}"`));
}

// 截断上限只看 TS 程序, 其余边只看源码文本与按钮 call; 自测按夹具改了哪一侧只重算那一侧
type Parts = { facts: CallFacts; limits: Finding[] };
const CAPS = { text: proto.MAX_VIEW_TEXT, list: proto.MAX_VIEW_LIST };

function limitsOf(prog: ts.Program): Finding[] {
  const out = findings();
  checkLimits(out, prog, pluginOf, CAPS);
  return out.list;
}

function scan(src: Src, parts: Parts): Finding[] {
  const out = findings();
  const plugins = pluginsFor(src);
  const clientHas = clientHasFor(src);
  for (const [id, def] of Object.entries(plugins)) checkManifest(out, src, id, def, proto, ROUTES as never, clientHas);
  checkSettings(out, src, plugins, pluginOf);
  checkAct(out, parts.facts, plugins, pluginOf);
  return [...out.list, ...parts.limits];
}

type Ratchet = { waivers: Record<string, string> };
const loadRatchet = (): Ratchet => JSON.parse(readFileSync(join(REPO, RATCHET), "utf8"));
const line = (f: Finding) => `  ${f.level === "error" ? "错误" : f.level === "warn" ? "警告" : "提示"} [${f.edge}] ${f.where}: ${f.detail}\n    棘轮键: ${f.key}`;

function check(list: Finding[], verbose: boolean): number {
  const { waivers } = loadRatchet();
  const gating = list.filter((f) => f.level !== "info");
  const fresh = gating.filter((f) => !(f.key in waivers));
  const live = new Set(gating.map((f) => f.key));
  const stale = Object.keys(waivers).filter((k) => !live.has(k));
  const noReason = Object.entries(waivers).filter(([, r]) => !HAN.test(r)).map(([k]) => k);
  const infos = list.filter((f) => f.level === "info");
  if (verbose) {
    for (const f of gating.filter((g) => g.key in waivers)) console.log(`${line(f)}\n    已豁免: ${waivers[f.key]}`);
    for (const f of infos) console.log(line(f));
  }
  for (const f of fresh) console.log(line(f));
  for (const k of stale) console.log(`  棘轮条目已不出现, 从 ${RATCHET} 删掉: ${k}`);
  for (const k of noReason) console.log(`  棘轮条目缺中文理由: ${k}`);
  const bad = fresh.length + stale.length + noReason.length;
  console.log(`插件契约: ${Object.keys(SERVER_PLUGINS).length} 个服务端插件, 新问题 ${fresh.length}, 已豁免 ${gating.length - fresh.length}, 过期豁免 ${stale.length}, 提示 ${infos.length}${verbose ? "" : " (--verbose 列出)"}`);
  if (bad) console.log(`不通过: 修掉上面的问题; 确实暂时修不了的, 在 ${RATCHET} 的 waivers 写 "<棘轮键>": "<中文理由>"`);
  return bad ? 1 : 0;
}

function selfTest(base: Src, parts: Parts, before: Set<string>): number {
  let failed = 0;
  for (const k of CASES) {
    const c = !base.read(k.file).includes(k.old) && k.alt ? { ...k, ...k.alt } : k;
    const text = base.read(c.file);
    if (!text.includes(c.old)) {
      console.log(`  夹具对不上  ${c.name}: ${c.file} 里找不到要改的原文, 按当前代码更新 tools/plugin-contract/cases.ts`);
      failed++;
      continue;
    }
    const src = source(new Map([[c.file, text.replace(c.old, c.new)]]));
    const prog = c.pass ? program(src) : undefined;
    const got = scan(src, { facts: prog && c.pass === "calls" ? scanCalls(prog, pluginOf) : parts.facts, limits: prog && c.pass === "limits" ? limitsOf(prog) : parts.limits });
    const hits = got.filter((f) => f.level === "error" && !before.has(f.key) && c.expect.test(`${f.edge} ${f.key} ${f.detail}`));
    console.log(`  ${hits.length ? "报出" : "漏报"}  ${c.name}${hits[0] ? `: ${hits[0].where} ${hits[0].detail}` : ""}`);
    if (!hits.length) failed++;
  }
  console.log(`插件契约自测: ${CASES.length - failed}/${CASES.length} 报出`);
  return failed ? 1 : 0;
}

const args = process.argv.slice(2);
const t0 = Date.now();
const base = source();
const prog = program(base);
const parts: Parts = { facts: scanCalls(prog, pluginOf), limits: limitsOf(prog) };
const list = scan(base, parts);
const selfOnly = args.includes("--self-test") && !args.includes("--check");
const st = args.includes("--self-test") ? selfTest(base, parts, new Set(list.map((f) => f.key))) : 0;
const rc = selfOnly ? 0 : check(list, args.includes("--verbose"));
console.log(`用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
process.exit(st || rc);

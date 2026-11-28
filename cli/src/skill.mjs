// skill: 核心 skill 与官方插件从 GitHub release 下载并校验 sha256, 第三方插件按提交下载; 全部成功后原子替换 (#166)
// 不再在命令结束时静默重装: 更新只走 Agent 显式运行的 hxaioa update (updates.mjs)
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { formatBrief, getNext } from "./brief.mjs";
import { saveConfig } from "./config.mjs";
import { ApiError } from "./http.mjs";
import { CORE_SKILL } from "./proto.mjs";
import { isOfficial, officialSkill, thirdPartySkill } from "./release.mjs";

const MANIFEST = "manifest.json";
const SKILL_MD = "SKILL.md";
// 插件 skill 装进核心 skill 的处理步骤里, 一个插件一个 <id>.md
const IMPL_DIR = join("steps", "2-handle", "impl");
const PLUGIN_ENTRY = "handle.md";

function defaultDir() {
  const claude = join(homedir(), ".claude", "skills");
  return existsSync(claude) ? claude : join(homedir(), ".agents", "skills");
}

/** 官方的 (核心与本仓库插件) 走 release 校验, 其余按第三方。 */
const fetchSkill = (src) => (src.id === CORE_SKILL || isOfficial(src.url ?? "") ? officialSkill(src.id, src.version) : thirdPartySkill(src));

/** 把一个包写进临时目录; place 把包里的路径映射到临时目录下的路径。 */
function writeBundle(bundle, tmp, place) {
  for (const [f, text] of Object.entries(bundle.files)) {
    const to = join(tmp, place(f));
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, text);
  }
}

// 旧目录先挪开再换上新的, 换失败就挪回去
function swap(tmp, target) {
  const old = join(dirname(target), `.${CORE_SKILL}.old-${process.pid}`);
  const had = existsSync(target);
  if (had) renameSync(target, old);
  try {
    renameSync(tmp, target);
  } catch (e) {
    if (had) renameSync(old, target);
    throw e;
  }
  if (had) rmSync(old, { recursive: true, force: true });
}

/**
 * 装 (或重装) 核心 skill 与本群插件的 skill。setup 不给时沿用已装的, 第一次装用服务端应有的。
 * brief 不给时先 GET next?brief= 拿全文。返回写进配置的 { setup, skills, dir, cli }, 另带 from (每个 skill 从哪来)。
 */
export async function install(cfg, { setup, dir } = {}, brief) {
  brief = brief ?? (await getNext(cfg, { force: true, update: true })).brief;
  const srcs = brief?.skills ?? [];
  const core = srcs.find((s) => s.id === CORE_SKILL);
  if (!core) throw new ApiError(0, "服务端没有给出 skill 来源, 这个群可能还不支持 skill");
  const root = dir ? resolve(dir) : cfg.skill?.dir || defaultDir();
  mkdirSync(root, { recursive: true });
  const tmp = join(root, `.${CORE_SKILL}.tmp-${process.pid}`);
  rmSync(tmp, { recursive: true, force: true });
  const skills = {};
  const from = {};
  let cli;
  try {
    const got = await fetchSkill(core);
    const { files, ...meta } = got.bundle;
    writeBundle(got.bundle, tmp, (f) => f);
    writeFileSync(join(tmp, MANIFEST), JSON.stringify({ ...meta, files: Object.keys(files) }, null, 2));
    skills[core.id] = meta.version;
    from[core.id] = got.from;
    cli = typeof meta.cli === "string" ? meta.cli : undefined;
    for (const s of srcs) {
      if (s.id === CORE_SKILL) continue;
      const p = await fetchSkill(s);
      writeBundle(p.bundle, tmp, (f) => (f === PLUGIN_ENTRY ? join(IMPL_DIR, `${s.id}.md`) : join(IMPL_DIR, s.id, f)));
      skills[s.id] = p.bundle.version;
      from[s.id] = p.from;
    }
    swap(tmp, join(root, CORE_SKILL));
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  const n = Number.parseInt(setup, 10);
  const rec = { setup: Number.isInteger(n) ? n : (cfg.skill?.setup ?? brief.want?.setup ?? 0), skills, dir: root, ...(cli ? { cli } : {}) };
  saveConfig({ skill: rec });
  cfg.skill = rec;
  return { ...rec, from };
}

const listOf = (skills) => Object.entries(skills).map(([id, v]) => `${id}@${v}`).join(", ");

export function installedText(rec) {
  const lines = [`skill 已装到 ${join(rec.dir, CORE_SKILL)}: ${listOf(rec.skills)} (接入版本 ${rec.setup})`];
  for (const [id, f] of Object.entries(rec.from ?? {})) lines.push(`  ${id}: ${f}`);
  return lines.join("\n");
}

/** 给不支持 skill 的宿主: SKILL.md 全文 + 当前简报。 */
export async function skillGuide(cfg) {
  const file = join(cfg.skill.dir, CORE_SKILL, SKILL_MD);
  if (!existsSync(file)) throw new ApiError(0, `${file} 不在了, 先运行 hxaioa skill install`);
  const r = await getNext(cfg);
  return [readFileSync(file, "utf8").trimEnd(), "", r.current ? formatBrief(r.current) : "(暂时拿不到简报)"];
}

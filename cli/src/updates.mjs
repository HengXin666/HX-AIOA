// 更新 (#166): next 只打印一行 "可用更新" 的信息; 真正安装只有 Agent 显式运行的 hxaioa update
// 策略 (大版本要不要先问主人) 来自服务端下发的数据 want.auto, 安装内容与校验和只来自 GitHub
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getNext } from "./brief.mjs";
import { ctxProfile } from "./ctx.mjs";
import { ctxReady, ctxUpdate } from "./ctx-update.mjs";
import { loadBrief } from "./config.mjs";
import { ApiError, VERSION, call, seenWant } from "./http.mjs";
import { CORE_SKILL, PATH_MESSAGES, parseSkillHeader, parseSkillVer, skillReleaseTag } from "./proto.mjs";
import { githubSource, isOfficial, resolveCommit, sourceLabel } from "./release.mjs";
import { install, installedText } from "./skill.mjs";
import { newer, selfInstall, selfPath } from "./update.mjs";

export const EXIT_NEED_OK = 3;
const CLI_ID = "hxaioa";
export const AUTO_OK = "主人已授权自动更新";
export const MAJOR_WAIT = "大版本, 需主人在群里同意";
export const APPROVE_WORD = "同意更新";
const NOT_LOGGED_ANY = "还没登录: 群密钥 Agent 先 hxaioa login <服务地址> <密钥>, 外接令牌 Agent 先 hxaioa ctx login <服务地址> <hxc_令牌>";

/** 已装 skill 配套的命令行版本: 配置里记的, 老配置读已装的 manifest。 */
function pinnedCli(rec) {
  if (rec?.cli) return rec.cli;
  const file = rec?.dir ? join(rec.dir, CORE_SKILL, "manifest.json") : "";
  try {
    return file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).cli : undefined;
  } catch {
    return undefined;
  }
}

/** 已装的和应有的差哪些: 每项 { id, from, to, major, src }; 只差接入版本时是 quiet 项 (只记版本, 不在群里说)。 */
export function pendingItems(have, want, sources = [], cli = VERSION) {
  const items = [];
  for (const [id, to] of Object.entries(want.skills)) {
    const from = have?.skills?.[id];
    if (from === to) continue;
    const a = parseSkillVer(from);
    const b = parseSkillVer(to);
    items.push({ id, from: from ?? "未装", to, major: !a || !b || a.major !== b.major, src: sources.find((s) => s.id === id) });
  }
  if (!items.length && have && have.setup !== want.setup) items.push({ id: "接入版本", from: String(have.setup), to: String(want.setup), major: false, quiet: true });
  const pin = pinnedCli(have);
  if (pin && newer(pin, cli)) items.push({ id: CLI_ID, from: cli, to: pin, major: false });
  return items;
}

const policyOf = (items, auto) => {
  if (!items.some((i) => i.major)) return AUTO_OK;
  return auto ? `大版本, ${AUTO_OK}` : MAJOR_WAIT;
};

const itemText = (i) => {
  const src = sourceLabel(i.src);
  return `${i.id} ${i.to}${src ? ` (${src})` : ""}`;
};

/** next 末尾的一行信息 (不是指令); 没有更新或没装 skill 时为空。 */
export function updateNotice(cfg) {
  const want = parseSkillHeader(seenWant());
  if (!want || !cfg.skill?.skills) return [];
  const items = pendingItems(cfg.skill, want, loadBrief().skills ?? []).filter((i) => !i.quiet);
  if (!items.length) return [];
  return [`可用更新: ${items.map(itemText).join(", ")} (${policyOf(items, want.auto)})`];
}

async function whereFrom(i) {
  if (i.id === CLI_ID) return `GitHub release cli-v${i.to}, 装时校验 sha256`;
  if (i.quiet) return "只记版本";
  if (i.id === CORE_SKILL || isOfficial(i.src?.url ?? "")) return `GitHub release ${skillReleaseTag(i.id, i.to)}, 装时校验 sha256`;
  const g = githubSource(i.src?.url);
  if (!g) return `不在 GitHub 仓库里 (${i.src?.url ?? "没有地址"}), 不会安装`;
  const commit = await resolveCommit(g.repo, g.ref).catch(() => "");
  return `第三方 ${g.repo}${commit ? `@${commit.slice(0, 7)}` : ` 分支 ${g.ref} (提交暂时解析不了)`}, 按提交下载, 没有官方校验和`;
}

async function announce(cfg, line, out) {
  try {
    await call(cfg, "POST", PATH_MESSAGES, { text: line });
    out(`已在群里说: ${line}`);
  } catch (e) {
    out(`${line} (群里没发出去: ${e.message}, 用 hxaioa send 补一句)`);
  }
}

/** hxaioa update [--check] [--major]: 列出或安装。返回退出码。 */
export async function update(cfg, v, out) {
  // 没有群密钥但有外接令牌 (#973): 只换命令行, 版本读 ctx/me
  if (!cfg.server || !cfg.key) {
    const p = ctxProfile(v);
    if (ctxReady(p)) return ctxUpdate(p, v, out);
    throw new ApiError(0, NOT_LOGGED_ANY);
  }
  const r = await getNext(cfg, { force: true, update: true });
  const brief = r.brief;
  const want = brief?.want ?? parseSkillHeader(seenWant());
  if (!brief || !want) throw new ApiError(0, "服务端没有给出应有版本, 这个群可能还不支持 skill");
  const items = pendingItems(cfg.skill, want, brief.skills);
  const policy = policyOf(items, want.auto);
  if (v.check) {
    if (!items.length) out(`已是最新: ${Object.entries(want.skills).map(([id, ver]) => `${id} ${ver}`).join(", ")}, hxaioa ${VERSION}`);
    for (const i of items) out(`${i.id} ${i.from} -> ${i.to}${i.major ? " (大版本)" : ""}: ${await whereFrom(i)}`);
    if (items.length) out(`策略: ${policy}`);
    return 0;
  }
  const majors = items.filter((i) => i.major);
  if (majors.length && !want.auto && !v.major) {
    out(`有大版本 ${majors.map((i) => `${i.id} ${i.to}`).join(", ")} (${MAJOR_WAIT}): 本次什么都没装。服务端已在群里说明; 主人在群里回 "${APPROVE_WORD}" 后再运行 hxaioa update --major`);
    return EXIT_NEED_OK;
  }
  const lines = [];
  let rec = cfg.skill;
  if (!rec?.skills || items.some((i) => i.id !== CLI_ID)) {
    rec = await install(cfg, { setup: want.setup, dir: cfg.skill?.dir }, brief);
    lines.push(installedText(rec));
  }
  let cli = "";
  const pin = pinnedCli(rec);
  if (pin && newer(pin, VERSION)) {
    if (!selfPath()) lines.push(`hxaioa 从源码运行, 没有替换成 ${pin}`);
    else {
      try {
        cli = await selfInstall(pin);
        lines.push(`hxaioa 已换成 ${cli} (GitHub release cli-v${cli}, sha256 已校验), 下一条命令生效`);
      } catch (e) {
        lines.push(`hxaioa ${pin} 没装上: ${e.message}; skill 已更新, 下次 next 还会提示`);
      }
    }
  }
  const done = items.filter((i) => !i.quiet && (i.id !== CLI_ID || cli)).map((i) => `${i.id} ${i.to}`);
  if (cli && !done.some((d) => d.startsWith(CLI_ID))) done.push(`${CLI_ID} ${cli}`);
  out(lines.join("\n") || "已是最新, 什么都不用做");
  if (done.length) await announce(cfg, `已更新到 ${done.join(", ")}`, out);
  return 0;
}

#!/usr/bin/env node
// 门禁认谁的评论 (#2328): 有写权限的人 (OWNER / MEMBER / COLLABORATOR) 直接算;
// 白名单机器人 (BOT_LOGINS, 以 base 分支为准, PR 改不松它) 贴的 CF 额度评审与功能阐述也直接算, 不再等仓主 Approve (2026-12-30 主人定 B);
// 内容规则一条不放宽, 路人与非白名单机器人照样拦; "## 切面放行" 调用方不开 bots, 永远不认机器人
//   node tools/gate-trust.mjs --self-test   纯函数自测 (cf-gate 与 ixd-gate 的自测也会调它)
import { pathToFileURL } from "node:url";

export const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
// 实际在用的 Agent 机器人账号; 新 GitHub App 接进来就加到这里 (要合进 main 才生效)
export const BOT_LOGINS = new Set(["lolisuperagent[bot]"]);

export const isBotNote = (note) => BOT_LOGINS.has(note?.login ?? "");

/** 一条评论 (note: { body, association, login, at }) 能不能被门禁认; bots: 这类标记认不认白名单机器人。 */
export const isTrustedNote = (note, { bots = false } = {}) => TRUSTED.has(note?.association) || (bots && isBotNote(note));

/** REST 评论与 review 都是 user.login, GraphQL 是 author.login。 */
export const loginOf = (c) => c?.user?.login ?? c?.author?.login ?? "";

/** 带标记的评论里取最新一条能认的。 */
export const latestTrusted = (notes, mark, firstLine, { bots = false } = {}) =>
  notes
    .filter((n) => firstLine(n.body) === mark && isTrustedNote(n, { bots }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .at(-1);

/** 纯函数用例; 返回 { total, failed }, 供各门禁自测并进自己的结论。 */
export function trustCases() {
  const bot = { body: "x", association: "CONTRIBUTOR", login: "lolisuperagent[bot]" };
  const first = (b) => b.split("\n")[0];
  const at = (m) => `2026-12-30T00:0${m}:00Z`;
  const cases = [
    ["有写权限的人直接算", isTrustedNote({ association: "MEMBER" }), true],
    ["白名单机器人 (开 bots) 直接算", isTrustedNote(bot, { bots: true }), true],
    ["白名单机器人 (不开 bots, 如切面放行) 不算", isTrustedNote(bot), false],
    ["非白名单机器人不算", isTrustedNote({ ...bot, login: "other-agent[bot]" }, { bots: true }), false],
    ["同名去掉 [bot] 的人不算", isTrustedNote({ ...bot, login: "lolisuperagent" }, { bots: true }), false],
    ["路人不算", isTrustedNote({ association: "NONE", login: "someone" }, { bots: true }), false],
    ["机器人更新的一条盖过仓主旧的", latestTrusted([{ body: "## M\na", association: "OWNER", at: at(1) }, { ...bot, body: "## M\nb", at: at(2) }], "## M", first, { bots: true })?.body, "## M\nb"],
    ["不开 bots 时只取仓主那条", latestTrusted([{ body: "## M\na", association: "OWNER", at: at(1) }, { ...bot, body: "## M\nb", at: at(2) }], "## M", first)?.body, "## M\na"],
    ["REST 取 user.login", loginOf({ user: { login: "a" } }), "a"],
    ["GraphQL 取 author.login", loginOf({ author: { login: "b" } }), "b"],
  ];
  const failed = cases.filter(([, got, want]) => got !== want).map(([name, got, want]) => `gate-trust ${name}: 期望 ${want}, 实际 ${got}`);
  return { total: cases.length, failed };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv[2] !== "--self-test") {
    console.error("用法: node tools/gate-trust.mjs --self-test");
    process.exit(2);
  }
  const { total, failed } = trustCases();
  for (const f of failed) console.error(`失败: ${f}`);
  if (failed.length) process.exit(1);
  console.log(`gate-trust 自测 ${total} 条通过`);
}

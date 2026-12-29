#!/usr/bin/env node
// 门禁认谁的评论 (#2328): 有写权限的人 (OWNER / MEMBER / COLLABORATOR) 直接算; 白名单机器人要仓主在本 PR 对当前提交点 Approve 才算
//   node tools/gate-trust.mjs --self-test   纯函数自测 (cf-gate 与 ixd-gate 的自测也会调它)
import { pathToFileURL } from "node:url";

export const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
export const BOT_LOGINS = new Set(["lolisuperagent[bot]"]);
const OWNER = "OWNER";
const APPROVED = "APPROVED";
// 只有这几种 review 表态; COMMENTED 不改变批准与否
const VERDICTS = new Set([APPROVED, "CHANGES_REQUESTED", "DISMISSED"]);

/** reviews 是 GET /pulls/{n}/reviews 的原样数组: 有仓主对 headSha 批准, 且他对同一提交最后一次表态仍是批准。 */
export function ownerApprovedHead(reviews, headSha) {
  if (!headSha) return false;
  const last = new Map();
  for (const r of reviews ?? []) {
    const who = r.user?.login;
    if (!who || r.commit_id !== headSha || !VERDICTS.has(r.state)) continue;
    const prev = last.get(who);
    if (!prev || Date.parse(r.submitted_at) >= Date.parse(prev.submitted_at)) last.set(who, r);
  }
  return [...last.values()].some((r) => r.state === APPROVED && r.author_association === OWNER);
}

export const isBotNote = (note) => BOT_LOGINS.has(note?.login ?? "");

/** 一条评论 (note: { body, association, login, at }) 能不能被门禁认。 */
export const isTrustedNote = (note, { approved = false } = {}) => TRUSTED.has(note?.association) || (isBotNote(note) && approved);

/** REST 评论与 review 都是 user.login, GraphQL 是 author.login。 */
export const loginOf = (c) => c?.user?.login ?? c?.author?.login ?? "";

export const botHint = (mark) => `机器人贴的 ${mark} 需仓主在本 PR 对当前提交点 Approve 才算`;

/** 带标记的评论里取最新一条能认的; botWaiting: 有白名单机器人写的同标记评论, 因为没批准没被认。 */
export function latestTrusted(notes, mark, firstLine, { approved = false } = {}) {
  const marked = notes.filter((n) => firstLine(n.body) === mark);
  const note = marked
    .filter((n) => isTrustedNote(n, { approved }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .at(-1);
  const botWaiting = marked.some((n) => isBotNote(n) && !isTrustedNote(n, { approved }));
  return { note, botWaiting };
}

/** 纯函数用例; 返回 { total, failed }, 供各门禁自测并进自己的结论。 */
export function trustCases() {
  const head = "h2";
  const rv = (state, sha = head, association = OWNER, m = 1, login = "HengXin666") => ({ state, commit_id: sha, author_association: association, submitted_at: `2026-12-29T00:0${m}:00Z`, user: { login } });
  const bot = { body: "x", association: "CONTRIBUTOR", login: "lolisuperagent[bot]" };
  const cases = [
    ["仓主批准当前提交", ownerApprovedHead([rv(APPROVED)], head), true],
    ["没有 review", ownerApprovedHead([], head), false],
    ["批准的是旧提交", ownerApprovedHead([rv(APPROVED, "h1")], head), false],
    ["批准者不是仓主", ownerApprovedHead([rv(APPROVED, head, "COLLABORATOR")], head), false],
    ["批准后被驳回 (原 review 变 DISMISSED)", ownerApprovedHead([rv("DISMISSED")], head), false],
    ["批准后又要求修改", ownerApprovedHead([rv(APPROVED), rv("CHANGES_REQUESTED", head, OWNER, 2)], head), false],
    ["要求修改后又批准", ownerApprovedHead([rv("CHANGES_REQUESTED"), rv(APPROVED, head, OWNER, 2)], head), true],
    ["批准后只发评论不算撤回", ownerApprovedHead([rv(APPROVED), rv("COMMENTED", head, OWNER, 2)], head), true],
    ["旧提交上要求修改不影响当前批准", ownerApprovedHead([rv(APPROVED), rv("CHANGES_REQUESTED", "h1", OWNER, 2)], head), true],
    ["别人要求修改不撤仓主的批准", ownerApprovedHead([rv(APPROVED), rv("CHANGES_REQUESTED", head, "MEMBER", 2, "other")], head), true],
    ["没有 head 不算", ownerApprovedHead([rv(APPROVED)], undefined), false],
    ["有写权限的人直接算", isTrustedNote({ association: "MEMBER" }), true],
    ["白名单机器人没批准不算", isTrustedNote(bot), false],
    ["白名单机器人有批准算", isTrustedNote(bot, { approved: true }), true],
    ["非白名单机器人有批准也不算", isTrustedNote({ ...bot, login: "other-agent[bot]" }, { approved: true }), false],
    ["同名去掉 [bot] 的人不算", isTrustedNote({ ...bot, login: "lolisuperagent" }, { approved: true }), false],
    ["路人有批准也不算", isTrustedNote({ association: "NONE", login: "someone" }, { approved: true }), false],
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

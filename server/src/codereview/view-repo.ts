import { ApiFail, CR_CONTEXTS, MAX_VIEW_LIST, type CrContext, type CrRepo, type ViewField, type ViewNode } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { block } from "./view-pr";
import { CR_NOTES_MAX, CR_POOL_ALL, CR_POOL_MAX, CR_ROLLBACK_PROMPT, CR_ROUNDS_DEFAULT, CR_ROUNDS_MAX, CR_SESSION_PROMPT, CR_VIEW_CALL, crPromptHref } from "./constants";
import type { CrPoolOut } from "./points";

// 评审界面的仓库配置块: 仓库卡 (上下文, 轮次, 派给哪个分组, 本仓评审要点), 添加 / 编辑弹层, 评审提示词入口
export const CR_REPOS_KEY = "cr-repos";
const MODE_LABEL: Record<CrContext, string> = { workspace: "工作区 (能读整个仓库)", diff: "只看 diff" };
const MODE_SHORT: Record<CrContext, string> = { workspace: "工作区", diff: "只看 diff" };
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const PROMPTS = [
  { id: CR_SESSION_PROMPT, title: "评审提示词: 评审会话" },
  { id: CR_ROLLBACK_PROMPT, title: "评审提示词: 需改发回作者" },
];

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const on = (v: unknown) => v === true || v === "true";
const unknownPool = (id: string) => `分组 ${id} (现在读不到)`;

/** 分组 id 对应的名字; 空是全部账号, 网关读不到或分组删了照写 id。 */
export const poolName = (pools: CrPoolOut, id: string): string => (id ? (pools.options.find((o) => o.value === id)?.label ?? unknownPool(id)) : CR_POOL_ALL);

function poolField(pools: CrPoolOut, value: string) {
  const options = [{ value: "", label: CR_POOL_ALL }, ...pools.options, ...(value && !pools.options.some((o) => o.value === value) ? [{ value, label: unknownPool(value) }] : [])];
  const hint = pools.errors?.length ? `有网关读不到分组: ${pools.errors.join("; ")}` : "开轮时只在这个分组 (连同子分组) 里选人, 全部账号是不限";
  return { name: "pool", label: "派给哪个云 Agent 分组", type: "select" as const, value, options, hint };
}

const shortName = (repo: string) => repo.slice(repo.indexOf("/") + 1);

function repoFields(pools: CrPoolOut, e?: CrRepo): ViewField[] {
  return [
    { name: "repo", label: "仓库", type: "text", placeholder: "owner/name", hint: "同名再保存就是修改", ...(e ? { value: e.repo } : {}) },
    { name: "context", label: "上下文", type: "select", value: e?.context ?? "diff", options: CR_CONTEXTS.map((value) => ({ value, label: MODE_LABEL[value] })) },
    { name: "rounds", label: "轮次上限", type: "number", value: e?.rounds ?? CR_ROUNDS_DEFAULT, min: 1, max: CR_ROUNDS_MAX },
    poolField(pools, e?.pool ?? ""),
    { name: "notes", label: "本仓评审要点", type: "textarea", value: e?.notes ?? "", placeholder: "比如: 重点看并发与错误处理; 生成的文件不用审", hint: `原样放进评审提示词与任务卡, 最多 ${CR_NOTES_MAX} 字` },
    { name: "enabled", label: "启用", type: "switch", value: e?.enabled ?? true },
  ];
}

/** 添加 / 编辑表单收成一个按钮, 点开在弹层里填; 编辑的带上这个仓库现在的值。 */
export function repoSheet(pools: CrPoolOut, e?: CrRepo): ViewNode {
  const label = e ? `编辑 ${shortName(e.repo)}` : "添加仓库";
  return ui.form("repo", repoFields(pools, e), [ui.action(CR_VIEW_CALL.save, e ? "保存" : "添加", { tone: "primary", icon: e ? "check" : "plus" })], false, label);
}

/** 一个仓库一张卡: 开关在头部, 删除在 ⋯ 里, 配置是一格格小事实, 底下是编辑弹层。 */
function repoCard(r: CrRepo, pools: CrPoolOut, runs: number, live: number): ViewNode {
  const notes = [...r.notes.trim()].length;
  return block(r.repo, [
    { ...ui.kv([ui.cell("上下文", MODE_SHORT[r.context]), ui.cell("轮次上限", `${r.rounds} 轮`), ui.cell("派给", poolName(pools, r.pool)), ui.cell("评审中", `${live} / ${runs} 个 PR`, live ? "primary" : undefined), ui.cell("评审要点", notes ? `${notes} 字` : "没写")]), layout: "grid" },
    repoSheet(pools, r),
  ], {
    badge: ui.badge(r.enabled ? "开" : "关", r.enabled ? "success" : "muted"),
    actions: [ui.action(CR_VIEW_CALL.toggle, r.enabled ? "关闭" : "打开", { args: { repo: r.repo, on: !r.enabled } })],
    menu: [ui.action(CR_VIEW_CALL.drop, "删除", { tone: "danger", icon: "trash-2", args: { repo: r.repo }, confirm: `删除 ${r.repo} 的评审配置? 之后它的 PR 不再自动评审, 已有的评审记录保留。` })],
  });
}

/** 添加卡: 添加弹层与两份全局评审提示词的入口 (改了对所有仓库生效, 本仓要点写在各自卡的编辑里)。 */
function addCard(pools: CrPoolOut, empty: boolean): ViewNode {
  return block("添加仓库", [
    ui.text(empty ? "还没有评审仓库: 添加后, PR 打开或推了新提交会自动排队评审" : "同名再保存就是修改; 提示词对所有仓库生效", { size: "s", tone: "muted" }),
    repoSheet(pools),
    ...PROMPTS.map((p) => ui.link(p.title, crPromptHref(p.id))),
  ], { icon: "plus" });
}

export type RepoCount = { runs: number; live: number };

/** 仓库配置块: 等宽等高的仓库卡 + 添加卡, 排成 2 或 3 列。 */
export function reposNode(repos: CrRepo[], pools: CrPoolOut, count: (repo: string) => RepoCount): ViewNode {
  const cards = repos.slice(0, MAX_VIEW_LIST - 1).map((r) => {
    const c = count(r.repo);
    return repoCard(r, pools, c.runs, c.live);
  });
  const nodes = [...cards, addCard(pools, !repos.length)];
  return { t: "columns", cols: nodes.length >= 3 ? 3 : 2, key: CR_REPOS_KEY, nodes };
}

/** 表单的值 → 一条仓库配置; 没带的选人范围与要点 (旧客户端) 沿用原值。 */
export function repoOfForm(uid: string, args: ViewArgs, old: CrRepo | null, now: number): CrRepo {
  const repo = str(args.repo).replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
  if (!REPO_RE.test(repo)) throw new ApiFail(400, CODE_BAD_REQUEST, "仓库写成 owner/name, 比如 HengXin666/HX-AIOA");
  const rounds = Number(args.rounds);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > CR_ROUNDS_MAX) throw new ApiFail(400, CODE_BAD_REQUEST, `轮次上限是 1 到 ${CR_ROUNDS_MAX} 的整数`);
  const pool = args.pool === undefined ? (old?.pool ?? "") : str(args.pool);
  if (pool.length > CR_POOL_MAX) throw new ApiFail(400, CODE_BAD_REQUEST, `分组最多 ${CR_POOL_MAX} 字`);
  const notes = args.notes === undefined ? (old?.notes ?? "") : str(args.notes);
  if ([...notes].length > CR_NOTES_MAX) throw new ApiFail(400, CODE_BAD_REQUEST, `本仓评审要点最多 ${CR_NOTES_MAX} 字, 现在 ${[...notes].length} 字`);
  const context = CR_CONTEXTS.find((c) => c === args.context) ?? "diff";
  return { uid, repo, enabled: on(args.enabled), context, rounds, pool, notes, ignore: old?.ignore ?? [], updated: now };
}

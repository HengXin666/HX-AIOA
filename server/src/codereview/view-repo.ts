import { ApiFail, CR_CONTEXTS, MAX_VIEW_LIST, type CrContext, type CrRepo, type ViewNode, type ViewRow } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { CR_NOTES_MAX, CR_POOL_ALL, CR_POOL_MAX, CR_ROLLBACK_PROMPT, CR_ROUNDS_DEFAULT, CR_ROUNDS_MAX, CR_SESSION_PROMPT, CR_VIEW_CALL, crPromptHref } from "./constants";
import type { CrPoolOut } from "./points";

// 评审界面的仓库配置块 (#2273 S7, r8): 列表, 添加 / 编辑表单 (上下文, 轮次, 派给哪个分组, 本仓评审要点), 评审提示词入口
export const CR_REPOS_KEY = "cr-repos";
const MODE_LABEL: Record<CrContext, string> = { workspace: "工作区 (能读整个仓库)", diff: "只看 diff" };
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const PROMPTS = [
  { id: CR_SESSION_PROMPT, title: "评审会话", subtitle: "开轮时发给选中云 Agent 的第一条: 怎么登录, 取任务卡, 看 diff, 交结果" },
  { id: CR_ROLLBACK_PROMPT, title: "需改发回作者会话", subtitle: "结论是需改时发回写 PR 的 Agent 的那一条" },
];

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const on = (v: unknown) => v === true || v === "true";
const unknownPool = (id: string) => `分组 ${id} (现在读不到)`;

/** 分组 id 对应的名字; 空是全部账号, 网关读不到或分组删了照写 id。 */
export const poolName = (pools: CrPoolOut, id: string): string => (id ? (pools.options.find((o) => o.value === id)?.label ?? unknownPool(id)) : CR_POOL_ALL);

function repoRow(r: CrRepo, pools: CrPoolOut): ViewRow {
  return {
    id: r.repo,
    title: r.repo,
    subtitle: `${MODE_LABEL[r.context]}, 最多 ${r.rounds} 轮`,
    facts: [ui.cell("派给", poolName(pools, r.pool)), ...(r.notes.trim() ? [ui.cell("评审要点", `${[...r.notes.trim()].length} 字`)] : [])],
    value: r.enabled ? "开" : "关",
    tone: r.enabled ? "success" : "muted",
    dim: !r.enabled,
    pin: true,
    actions: [
      ui.action(CR_VIEW_CALL.edit, "编辑", { icon: "pencil", args: { repo: r.repo } }),
      ui.action(CR_VIEW_CALL.toggle, r.enabled ? "关闭" : "打开", { args: { repo: r.repo, on: !r.enabled } }),
      ui.action(CR_VIEW_CALL.drop, "删除", { tone: "danger", icon: "trash-2", args: { repo: r.repo }, confirm: `删除 ${r.repo} 的评审配置? 之后它的 PR 不再自动评审, 已有的评审记录保留。` }),
    ],
  };
}

function poolField(pools: CrPoolOut, value: string) {
  const options = [{ value: "", label: CR_POOL_ALL }, ...pools.options, ...(value && !pools.options.some((o) => o.value === value) ? [{ value, label: unknownPool(value) }] : [])];
  const hint = pools.errors?.length ? `有网关读不到分组: ${pools.errors.join("; ")}` : "开轮时只在这个分组 (连同子分组) 里选人, 全部账号是不限";
  return { name: "pool", label: "派给哪个云 Agent 分组", type: "select" as const, value, options, hint };
}

/** 仓库列表与表单; editing 给了就是编辑这一个 (表单带上它现在的值)。 */
export function reposNode(repos: CrRepo[], pools: CrPoolOut, editing?: CrRepo): ViewNode {
  const e = editing;
  return ui.section(
    "评审仓库",
    [
      ui.list(repos.slice(0, MAX_VIEW_LIST).map((r) => repoRow(r, pools)), "还没有评审仓库, 在下面添加一个"),
      ui.form(
        "repo",
        [
          { name: "repo", label: "仓库", type: "text", placeholder: "owner/name", hint: "同名再保存就是修改", ...(e ? { value: e.repo } : {}) },
          { name: "context", label: "上下文", type: "select", value: e?.context ?? "diff", options: CR_CONTEXTS.map((value) => ({ value, label: MODE_LABEL[value] })) },
          { name: "rounds", label: "轮次上限", type: "number", value: e?.rounds ?? CR_ROUNDS_DEFAULT, min: 1, max: CR_ROUNDS_MAX },
          poolField(pools, e?.pool ?? ""),
          { name: "notes", label: "本仓评审要点", type: "textarea", value: e?.notes ?? "", placeholder: "比如: 重点看并发与错误处理; 生成的文件不用审", hint: `原样放进评审提示词与任务卡, 最多 ${CR_NOTES_MAX} 字` },
          { name: "enabled", label: "启用", type: "switch", value: e?.enabled ?? true },
        ],
        [ui.action(CR_VIEW_CALL.save, e ? `保存 ${e.repo}` : "保存", { tone: "primary", icon: e ? "check" : "plus" })],
      ),
    ],
    { key: CR_REPOS_KEY },
  );
}

/** 评审提示词入口: 打开全局提示词页里的那一份 (改了对所有仓库生效, 本仓的要点写在上面的表单)。 */
export function promptsNode(): ViewNode {
  const rows: ViewRow[] = PROMPTS.map((p) => ({ id: p.id, title: p.title, subtitle: p.subtitle, links: [{ label: "编辑评审提示词", url: crPromptHref(p.id) }] }));
  return ui.section("评审提示词", [ui.list(rows, "")], { key: "cr-prompts" });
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

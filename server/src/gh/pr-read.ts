import type { VcsChecks, VcsFileStatus, VcsPrFile, VcsPrMeta } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { ApiFail } from "../http";
import { ghOn } from "./gate";
import type { GhHub } from "./hub";
import type { GhService } from "./service";

type Obj = Record<string, unknown>;
const PER_PAGE = 100;
// PR 文件列表最多翻 10 页 (1000 个文件), 再多记 truncated
const MAX_PAGES = 10;
// compare 一次最多给 300 个文件, 满了就是截断
const COMPARE_MAX_FILES = 300;
const NOT_FOUND = 404;
const STATUS: Record<string, VcsFileStatus> = { added: "added", removed: "deleted", renamed: "renamed" };

const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" ? v : 0);
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null ? (v as Obj) : {});

function fileOf(f: Obj): VcsPrFile {
  const status = STATUS[str(f.status)] ?? "modified";
  const prev = str(f.previous_filename);
  const patch = f.patch;
  return { path: str(f.filename), status, ...(prev ? { prev } : {}), ...(typeof patch === "string" ? { patch } : {}), added: num(f.additions), removed: num(f.deletions) };
}

function metaOf(pr: Obj): VcsPrMeta {
  return { title: str(pr.title), body: str(pr.body), author: str(obj(pr.user).login), head: str(obj(pr.head).sha), base: str(obj(pr.base).sha), draft: pr.draft === true, url: str(pr.html_url) };
}

async function prFiles(svc: GhService, repo: string, number: number): Promise<{ files: VcsPrFile[]; truncated: boolean }> {
  const files: VcsPrFile[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const got = (await svc.call(`/repos/${repo}/pulls/${number}/files?per_page=${PER_PAGE}&page=${page}`)).body;
    const rows = Array.isArray(got) ? got : [];
    files.push(...rows.map((f) => fileOf(obj(f))));
    if (rows.length < PER_PAGE) return { files, truncated: false };
  }
  return { files, truncated: true };
}

// 给了 base 就按 base...head 比, 钉住这一轮看的两端提交, 不受之后新推的影响
async function compareFiles(svc: GhService, repo: string, base: string, head: string): Promise<{ files: VcsPrFile[]; truncated: boolean }> {
  const got = obj((await svc.call(`/repos/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`)).body);
  const rows = Array.isArray(got.files) ? got.files : [];
  return { files: rows.map((f) => fileOf(obj(f))), truncated: rows.length >= COMPARE_MAX_FILES };
}

function decodeBase64(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ""));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

const notFound = (e: unknown) => e instanceof ApiFail && e.status === NOT_FOUND;

// 跑完且算过的结论 (#2422): 成功, 跳过, 中性都算过
const CHECK_OK = new Set(["success", "skipped", "neutral"]);
const COMPLETED = "completed";
/** 一个提交上 check-runs 的汇总: 有跑完没过的为 red, 全跑完都过为 green, 否则 (含一个都还没有) pending。 */
export function checksOf(runs: readonly Obj[]): VcsChecks {
  if (runs.some((r) => str(r.status) === COMPLETED && !CHECK_OK.has(str(r.conclusion)))) return "red";
  return runs.length && runs.every((r) => str(r.status) === COMPLETED) ? "green" : "pending";
}

/** 这个账号授权了, 启用了插件且仓库在放行范围里才是我的; 否则交给下一层。 */
export async function mine(hub: GhHub, core: Core, uid: string, repo: string): Promise<GhService | null> {
  const svc = hub.of(uid);
  if (!svc.auth() || !ghOn(core, uid)) return null;
  return (await svc.ensureRepo(repo).then(() => true, () => false)) ? svc : null;
}

/** 切点 vcs.pr.read 与 vcs.pr.file.read 上 GitHub 授权插件的一层 (#2273): 以 uid 的令牌读 PR 与文件, 代码评审的 show / diff / file 动作用。 */
export const GH_PR_READ_ASPECTS: GrantAdvices<GhHub> = {
  // vcs.checks.read (#2422): 以 uid 的令牌读这个提交的 check-runs, 一页 100 个够一个 PR 的必需检查
  "vcs.checks.read": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const svc = await mine(hub, ctx.core() as Core, x.uid, x.repo);
    if (!svc) return next();
    const body = obj((await svc.call(`/repos/${x.repo}/commits/${encodeURIComponent(x.sha)}/check-runs?per_page=${PER_PAGE}`)).body);
    return { checks: checksOf((Array.isArray(body.check_runs) ? body.check_runs : []).map(obj)) };
  },
  "vcs.pr.read": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const svc = await mine(hub, ctx.core() as Core, x.uid, x.repo);
    if (!svc) return next();
    const meta = metaOf(obj((await svc.call(`/repos/${x.repo}/pulls/${x.number}`)).body));
    const got = x.base ? await compareFiles(svc, x.repo, x.base, x.head) : await prFiles(svc, x.repo, x.number);
    return { meta, ...got };
  },
  "vcs.pr.file.read": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const svc = await mine(hub, ctx.core() as Core, x.uid, x.repo);
    if (!svc) return next();
    const path = x.path.split("/").map(encodeURIComponent).join("/");
    const got = await svc.call(`/repos/${x.repo}/contents/${path}?ref=${encodeURIComponent(x.ref)}`).catch((e: unknown) => (notFound(e) ? null : Promise.reject(e)));
    const body = obj(got?.body);
    // 目录, 子模块或超过 1 MB (content 为空) 都不给原文
    if (body.type !== "file" || body.encoding !== "base64" || !str(body.content)) return {};
    return { text: decodeBase64(str(body.content)) };
  },
};

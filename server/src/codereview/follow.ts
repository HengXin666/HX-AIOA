import { crAnchorKey, crChangedFiles, crDiffFiles, crFindWindow, crTalks, findingStep, renderNumberedDiff, renderTransitionalDiff, type CrAnchor, type CrFinding, type CrFindingStatus, type CrLedgerOp, type CrRound, type CrRoundNo, type CrTalks, type VcsPrFile } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { prFileRead } from "../vcs/pr-read";
import { CR_BASE_LOST, CR_RERUN_SAME } from "./constants";
import type { CodeReviewService } from "./plugin";

// 跟进轮与答复轮看什么 (#2273 设计第 7 节): 过渡 diff 加讨论串, 新发现只能落的行 (scope), 锚丢了的条目进 lost
export type CrView = { text: string; index: CrAnchor[]; scope?: string[]; files: string[]; truncated: boolean };
// 每轮开轮时重找锚定窗口的状态: lost 只等 Agent 给新锚, 不自动找回
const RELOCATE: ReadonlySet<CrFindingStatus> = new Set(["open", "wontfix"]);

const pick = (files: VcsPrFile[], file?: string) => (file ? files.filter((f) => f.path === file || f.prev === file) : files);
const changedKeys = (files: VcsPrFile[]) => renderNumberedDiff(crDiffFiles(files)).anchors.filter((a) => a.kind !== "ctx").map((a) => crAnchorKey(a.path, a.side, a.line));

/** 本轮的讨论串配台账。 */
export async function talksOf(svc: CodeReviewService, core: Core, round: CrRound, ledger: CrFinding[]): Promise<CrTalks> {
  return crTalks(ledger, await svc.threadsFor(core, round));
}

/** 上轮看的提交 (按本轮合并基) 的补丁; 读不到 (强推后不可达) 回 null。 */
async function prevFiles(svc: CodeReviewService, core: Core, round: CrRound): Promise<VcsPrFile[] | null> {
  if (!round.prev || round.prev === round.head) return null;
  const p = await svc.prFor(core, { ...round, head: round.prev }).catch(() => null);
  return p ? p.files : null;
}

/** diff 动作与闸门共用: 第 1 轮全量行号 diff; 跟进轮过渡 diff, 新发现只收本轮改的行; 答复轮只给有新回复的讨论, 不收新发现。行号表一律是本轮全量的 (结论可引用任何一行)。 */
export async function roundView(svc: CodeReviewService, core: Core, round: CrRound, ledger: CrFinding[], file?: string): Promise<CrView> {
  const pr = await svc.prFor(core, round);
  const index = renderNumberedDiff(crDiffFiles(pr.files)).anchors;
  const head = pick(pr.files, file);
  const base = { index, truncated: pr.truncated };
  if (round.kind === "full") {
    const d = renderNumberedDiff(crDiffFiles(head));
    return { ...base, text: d.text, files: d.files.map((f) => f.path) };
  }
  const { talks } = await talksOf(svc, core, round, ledger);
  const mine = file ? talks.filter((t) => t.path === file) : talks;
  if (round.kind === "reply") {
    const want = new Set(round.meta?.talk ?? []);
    return { ...base, text: renderTransitionalDiff(head, head, round.prev, mine.filter((t) => want.has(t.track))).text, scope: [], files: [] };
  }
  const prev = await prevFiles(svc, core, round);
  if (prev) {
    const d = renderTransitionalDiff(pick(prev, file), head, round.prev, mine);
    const scope = file ? renderTransitionalDiff(prev, pr.files, round.prev).scope : d.scope;
    return { ...base, text: d.text, scope, files: d.files };
  }
  const before = (await svc.store?.round(round, String(Number(round.n) - 1) as CrRoundNo))?.meta?.files;
  const changed = crChangedFiles(pr.files, before);
  const d = renderNumberedDiff(crDiffFiles(pick(changed, file)));
  const talk = mine.length ? ["", renderTransitionalDiff([], [], round.prev, mine).text] : [];
  return { ...base, text: [round.prev ? CR_BASE_LOST : CR_RERUN_SAME, "", d.text, ...talk].join("\n"), scope: changedKeys(changed), files: d.files.map((f) => f.path) };
}

/** 开跟进轮前在新提交里重找每条的锚定窗口: 找不到或不止一处走 lose, 行号挪了就跟着改; 读文件出错的不判。 */
export async function relocate(core: Core, round: CrRound, ledger: CrFinding[]): Promise<CrLedgerOp[]> {
  const texts = new Map<string, Promise<string | undefined | null>>();
  const read = (path: string, ref: string) => {
    const k = `${ref}:${path}`;
    if (!texts.has(k)) texts.set(k, prFileRead(core, { uid: round.uid, repo: round.repo, ref, path }).then((x) => x.text, () => null));
    return texts.get(k)!;
  };
  const ops: CrLedgerOp[] = [];
  for (const f of ledger) {
    if (!RELOCATE.has(f.status)) continue;
    const text = await read(f.path, f.side === "LEFT" ? round.base : round.head);
    if (text === null) continue;
    const at = text === undefined ? null : crFindWindow(text, f.window);
    const lost = at === null ? findingStep(f, "lose") : null;
    if (lost) ops.push({ kind: "set", from: f.status, finding: lost });
    else if (at !== null && at !== f.line) ops.push({ kind: "set", from: f.status, finding: { ...f, line: at } });
  }
  return ops;
}
